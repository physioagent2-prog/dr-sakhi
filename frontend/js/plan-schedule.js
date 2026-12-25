/* Books all sessions of an approved treatment plan in one window. A tap on a time adds an appointment, a second tap
   takes it off; the sessions are numbered by date. The server checks every time again and books all of them or none. */
(function () {
  'use strict';
  const E = Slots.esc, $ = (s, r) => (r || document).querySelector(s);
  let P = null;   // { patient, plan, numbers, picks, staffId, month, day, appts, problems, busy, done }

  /** patient: { id, name }; numbers: the sessions that still need a time; done(answer) after booking. */
  async function open({ patient, planId, care, numbers, done }) {
    const first = Slots.parse(Slots.today());
    P = { patient, planId, care, numbers, done, picks: [], staffId: care.staff_id, month: first, day: null, appts: [], problems: [], busy: false };
    const box = document.createElement('div');
    box.className = 'sched-overlay open txo';
    box.id = 'ps-overlay';
    box.innerHTML = `
      <div class="sched-modal wide" role="dialog" aria-modal="true" aria-labelledby="ps-title">
        <div class="sched-header"><h2 id="ps-title">Schedule appointments</h2>
          <p>${E(patient.name)} · ${care.duration_weeks} weeks, ${care.sessions_per_week} a week</p></div>
        <div class="sched-body">
          <div class="ps-cols">
            <div>
              <label class="sched-section-title" for="ps-staff">Staff member</label>
              <select id="ps-staff" class="txp-input" onchange="PlanSchedule.staff(this.value)"></select>
              <div class="cal-wrapper">
                <div class="cal-header"><button type="button" class="cal-nav" onclick="PlanSchedule.turn(-1)" aria-label="Previous month">&#8249;</button>
                  <div class="cal-month" id="ps-month"></div>
                  <button type="button" class="cal-nav" onclick="PlanSchedule.turn(1)" aria-label="Next month">&#8250;</button></div>
                <div class="cal-grid" id="ps-cal"></div>
              </div>
            </div>
            <div><div class="sched-section-title" id="ps-day">Time</div>
              <div class="time-slot-grid" id="ps-times"></div><div id="ps-note"></div></div>
          </div>
          <div><div class="ps-listhead"><span class="sched-section-title" id="ps-count"></span>
              <button type="button" class="txp-chip" id="ps-fill" onclick="PlanSchedule.fill()">Repeat weekly</button></div>
            <div id="ps-msg" role="alert"></div>
            <div id="ps-list" class="ps-list"></div></div>
        </div>
        <div class="sched-footer"><button type="button" class="btn-outline" onclick="PlanSchedule.close()">Close</button>
          <button type="button" class="btn btn-primary" id="ps-book" onclick="PlanSchedule.book()"></button></div>
      </div>`;
    document.body.appendChild(box);
    document.body.style.overflow = 'hidden';
    render();
    await reload();
  }

  async function reload() {
    const [appts] = await Promise.allSettled([API.getAppointments(), Slots.load()]);
    if (!P) return;
    if (appts.status === 'fulfilled') P.appts = appts.value;
    else $('#ps-msg').innerHTML = `<div class="txp-flag red small">${E(appts.reason.message)}</div>`;
    render();
  }

  function close() {
    if (P && P.busy) return;
    if (P && P.picks.length && !confirm('Close without booking? The chosen times are not saved.')) return;
    remove();
  }
  function remove() {
    const box = $('#ps-overlay');
    if (box) box.remove();
    document.body.style.overflow = '';
    P = null;
  }

  /** The chosen times look like appointments of their own, so two sessions can't overlap either. */
  const asAppts = picks => picks.map(p => ({ id: 'pick', date: p.date, time: p.time, staff_id: p.staff_id, status: 'Confirmed', patient_name: P.patient.name }));
  const same = (p, day, time) => p.date === day && p.time === time;
  const number = i => P.numbers[i];

  function render() {
    if (!P) return;
    const staff = $('#ps-staff');
    staff.innerHTML = Slots.staffOptions(P.staffId, '', P.care.staff_name);
    $('#ps-month').textContent = Slots.monthName(P.month);
    $('#ps-cal').innerHTML = Slots.calendar(P.month, { appts: P.appts, staffId: P.staffId, selected: P.day,
      chosen: new Set(P.picks.map(p => p.date)), pick: 'PlanSchedule.pickDay' });
    $('#ps-day').textContent = P.day ? `${Slots.weekday(P.day)}, ${Slots.longDay(P.day)}` : 'Time';
    if (!P.day) {
      $('#ps-times').innerHTML = '<div class="slot-note" style="grid-column:1/-1">Pick a date first.</div>';
      $('#ps-note').innerHTML = '';
    } else {
      const slots = Slots.times(P.appts.concat(asAppts(P.picks)), P.day, P.staffId);
      $('#ps-times').innerHTML = slots.map(({ time, appt }) => {
        const mine = P.picks.some(p => same(p, P.day, time));
        return appt && !mine ? `<div class="time-pill booked" title="${E(appt.patient_name || 'Booked')}">${Slots.clock(time)}</div>`
          : `<div class="time-pill ${mine ? 'selected' : ''}" role="button" tabindex="0" onclick="PlanSchedule.pickTime('${time}')">${Slots.clock(time)}</div>`;
      }).join('') || '<div class="slot-note" style="grid-column:1/-1">No time left on this day.</div>';
      $('#ps-note').innerHTML = Slots.dayNote(P.appts, P.day, P.staffId);
    }
    const n = P.picks.length, all = P.numbers.length;
    $('#ps-count').textContent = `${n} of ${all} chosen`;
    $('#ps-fill').hidden = !n || n >= all;
    $('#ps-list').innerHTML = P.picks.map((p, i) => {
      const bad = P.problems.find(x => x.date === p.date && x.time === p.time), who = Slots.member(p.staff_id);
      return `
        <div class="ps-row ${bad ? 'bad' : ''}">
          <button type="button" class="ps-when" onclick="PlanSchedule.show(${i})"><b>Session ${number(i)}</b>
            <span>${Slots.weekday(p.date).slice(0, 3)}, ${Slots.longDay(p.date)} · <span class="ps-t">${Slots.clock(p.time)}</span></span>
            ${p.staff_id !== P.care.staff_id && who ? `<span>with ${E(who.name)}</span>` : ''}
            ${bad ? `<span class="txp-bad">${E(bad.message)}</span>` : p.moved ? '<span class="ps-moved">Next free time</span>' : ''}</button>
          <button type="button" class="ps-status ${p.status === 'Pending' ? 'pending' : ''}" onclick="PlanSchedule.status(${i})" aria-label="Status of session ${number(i)}: ${p.status === 'Pending' ? 'Pending' : 'Scheduled'}. Tap to change.">${p.status === 'Pending' ? 'Pending' : 'Scheduled'}</button>
          <button type="button" class="ps-x" onclick="PlanSchedule.drop(${i})" aria-label="Remove session ${number(i)}">&times;</button>
        </div>`;
    }).join('') || `<div class="slot-note">Pick the times of the first week, then tap Repeat weekly to fill the rest.</div>`;
    const btn = $('#ps-book');
    btn.disabled = !n || P.busy;
    btn.textContent = P.busy ? 'Booking…' : n > 1 ? `Confirm all ${n}` : 'Confirm';
  }

  function pickTime(time) {
    const i = P.picks.findIndex(p => same(p, P.day, time));
    if (i > -1) return drop(i);
    if (P.picks.length >= P.numbers.length) { showToast(`All ${P.numbers.length} sessions have a time. Take one off first.`, 'warning'); return; }
    P.picks.push({ date: P.day, time, status: 'Confirmed', staff_id: P.staffId });
    sorted();
  }
  function sorted() {
    P.picks.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    render();
  }
  function drop(i) {
    P.picks.splice(i, 1);
    render();
  }

  /** The nearest free time to `time` that day, or on one of the next days the clinic is open. */
  function freeNear(appts, day, time) {
    for (let n = 0; n < 7; n++) {
      const d = Slots.addDays(day, n);
      if (d < Slots.today() || Slots.closed(d)) continue;
      const free = Slots.times(appts, d, P.staffId).filter(s => !s.appt).map(s => s.time);
      if (free.length) return { date: d, time: free.reduce((a, b) => Math.abs(Slots.mins(b) - Slots.mins(time)) < Math.abs(Slots.mins(a) - Slots.mins(time)) ? b : a) };
    }
    return null;
  }

  /** Repeats the chosen week until every session has a time. With fewer times than visits per week, the missing visits
      are spread over the week at the same hour. */
  function fill() {
    const perWeek = Math.max(1, P.care.sessions_per_week), week = P.picks.slice(0, perWeek).map(p => ({ date: p.date, time: p.time }));
    while (week.length < perWeek) {
      const k = week.length;
      week.push({ date: Slots.addDays(week[0].date, Math.round(7 * k / perWeek)), time: week[0].time });
    }
    week.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const taken = P.appts.concat(asAppts(P.picks));
    for (let w = 0; P.picks.length < P.numbers.length && w < 60; w++) {
      for (const slot of week) {
        if (P.picks.length >= P.numbers.length) break;
        const day = Slots.addDays(slot.date, 7 * w);
        if (P.picks.some(p => same(p, day, slot.time) || (p.fromDay === day && p.fromTime === slot.time))) continue;
        const free = freeNear(taken, day, slot.time);
        if (!free) continue;
        const pick = { ...free, status: 'Confirmed', staff_id: P.staffId, fromDay: day, fromTime: slot.time, moved: free.date !== day || free.time !== slot.time };
        P.picks.push(pick);
        taken.push(...asAppts([pick]));
      }
    }
    P.problems = [];
    sorted();
    const moved = P.picks.filter(p => p.moved).length;
    if (moved) showToast(`${moved} ${moved > 1 ? 'times were' : 'time was'} not free, so the next free time is chosen.`, 'info');
  }

  async function book() {
    P.busy = true; P.problems = [];
    $('#ps-msg').innerHTML = '';
    render();
    try {
      const answer = await API._fetch(`/treatment/patients/${P.patient.id}/plans/${P.planId}/appointments`, 'POST', {
        items: P.picks.map((p, i) => ({ session_number: number(i), date: p.date, time: p.time, status: p.status, staff_id: p.staff_id })) });
      const n = P.picks.length, done = P.done;
      remove();
      showToast(n > 1 ? `${n} appointments are booked.` : 'The appointment is booked.');
      done(answer);
    } catch (e) {
      P.busy = false;
      P.problems = (e.detail && e.detail.conflicts) || [];
      await reload();
      $('#ps-msg').innerHTML = `<div class="txp-flag red small">${E(e.message)}${P.problems.length ? ' Change the marked ones.' : ''}</div>`;
      const bad = $('.ps-row.bad'); if (bad) bad.scrollIntoView({ block: 'nearest' });
    }
  }

  document.addEventListener('keydown', e => { if (e.key === 'Escape' && P) close(); });

  window.PlanSchedule = { open, close, book, fill, drop, pickTime,
    pickDay: day => { P.day = day; render(); if (window.innerWidth < 760) $('#ps-day').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); },
    turn: n => { P.month = new Date(P.month.getFullYear(), P.month.getMonth() + n, 1); render(); },
    staff: id => { P.staffId = id; render(); },
    status: i => { const p = P.picks[i]; p.status = p.status === 'Pending' ? 'Confirmed' : 'Pending'; render(); },
    show: i => { const p = P.picks[i]; P.day = p.date; P.staffId = p.staff_id; P.month = Slots.parse(p.date); render(); } };
})();
