/* Dates, free times and the calendar. Used by the scheduler (app.js), by the window that books a whole treatment plan
   (plan-schedule.js) and by the Treatment Plan page, so all of them show the same times as free. */
(function () {
  'use strict';
  const DEFAULT_TIMES = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let options = { hours: { session_minutes: 45, working_days: [], holidays: [] }, members: [] };

  /** The clinic's hours and its active members. The last answer stays when the connection fails. */
  async function load() {
    options = await API._fetch('/appointments/options', 'GET');
    return options;
  }

  const p2 = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const parse = day => { const [y, m, d] = String(day).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (day, n) => { const d = parse(day); d.setDate(d.getDate() + n); return iso(d); };
  const today = () => iso(new Date());
  const mins = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const hm = m => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
  const clock = t => { if (!t) return ''; const h = +t.slice(0, 2); return `${h % 12 || 12}:${t.slice(3, 5)} ${h >= 12 ? 'PM' : 'AM'}`; };
  const longDay = day => { if (!day) return ''; const d = parse(day); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };
  const weekday = day => LONG_DAYS[parse(day).getDay()];

  const minutes = a => Number(a.duration_minutes) || options.hours.session_minutes || 45;
  const member = id => options.members.find(m => m.id === id) || null;

  /** Still to be given a time: under New patients. A pending appointment with a coming date and time, or of a treatment
      plan, is on the appointments list instead. The server counts the same way (scheduling.is_waiting). */
  const isWaiting = a => a.status === 'Pending' && !(a.date && a.time && (a.plan_id || a.date >= today()));

  /** The appointment in the way of `w`, if any. The same rule as the server (repository.clash_in): one person can't have
      two that overlap; an appointment without staff keeps its start time for the whole clinic. */
  function clash(appts, w) {
    const start = mins(w.time);
    return appts.find(a => {
      if (a.status === 'Cancelled' || !a.time || String(a.date).slice(0, 10) !== w.date) return false;
      const theirs = mins(a.time);
      if (w.staff_id && a.staff_id === w.staff_id) return start < theirs + minutes(a) && theirs < start + minutes(w);
      return start === theirs && !(w.staff_id && a.staff_id);
    }) || null;
  }

  /** Why the clinic is closed that day; "" when it is open. */
  function closed(day) {
    const h = options.hours;
    if ((h.holidays || []).includes(day)) return 'The clinic is closed on this day.';
    if ((h.working_days || []).length && !h.working_days.includes(DAYS[parse(day).getDay()])) return `The clinic is closed on ${weekday(day)}s.`;
    return '';
  }

  /** The times of one day: [{ time, appt }], `appt` being what is booked there. Every half hour the clinic is open, and
      the end of each booking of the chosen person, so no time is lost between two appointments. */
  function times(appts, day, staffId) {
    const h = options.hours, len = h.session_minutes || 45, set = new Set();
    if (h.opening_time && h.closing_time) {
      const open = mins(h.opening_time), last = mins(h.closing_time) - len;
      const inBreak = t => h.break_start && h.break_end && t < mins(h.break_end) && mins(h.break_start) < t + len;
      for (let t = open; t <= last; t += 30) if (!inBreak(t)) set.add(t);
      if (h.break_end && mins(h.break_end) <= last) set.add(mins(h.break_end));
      if (staffId) appts.forEach(a => {
        if (a.staff_id !== staffId || a.status === 'Cancelled' || !a.time || a.date !== day) return;
        const end = mins(a.time) + minutes(a);
        if (end >= open && end <= last && !inBreak(end)) set.add(end);
      });
    } else DEFAULT_TIMES.forEach(t => set.add(mins(t)));
    const now = new Date(), from = day === today() && staffId ? now.getHours() * 60 + now.getMinutes() : -1;
    return [...set].filter(t => t >= from).sort((a, b) => a - b)
      .map(t => ({ time: hm(t), appt: clash(appts, { date: day, time: hm(t), staff_id: staffId || '' }) }));
  }

  /** What is booked that day for one person (or for everyone), in order. */
  const bookedOn = (appts, day, staffId) => appts.filter(a => a.date === day && a.time && a.status !== 'Cancelled' && (!staffId || a.staff_id === staffId))
    .sort((a, b) => a.time.localeCompare(b.time));

  /** One month. `pick` is the name of the function a tap calls with the date. */
  function calendar(month, { appts, staffId, selected, chosen, pick }) {
    const y = month.getFullYear(), m = month.getMonth(), now = today();
    let html = DAYS.map(d => `<div class="cal-day-name">${d}</div>`).join('') + '<div class="cal-date empty"></div>'.repeat(new Date(y, m, 1).getDay());
    for (let i = 1; i <= new Date(y, m + 1, 0).getDate(); i++) {
      const day = `${y}-${p2(m + 1)}-${p2(i)}`;
      let cls = 'cal-date', off = day < now ? 'This day has passed' : staffId ? closed(day) : '';
      if (off) cls += ' disabled';
      else {
        const slots = times(appts, day, staffId);
        cls += slots.every(s => s.appt) ? ' fully-booked' : bookedOn(appts, day, staffId).length ? ' partially-booked' : ' available';
      }
      if (day === selected) cls += ' active';
      if (chosen && chosen.has(day)) cls += ' chosen';
      html += `<div class="${cls}" data-day="${day}" ${off ? `title="${esc(off)}"` : `role="button" tabindex="0" aria-label="${longDay(day)}" onclick="${pick}('${day}')"`}>${i}</div>`;
    }
    return html;
  }
  const monthName = d => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

  /** What a person has that day, under the times. */
  function dayNote(appts, day, staffId) {
    if (!staffId || !day) return '';
    const rows = bookedOn(appts, day, staffId), who = member(staffId);
    if (!rows.length) return `<div class="slot-note">${esc(who ? who.name : 'This person')} has no bookings on this day.</div>`;
    return `<div class="slot-note"><b>${esc(who ? who.name : '')}</b> is booked:${rows.map(a =>
      `<div>${clock(a.time)} to ${clock(hm(mins(a.time) + minutes(a)))} · ${esc(a.patient_name || '')}${a.status === 'Pending' ? ' (pending)' : ''}</div>`).join('')}</div>`;
  }

  /** <option>s for a staff select. Someone who left the clinic stays visible on their old appointment. */
  function staffOptions(selected, empty, was) {
    const gone = selected && !member(selected) ? `<option value="${esc(selected)}" selected>${esc(was || 'Former member')} (left)</option>` : '';
    return (empty ? `<option value="">${esc(empty)}</option>` : '') + gone + options.members.map(m =>
      `<option value="${esc(m.id)}" ${m.id === selected ? 'selected' : ''}>${esc(m.name)}${m.designation ? ' · ' + esc(m.designation) : ''}</option>`).join('');
  }

  window.Slots = { load, options: () => options, member, clash, closed, times, bookedOn, calendar, monthName, dayNote, staffOptions,
    isWaiting, iso, parse, addDays, today, mins, hm, clock, longDay, weekday, minutes, esc };
})();
