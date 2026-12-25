/* More > Staff & Patient Monitoring (backend/app/monitoring.py). Every number comes from the clinic's records when the page is opened.
 * People are listed by name, never ranked, and workload, sessions, documentation, feedback and progress stay apart. */
(function () {
  'use strict';
  const { E, I, when, day, face } = window.Page, can = (...k) => window.Access.can(...k), R = () => window.Recovery;
  const api = (path, method, body) => API._fetch('/monitoring' + path, method || 'GET', body || null);
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const PERIODS = [['week', 'This week'], ['month', 'This month'], ['last', 'Last month'], ['custom', 'Other dates']];
  const PLAN = { active: 'Under treatment', 'Not scheduled': 'Not scheduled', Scheduled: 'Scheduled', 'In progress': 'In progress', Completed: 'Completed' };
  const STATE = { completed: ['Completed', 'ok'], upcoming: ['Upcoming', 'info'], pending: ['Pending', 'warn'], missed: ['Missed', 'err'], cancelled: ['Cancelled', ''], unmarked: ['Not marked yet', 'warn'] };
  const TONE = { 'Not scheduled': 'warn', Scheduled: 'info', 'In progress': 'ok', Completed: '' };
  const n = (v, unit) => v === null || v === undefined ? '<span class="mo-nodata">No data yet</span>' : `${v}${unit || ''}`;
  const count = (v, one, many) => `${v} ${v === 1 ? one : many}`;

  function dates(f) {
    const t = new Date(), a = new Date(t);
    if (f.period === 'week') { a.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return [iso(a), iso(t)]; }
    if (f.period === 'last') return [iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), iso(new Date(t.getFullYear(), t.getMonth(), 0))];
    if (f.period === 'custom') return [f.from, f.to];
    return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), iso(t)];
  }
  const query = f => {
    const [from, to] = dates(f), q = new URLSearchParams();
    Object.entries({ date_from: from, date_to: to, staff_id: f.staff, patient_id: f.patient, plan_status: f.plan, appointment: f.appointment, recovery: f.recovery, rating: f.rating, attention: f.attention ? 'true' : '' })
      .forEach(([k, v]) => { if (v) q.set(k, v); });
    return '?' + q;
  };
  /** The row with the time to look at. Resolves false when the window for other dates was closed. */
  async function pickPeriod(f, value) {
    if (value !== 'custom') { f.period = value; return true; }
    const [a, b] = dates(f), v = await window.Page.ask({ title: 'Choose the dates', ok: 'Show',
      html: `<label class="pg-f"><span>From</span><input type="date" name="from" value="${a}"></label><label class="pg-f"><span>To</span><input type="date" name="to" value="${b}"></label>`,
      check: x => !x.from || !x.to ? 'Please choose both dates.' : x.from > x.to ? 'The first date must be before the second.' : '' });
    if (!v) return false;
    Object.assign(f, { period: 'custom', ...v }); return true;
  }
  const periodSelect = f => `<select data-change="period" aria-label="Period">${PERIODS.map(([k, l]) => `<option value="${k}" ${f.period === k ? 'selected' : ''}>${k === 'custom' && f.period === k ? `${day(f.from)} to ${day(f.to)}` : l}</option>`).join('')}</select>`;

  // ------------------------------------------------------------------ the page
  async function open(first) {
    let tab = first || 'overview', d = null, extra = null, seq = 0, showDone = false, openOnly = true;
    const f = { period: 'month', from: '', to: '', staff: '', patient: '', plan: '', appointment: '', recovery: '', rating: '', attention: false };
    const MORE = ['patient', 'plan', 'appointment', 'recovery', 'rating', 'attention'];
    const reload = () => { extra = null; return load(); };
    const p = window.Page.open({ title: 'Staff & Patient Monitoring', sub: 'From your clinic\'s own records', cls: 'mo-page',
      actions: `<button type="button" class="ds-btn" data-act="again" aria-label="Load again">${I('refresh-cw', 17)}</button>`, act: {
        again: reload, load: reload, tab: b => { go(b.dataset.id); },
        period: async b => { if (await pickPeriod(f, b.value)) reload(); else b.value = f.period; },
        staff: b => { f.staff = b.value; reload(); }, more, clear: () => { MORE.forEach(k => { f[k] = k === 'attention' ? false : ''; }); f.staff = ''; reload(); },
        drop: b => { const k = b.dataset.id; f[k] = k === 'attention' ? false : ''; reload(); },
        card: b => {
          const k = b.dataset.id;
          if (['staff', 'recovery', 'attention', 'feedback'].includes(k)) return go(k);
          if (k === 'improving') { f.plan = 'active'; showDone = false; }
          const el = p.$('.mo-cases'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
        person: b => person(b.dataset.id, f),
        patient: b => R().open(b.dataset.id),
        done: () => { showDone = !showDone; draw(); },
        reviewed: () => { openOnly = !openOnly; draw(); },
        seen: async b => {
          const r = d.attention.find(x => x.patient_id === b.dataset.id);
          const row = await api('/attention/review', 'POST', { patient_id: r.patient_id, keys: r.reasons.filter(x => !x.reviewed).map(x => x.key) });
          Object.assign(r, row); d.cards.attention = d.attention.filter(x => x.open).length; draw(); window.showToast('Marked as reviewed. The treatment plan is not changed.', 'success');
        },
        write_note: async b => { if (await R().note({ patientId: b.dataset.id, kind: b.dataset.kind })) reload(); },
        fbseen: async b => { const s = await API._fetch(`/feedback/${b.dataset.id}/review`, 'POST'); extra.items = extra.items.map(x => x.id === s.id ? s : x); draw(); },
        fbset: settings, ask: b => R().askFeedback(b.dataset.id),
      } });
    p.el.page = p;
    Object.entries(R().actions(() => reload())).forEach(([k, v]) => { if (k !== 'patient') p.act[k] = v; });
    await load();

    function go(id) { tab = id; p.scroll.scrollTop = 0; extra = null; load(d && d.query === query(f)); }

    async function load(keep) {
      const mine = ++seq;
      if (!d) p.wait(); else p.body.classList.add('mo-busy');
      try {
        if (!keep || !d) { const got = await api(query(f)); if (mine !== seq || !p.open) return; d = got; d.query = query(f); }
        if (!extra && tab === 'recovery') extra = await api('/recovery' + query(f));
        if (!extra && tab === 'feedback') { const [a, b] = dates(f); extra = await API._fetch(`/feedback?date_from=${a}&date_to=${b}&staff_id=${encodeURIComponent(f.staff)}&patient_id=${encodeURIComponent(f.patient)}`, 'GET'); extra.ask = can('feedback.ask') ? await API._fetch('/feedback/ask', 'GET') : []; }
      } catch (e) { if (mine === seq && p.open) { p.body.classList.remove('mo-busy'); d = null; p.fail(e, 'load'); } return; }
      if (mine !== seq || !p.open) return;
      p.body.classList.remove('mo-busy'); draw();
    }

    async function more() {
      const opt = (list, v) => `<option value="">All</option>${list.map(([k, l]) => `<option value="${E(k)}" ${v === k ? 'selected' : ''}>${E(l)}</option>`).join('')}`;
      const v = await window.Page.ask({ title: 'More filters', ok: 'Show', wide: true, html: `<div class="mo-filters">
        <label class="pg-f"><span>Patient</span><select name="patient">${opt(d.options.patients.map(x => [x.id, x.name]), f.patient)}</select></label>
        <label class="pg-f"><span>Treatment</span><select name="plan">${opt(Object.entries(PLAN), f.plan)}</select></label>
        <label class="pg-f"><span>Appointments</span><select name="appointment">${opt(Object.entries(STATE).map(([k, x]) => [k, x[0]]), f.appointment)}</select></label>
        <label class="pg-f"><span>Recovery status</span><select name="recovery">${opt([...Object.entries(R().STATUS).map(([k, x]) => [k, x[0]]), ['missing', 'No update yet']], f.recovery)}</select></label>
        ${can('monitoring.feedback') ? `<label class="pg-f"><span>Feedback</span><select name="rating">${opt([['positive', '4 and 5 stars'], ['neutral', '3 stars'], ['negative', '1 and 2 stars']], f.rating)}</select></label>` : ''}
        ${can('monitoring.recovery') ? `<label class="mo-check"><input type="checkbox" name="attention" ${f.attention ? 'checked' : ''}><span>Only patients who need attention</span></label>` : ''}</div>` });
      if (v) { Object.assign(f, v); reload(); }
    }

    function bar() {
      const word = { patient: () => (d.options.patients.find(x => x.id === f.patient) || {}).name, plan: () => PLAN[f.plan], appointment: () => STATE[f.appointment][0] + ' appointments',
        recovery: () => f.recovery === 'missing' ? 'No update yet' : R().STATUS[f.recovery][0], rating: () => ({ positive: '4 and 5 stars', neutral: '3 stars', negative: '1 and 2 stars' })[f.rating], attention: () => 'Need attention' };
      const on = MORE.filter(k => f[k]);
      return `<div class="mo-bar1">${periodSelect(f)}<select data-change="staff" aria-label="Staff member"><option value="">All staff</option>${d.options.staff.map(s => `<option value="${E(s.id)}" ${f.staff === s.id ? 'selected' : ''}>${E(s.name)}</option>`).join('')}</select>
          <button type="button" class="ds-btn ds-btn-soft" data-act="more">${I('settings-2', 16)}<span>More filters</span></button></div>
        ${on.length ? `<div class="mo-on">${on.map(k => `<button type="button" class="pg-chip on" data-act="drop" data-id="${k}" aria-label="Remove filter ${E(word[k]() || '')}">${E(word[k]() || '')}${I('x', 13)}</button>`).join('')}<button type="button" class="pg-link" data-act="clear">Clear all</button></div>` : ''}`;
    }

    function draw() {
      const top = p.scroll.scrollTop, c = d.cards;
      p.tabs([['overview', 'Overview', 0], ...(can('monitoring.staff') ? [['staff', 'Staff', 0]] : []), ...(can('monitoring.recovery') ? [['attention', 'Attention', c.attention], ['recovery', 'Recovery', 0]] : []), ...(can('monitoring.feedback') ? [['feedback', 'Feedback', 0]] : [])], tab);
      p.updates = tab === 'recovery' && extra ? extra.items : [];
      p.body.innerHTML = bar() + ({ overview, staff: staffTab, attention: attentionTab, recovery: recoveryTab, feedback: feedbackTab })[tab]();
      p.scroll.scrollTop = top; window.Page.faces(p.body);
    }

    // ---------- overview
    function overview() {
      const c = d.cards, period = d.since === d.until ? day(d.since) : `${day(d.since)} to ${day(d.until)}`;
      const card = (id, ic, value, label, sub, tone, off) => `<button type="button" class="mo-card ${tone || ''}" data-act="card" data-id="${id}" ${off ? 'disabled' : ''}><span class="mo-ci">${I(ic, 18)}</span><b>${value}</b><span>${label}</span><small>${sub}</small></button>`;
      return `<h3 class="pg-h">Now</h3><div class="mo-cards">
          ${card('staff', 'users', c.staff, 'Active staff', 'In your clinic', '', !can('monitoring.staff'))}
          ${card('patients', 'heart-pulse', c.patients, 'Patients under treatment', 'With an approved plan')}
          ${card('plans', 'notebook-pen', c.plans, 'Active plans', 'Not finished yet')}
          ${card('upcoming', 'calendar-days', c.upcoming, 'Upcoming sessions', 'Booked with a time')}
          ${card('pending', 'calendar-clock', c.pending, 'Pending appointments', 'Not confirmed or no time yet', c.pending ? 'warn' : '')}
          ${can('monitoring.recovery') ? card('improving', 'trending-up', c.improving, 'Improving', 'By their latest update', 'ok')
          + card('attention', 'triangle-alert', c.attention, 'Need attention', 'Not reviewed yet', c.attention ? 'err' : '')
          + card('recovery', 'pencil', c.due, 'Updates to write', 'Sessions without an update', c.due ? 'warn' : '') : ''}</div>
        <h3 class="pg-h">${E(period)}</h3><div class="mo-cards">
          ${card('completed', 'circle-check', c.completed, 'Sessions completed', c.missed ? `${c.missed} missed` : 'None missed')}
          ${can('monitoring.feedback') ? card('feedback', 'star', c.feedback, 'Feedback received', c.rating === null ? 'No ratings yet' : `${c.rating} of 5 on average`) : ''}</div>
        ${c.unmarked ? `<p class="pg-note warn">${I('info', 16)}<span>${count(c.unmarked, 'session is', 'sessions are')} over, but nobody marked ${c.unmarked === 1 ? 'it' : 'them'} as completed or missed. Until then ${c.unmarked === 1 ? 'it is' : 'they are'} not counted as completed.</span></p>` : ''}
        <h3 class="pg-h mo-cases">Patients under treatment</h3>${caseList(d.cases)}`;
    }

    function caseList(all) {
      const live = all.filter(c => c.active), old = all.filter(c => !c.active), list = showDone ? all : live;
      return `${list.map(caseRow).join('') || `<p class="pg-none">${all.length ? 'Nobody is under treatment with these filters.' : MORE.some(k => f[k]) || f.staff ? 'No patients match these filters.' : 'As soon as a treatment plan is approved, the patient appears here.'}</p>`}
        ${old.length ? `<button type="button" class="pg-link" data-act="done">${showDone ? 'Hide finished plans' : `Show ${count(old.length, 'finished or older plan', 'finished or older plans')}`}</button>` : ''}`;
    }

    // ---------- staff
    function staffTab() {
      return d.staff.length ? `<p class="pg-tip">Everyone is listed by name. A busy week, or patients who are more ill, change these numbers, so they are not a mark for how well somebody works.</p>
        <div class="mo-staff">${d.staff.map(s => `<button type="button" class="mo-person" data-act="person" data-id="${E(s.id)}"><span class="mo-ph">${face(s, 48)}<span class="sa-who"><b>${E(s.name)}</b><small>${E(s.designation)}</small></span>${I('chevron-right', 18)}</span>
          <span class="mo-grid">${cell(s.workload.active, 'Active patients')}${cell(s.workload.assigned, 'Assigned in total')}${cell(s.workload.sessions, 'Sessions')}${cell(s.activity.completed, 'Completed')}${cell(s.workload.upcoming, 'Upcoming')}${cell(s.activity.missed + s.activity.cancelled, 'Missed or cancelled')}
          ${cell(s.documentation.pending, 'Updates to write', s.documentation.pending ? 'warn' : '')}${can('monitoring.feedback') ? cell(s.feedback.average === null ? '-' : s.feedback.average, `${count(s.feedback.count, 'rating', 'ratings')}`) : ''}</span>
          <span class="mo-mini">${s.workload.active ? `${s.progress.improving} improving, ${s.progress.unchanged} no change, ${s.progress.worsening} worse or doctor review, ${s.progress.unknown} no update` : 'No active patients'}</span></button>`).join('')}</div>`
        : '<p class="pg-none">Nobody here treats patients yet.</p>';
    }

    // ---------- attention
    function attentionTab() {
      const list = d.attention.filter(r => openOnly ? r.open : true), old = d.attention.filter(r => !r.open).length;
      return `<p class="pg-tip">These are signs from your records, not a diagnosis. Nothing here changes a treatment plan.</p>
        ${list.map(r => `<article class="rc-card ${r.serious ? 'alarm' : ''}"><header>${face({ name: r.patient_name }, 42)}<div><b><button type="button" class="pg-link" data-act="patient" data-id="${E(r.patient_id)}">${E(r.patient_name)}</button>${r.age === null ? '' : `, ${r.age}`}</b>
            <small>${r.staff_name ? `With ${E(r.staff_name)}. ` : ''}${r.last ? `Last visit ${E(day(r.last))}` : 'No visit yet'}</small></div>${r.recovery ? R().pill(r.recovery) : ''}</header>
          <ul class="mo-why">${r.reasons.filter(x => !openOnly || !x.reviewed).map(x => `<li class="${x.reviewed ? 'old' : ''}">${I(x.reviewed ? 'circle-check' : ['worse', 'review', 'concern', 'pain'].includes(x.kind) ? 'triangle-alert' : 'flag', 16)}<span><b>${E(x.label)}</b>${x.text ? `<span>${E(x.text)}</span>` : ''}<small>Since ${E(day(x.at.slice(0, 10)))}${x.reviewed ? `. Reviewed by ${E(x.reviewed.by_name)}, ${E(when(x.reviewed.at))}` : ''}</small></span></li>`).join('')}</ul>
          ${r.recovery_comment ? `<p class="rc-main">Latest update, ${E(when(r.recovery_at))}: ${E(r.recovery_comment)}</p>` : ''}
          <footer><button type="button" class="pg-chip" data-act="patient" data-id="${E(r.patient_id)}">${I('activity', 15)}Recovery history</button>
            ${can('monitoring.review') ? `<button type="button" class="pg-chip" data-act="write_note" data-kind="observation" data-id="${E(r.patient_id)}">${I('stethoscope', 15)}Observation</button>
            <button type="button" class="pg-chip" data-act="write_note" data-kind="instruction" data-id="${E(r.patient_id)}">${I('clipboard-list', 15)}Instruction</button>
            <button type="button" class="pg-chip" data-act="write_note" data-kind="reassessment" data-id="${E(r.patient_id)}">${I('refresh-cw', 15)}Ask to assess again</button>
            ${r.open ? `<button type="button" class="pg-chip on" data-act="seen" data-id="${E(r.patient_id)}">${I('check', 15)}Mark as reviewed</button>` : ''}` : ''}</footer></article>`).join('')
          || window.DS.empty({ icon: 'circle-check', title: 'Nobody needs attention now', text: 'Worsening, concerns, missed appointments, late updates, stopped treatments and low feedback appear here by themselves.' })}
        ${old ? `<button type="button" class="pg-link" data-act="reviewed">${openOnly ? `Show ${old} reviewed` : 'Hide reviewed'}</button>` : ''}`;
    }

    // ---------- recovery
    function recoveryTab() {
      const c = extra.count, most = Math.max(1, ...Object.values(c));
      return `<div class="pg-card2"><b>${count(extra.total, 'update', 'updates')} in this period</b><div class="mo-rows">${Object.entries(R().STATUS).map(([k, [l, tone, ic]]) => `<div class="mo-rowb ${tone}"><span>${I(ic, 14)}${l}</span><i><em style="width:${100 * c[k] / most}%"></em></i><b>${c[k]}</b></div>`).join('')}</div></div>
        ${d.cards.due ? `<div class="pg-note warn">${I('pencil', 16)}<span>${count(d.cards.due, 'session has', 'sessions have')} no recovery update yet.</span><button type="button" class="pg-link" data-act="due">Show</button></div>` : ''}
        ${extra.items.map(u => R().updateCard(u, u.patient_name)).join('') || window.DS.empty({ icon: 'activity', title: 'No recovery updates in this period', text: 'Staff write them after each session of a treatment plan.' })}`;
    }
    p.act.due = () => window.Notices.open('write');

    // ---------- feedback
    function feedbackTab() {
      const s = extra.summary, most = Math.max(1, ...Object.values(s.stars)), items = extra.items.filter(x => !f.rating || x.mood === f.rating);
      return `<div class="mo-two"><div class="pg-card2"><div class="mo-big"><b>${s.average === null ? '-' : s.average}</b><span>${s.average === null ? 'No ratings in this period' : `of 5 on average<small>${count(s.count, 'answer', 'answers')}: ${s.positive} positive, ${s.neutral} neutral, ${s.negative} negative</small>`}</span></div>
          <div class="mo-rows">${Object.entries(s.stars).reverse().map(([k, v]) => `<div class="mo-rowb"><span>${k} ${k === '1' ? 'star' : 'stars'}</span><i><em style="width:${100 * v / most}%"></em></i><b>${v}</b></div>`).join('')}</div></div>
        <div class="pg-card2"><b>What they rated</b><div class="mo-rows">${s.questions.map(q => `<div class="mo-rowb"><span>${E(q.label)}</span><i><em style="width:${q.average === null ? 0 : q.average * 20}%"></em></i><b>${q.average === null ? '-' : q.average}</b></div>`).join('')}</div>
          ${s.months.length > 1 ? `<b class="mo-sub">Average by month</b><div class="mo-rows">${s.months.map(m => `<div class="mo-rowb"><span>${new Date(m.month + '-01T00:00').toLocaleDateString([], { month: 'long', year: 'numeric' })}</span><i><em style="width:${m.average * 20}%"></em></i><b>${m.average}</b></div>`).join('')}</div>` : ''}</div></div>
        ${extra.ask.length ? `<div class="pg-card2"><b>Can be asked now</b><p class="pg-tip">By your settings. Sending the link costs nothing.</p>${extra.ask.slice(0, 12).map(a => `<div class="mo-ask"><span><b>${E(a.patient_name)}</b><small>${E(a.why)}, last visit ${E(day(a.last_session))}</small></span><button type="button" class="ds-btn ds-btn-soft" data-act="ask" data-id="${E(a.patient_id)}">${I('send', 15)}<span>Ask</span></button></div>`).join('')}</div>` : ''}
        <div class="pg-note">${I('star', 16)}<span>${extra.google ? 'After answering, every patient also sees your Google review link. Google doesn\'t allow to show it only to happy patients.' : 'Add your Google review link under Billing, Settings. Then every patient sees it after answering.'} ${extra.waiting ? `${count(extra.waiting, 'patient was', 'patients were')} asked and did not answer yet.` : ''}</span></div>
        ${extra.can_change_settings ? `<button type="button" class="ds-btn ds-btn-soft" data-act="fbset">${I('settings-2', 16)}<span>When to ask patients</span></button>` : ''}
        <h3 class="pg-h">Answers</h3>${items.map(x => `<article class="rc-card ${x.mood === 'negative' && !x.reviewed ? 'alarm' : ''}"><header><div><b><button type="button" class="pg-link" data-act="patient" data-id="${E(x.patient_id)}">${E(x.patient_name)}</button></b><small>${E(when(x.created_at))}${x.staff_name ? `. Treated by ${E(x.staff_name)}` : ''}</small></div>${R().stars(x.rating)}</header>
          ${x.comments ? `<p class="rc-main">${E(x.comments)}</p>` : ''}${x.suggestions ? `<dl><div><dt>What we can do better</dt><dd>${E(x.suggestions)}</dd></div></dl>` : ''}
          <p class="mo-sm">${[['treatment', 'Treatment'], ['staff', 'Staff'], ['appointments', 'Booking']].filter(([k]) => x[k]).map(([k, l]) => `${l} ${x[k]} of 5`).join(', ')}</p>
          <footer>${x.reviewed ? `<span class="rc-seen">${I('circle-check', 15)}Reviewed by ${E(x.reviewed.by_name)}, ${E(when(x.reviewed.at))}</span>` : `<button type="button" class="pg-chip" data-act="fbseen" data-id="${x.id}">${I('check', 15)}Mark as reviewed</button>`}</footer></article>`).join('')
          || window.DS.empty({ icon: 'star', title: 'No feedback in this period', text: 'Open a patient and choose "Ask for feedback". The patient answers on their phone, without signing in.' })}`;
    }

    async function settings() {
      const s = extra.settings;
      const v = await window.Page.ask({ title: 'When to ask patients', ok: 'Save', html: `<p>The app shows who can be asked. You or your staff send the link.</p>
        <label class="pg-f"><span>After this many completed sessions</span><input type="number" name="every" min="0" max="50" inputmode="numeric" value="${s.feedback_every}"><small>0 = not by number of sessions</small></label>
        <label class="mo-check"><input type="checkbox" name="end" ${s.feedback_at_end ? 'checked' : ''}><span>When all sessions of the plan are done</span></label>
        <label class="pg-f"><span>Days between two requests to the same patient</span><input type="number" name="gap" min="1" max="180" inputmode="numeric" value="${s.feedback_gap_days}"></label>`,
        check: async x => {
          const every = Number(x.every), gap = Number(x.gap);
          if (!Number.isInteger(every) || every < 0 || every > 50) return 'Please write a number of sessions from 0 to 50.';
          if (!Number.isInteger(gap) || gap < 1 || gap > 180) return 'Please write 1 to 180 days.';
          await API._fetch('/feedback/settings', 'PUT', { feedback_every: every, feedback_at_end: x.end, feedback_gap_days: gap }); return '';
        } });
      if (v) { window.showToast('Saved.', 'success'); reload(); }
    }
  }

  const cell = (v, label, tone) => `<span class="${tone || ''}"><b>${v}</b><small>${label}</small></span>`;
  function caseRow(c) {
    const share = c.total ? Math.min(100, Math.round(100 * c.completed / c.total)) : 0;
    return `<button type="button" class="mo-case" data-act="patient" data-id="${E(c.patient_id)}"><span class="mo-c1"><b>${E(c.patient_name)}${c.age === null ? '' : `<small>, ${c.age} years</small>`}</b><small>${[c.doctor_name && `Plan by ${E(c.doctor_name)}`, c.staff_name ? `with ${E(c.staff_name)}` : 'no staff member yet'].filter(Boolean).join(', ')}</small>
        <small>${c.start ? `Since ${E(day(c.start))}` : ''}${c.weeks ? `, ${c.weeks} weeks, ${c.per_week} a week` : ''}</small></span>
      <span class="mo-c2"><small>${c.completed} of ${c.total} sessions, ${c.remaining} left${c.missed ? `, ${c.missed} missed` : ''}</small><span class="mo-bar"><i style="width:${share}%"></i></span><small>${c.next ? `Next: ${E(day(c.next.date))}, ${E(Slots.clock(c.next.time))}` : c.status === 'Completed' ? 'All done' : 'No next appointment'}</small></span>
      <span class="mo-c3"><span class="ds-pill ${TONE[c.status]}">${c.status}</span>${can('monitoring.recovery') ? R().pill(c.recovery) : ''}${c.due ? `<small class="mo-late">${count(c.due, 'update', 'updates')} to write</small>` : ''}</span></button>`;
  }

  // ------------------------------------------------------------------ one staff member
  async function person(id, from) {
    let d = null, tab = 'numbers', state = '';
    const f = { period: from.period, from: from.from, to: from.to };
    const q = () => { const [a, b] = dates(f); return `?date_from=${a}&date_to=${b}`; };
    const p = window.Page.open({ title: 'Staff', sub: '', cls: 'mo-page', act: {
      load, tab: b => { tab = b.dataset.id; draw(); p.scroll.scrollTop = 0; }, patient: b => R().open(b.dataset.id),
      period: async b => { if (await pickPeriod(f, b.value)) load(); else b.value = f.period; }, state: b => { state = b.dataset.id; draw(); },
      ask: async () => { await R().note({ kind: '', to: d.person.user_id, toName: d.person.name }); },
      report: async () => {
        await window.Page.download(`/monitoring/staff/${encodeURIComponent(id)}/report.pdf${q()}`, `Staff report - ${d.person.name}.pdf`);
      },
    } });

    async function load() {
      if (!d) p.wait(); else p.body.classList.add('mo-busy');
      try { d = await api(`/staff/${encodeURIComponent(id)}${q()}`); } catch (e) { if (p.open) { p.body.classList.remove('mo-busy'); d = null; p.fail(e, 'load'); } return; }
      if (!p.open) return;
      p.body.classList.remove('mo-busy'); p.title(d.person.name, d.person.designation || 'Not in the team any more'); draw();
    }

    function draw() {
      p.tabs([['numbers', 'Overview', 0], ['patients', 'Patients', 0], ['sessions', 'Sessions', 0], ['activity', 'Activity', 0]], tab);
      p.body.innerHTML = `<div class="sa-card">${face(d.person, 58)}<div class="sa-who"><b>${E(d.person.name)}</b><small>${E([d.person.designation, d.person.qualification].filter(Boolean).join(', '))}</small></div></div>
        <div class="mo-bar1">${periodSelect(f)}${d.can_report ? `<button type="button" class="ds-btn ds-btn-primary" data-act="report">${I('file-down', 16)}<span>PDF report</span></button>` : ''}
          ${d.person.user_id && d.person.user_id !== window.currentUser.id && can('monitoring.review') ? `<button type="button" class="ds-btn ds-btn-soft" data-act="ask">${I('message-square-text', 16)}<span>Write to ${E(d.person.name.split(' ')[0])}</span></button>` : ''}</div>
        ${({ numbers, patients, sessions, activity })[tab]()}`;
      window.Page.faces(p.body);
    }

    function numbers() {
      const a = d.numbers, b = d.earlier;
      const row = (label, now, was, unit) => `<tr><th scope="row">${label}</th><td>${n(now, unit)}</td><td>${was === undefined ? '' : was === null ? '-' : `${was}${unit || ''}`}</td></tr>`;
      const box = (title, icon, rows) => `<section class="pg-card2"><h3>${I(icon, 17)}${title}</h3><table class="mo-table"><thead><tr><th></th><th>This period</th><th>Before</th></tr></thead><tbody>${rows}</tbody></table></section>`;
      return `<div class="mo-boxes">
        ${box('Workload', 'users', row('Patients assigned', a.workload.assigned) + row('Under treatment now', a.workload.active) + row('Patients seen', a.workload.handled, b.workload.handled) + row('Sessions', a.workload.sessions, b.workload.sessions) + row('Coming sessions', a.workload.upcoming))}
        ${box('Sessions and attendance', 'calendar-days', row('Completed', a.activity.completed, b.activity.completed) + row('Missed', a.activity.missed, b.activity.missed) + row('Cancelled', a.activity.cancelled, b.activity.cancelled) + row('Not marked yet', a.activity.unmarked, b.activity.unmarked) + row('Attendance', a.activity.attendance, b.activity.attendance, '%'))}
        ${box('Recovery updates', 'activity', row('Written', a.documentation.written, b.documentation.written) + row('Still to be written', a.documentation.pending, b.documentation.pending) + row('Complete', a.documentation.completion, b.documentation.completion, '%'))}
        ${can('monitoring.feedback') ? box('Patient feedback', 'star', row('Answers', a.feedback.count, b.feedback.count) + row('Average of 5', a.feedback.average, b.feedback.average)) : ''}
        ${box('Progress of active patients', 'trending-up', row('Improving', a.progress.improving) + row('No significant change', a.progress.unchanged) + row('Worse or doctor review', a.progress.worsening) + row('No update yet', a.progress.unknown))}</div>
        <p class="pg-tip">Before = ${E(day(d.before.since))} to ${E(day(d.before.until))}. Attendance = completed of completed and missed. These are counts, not a mark for how well somebody works.</p>`;
    }
    const patients = () => d.cases.map(caseRow).join('') || '<p class="pg-none">No patients are assigned.</p>';
    function sessions() {
      const found = d.sessions.filter(s => !state || s.state === state);
      return `<div class="rc-types">${['', ...Object.keys(STATE)].map(k => `<button type="button" class="pg-chip ${k === state ? 'on' : ''}" data-act="state" data-id="${k}" aria-pressed="${k === state}">${k ? STATE[k][0] : 'All'} ${k ? d.sessions.filter(s => s.state === k).length : d.sessions.length}</button>`).join('')}</div>
        ${found.map(s => `<button type="button" class="mo-case" data-act="patient" data-id="${E(s.patient_id)}"><span class="mo-c1"><b>${E(s.patient_name)}</b><small>${E(s.session_type || `Session ${s.session_number}`)}</small></span>
          <span class="mo-c2"><b>${E(day(s.date))}</b><small>${s.time ? E(Slots.clock(s.time)) : 'No time'}</small></span><span class="mo-c3"><span class="ds-pill ${STATE[s.state][1]}">${STATE[s.state][0]}</span>${s.update_status ? R().pill(s.update_status) : s.due ? '<small class="mo-late">Update to write</small>' : ''}</span>
          ${s.notes ? `<small class="mo-n">${E(s.notes)}</small>` : ''}</button>`).join('') || '<p class="pg-none">No sessions here.</p>'}`;
    }
    const activity = () => d.activity.length ? `<ol class="rc-line">${d.activity.map(x => `<li><span class="rc-dot info">${I(x.what === 'Feedback received' ? 'star' : /^Recovery/.test(x.what) ? 'activity' : /^Session|^Appointment/.test(x.what) ? 'calendar-days' : 'check', 14)}</span><div><b>${E(x.what)}</b>${x.patient_id ? ` <button type="button" class="pg-link" data-act="patient" data-id="${E(x.patient_id)}">${E(x.patient_name)}</button>` : ''}${x.more ? `<p>${E(x.more)}</p>` : ''}<small>${E(when(x.at))}${x.by ? ` by ${E(x.by)}` : ''}</small></div></li>`).join('')}</ol>`
      : '<p class="pg-none">No activity in this period.</p>';

    await load();
  }

  window.Monitoring = { open };
})();
