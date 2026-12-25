/* How a patient is doing: the updates staff write after a session, what doctors answer, and the timeline (backend/app/routes/recovery.py).
 *
 *   Recovery.open(patientId, { tab, focus })   the patient's page; `focus` = id of an update or note to show
 *   Recovery.write(appointmentId)              the form after a session. Resolves with true when it was saved
 *   Recovery.note({ patientId, kind, to })     an observation, question, instruction, ... */
(function () {
  'use strict';
  const { E, I, when, day } = window.Page, can = (...k) => window.Access.can(...k);
  const api = (path, method, body) => API._fetch('/recovery' + path, method || 'GET', body || null);
  // The label is always written next to the colour
  const STATUS = {
    significant: ['Significant Improvement', 'ok', 'trending-up'], moderate: ['Moderate Improvement', 'ok', 'trending-up'], slight: ['Slight Improvement', 'ok', 'trending-up'],
    none: ['No Significant Change', 'warn', 'minus'], worse: ['Condition Worsening', 'err', 'trending-down'], review: ['Requires Doctor Review', 'err', 'stethoscope'],
  };
  const FIELDS = [
    ['comment', 'In one sentence', 'Shown in lists. For example: Walks without a stick now', 300],
    ['condition', 'Condition now', 'How is the patient today?', 2000], ['improvement', 'What got better', '', 2000], ['difficulties', 'What is still difficult', '', 2000],
    ['patient_feedback', 'What the patient says', '', 2000], ['response', 'Response to the treatment', 'During and after the session', 2000],
    ['observations', 'Other observations', '', 2000], ['recommendations', 'Recommendations', 'For the next sessions', 2000],
    ['concerns', 'Concerns for the doctor', 'The doctor gets a notification about this', 2000]];
  const LABEL = Object.fromEntries(FIELDS.map(([k, l]) => [k, l]));
  const KIND = { observation: ['Observation', 'stethoscope'], question: ['Question', 'circle-help'], feedback: ['Feedback', 'message-square-text'],
    instruction: ['Instruction', 'clipboard-list'], reassessment: ['New assessment asked for', 'refresh-cw'] };
  const EVENT = { assessment: ['clipboard-list', 'info'], plan: ['notebook-pen', 'info'], session: ['calendar-days', 'off'], recovery: ['activity', 'ok'], patient_feedback: ['star', 'warn'] };

  const pill = s => s && STATUS[s] ? `<span class="ds-pill ic ${STATUS[s][1]}">${I(STATUS[s][2], 13)}${STATUS[s][0]}</span>` : '<span class="ds-pill">No update yet</span>';
  const stars = n => `<span class="mo-stars" role="img" aria-label="${n} of 5 stars">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}">${I('star', 14)}</i>`).join('')}</span>`;
  const text = t => E(t).replace(/\n/g, '<br>');
  const session = s => [s.session_type || (s.session_number ? `Session ${s.session_number}` : 'Appointment'), s.date && day(s.date), s.time && Slots.clock(s.time)].filter(Boolean).join(', ');

  // ------------------------------------------------------------------ one update and one note, wherever they are listed
  function updateCard(u, name) {
    const words = FIELDS.filter(([k]) => u[k] && k !== 'comment');
    return `<article class="rc-card ${u.needs_doctor ? 'alarm' : ''}" id="u-${u.id}">
      <header><div><b>${name ? `<button type="button" class="pg-link" data-act="patient" data-id="${E(u.patient_id)}">${E(name)}</button>` : E(u.session_number ? `Session ${u.session_number}` : 'Session')}</b>
        <small>${name && u.session_number ? `Session ${u.session_number}, ` : ''}${E(day(u.session_date))}. Written by ${E(u.author_name)}, ${E(when(u.created_at))}</small></div>${pill(u.status)}</header>
      ${u.comment ? `<p class="rc-main">${text(u.comment)}</p>` : ''}
      ${u.pain !== null && u.pain !== undefined ? `<p class="rc-pain">Pain <b>${u.pain}</b> of 10</p>` : ''}
      <dl>${words.map(([k, l]) => `<div class="${k === 'concerns' ? 'concern' : ''}"><dt>${l}</dt><dd>${text(u[k])}</dd></div>`).join('')}</dl>
      ${(u.corrections || []).length ? `<details class="rc-old"><summary>${I('history', 14)}Corrected ${u.corrections.length === 1 ? 'once' : `${u.corrections.length} times`}</summary>${[...u.corrections].reverse().map(c => `<div><small>${E(when(c.at))} by ${E(c.by_name)}. Reason: ${E(c.reason)}</small>
        ${Object.entries(c.before).map(([k, v]) => `<p><b>${k === 'status' ? 'Status' : k === 'pain' ? 'Pain' : LABEL[k]} before:</b> ${v === '' || v === null ? 'empty' : k === 'status' ? STATUS[v][0] : text(v)}</p>`).join('')}</div>`).join('')}</details>` : ''}
      <footer>${u.reviewed ? `<span class="rc-seen">${I('circle-check', 15)}Reviewed by ${E(u.reviewed.by_name)}, ${E(when(u.reviewed.at))}</span>` : u.can_review ? `<button type="button" class="pg-chip" data-act="review" data-id="${u.id}">${I('check', 15)}Mark as reviewed</button>` : ''}
        ${u.can_correct ? `<button type="button" class="pg-chip" data-act="correct" data-id="${u.id}">${I('pencil', 15)}Correct</button>` : ''}
        ${u.can_review ? `<button type="button" class="pg-chip" data-act="note" data-kind="question" data-pid="${E(u.patient_id)}" data-to="${E(u.author_id)}" data-name="${E(u.author_name)}" data-update="${u.id}">${I('circle-help', 15)}Ask ${E(u.author_name.split(' ')[0])}</button>` : ''}</footer></article>`;
  }

  function noteCard(n) {
    const [label, icon] = KIND[n.kind];
    return `<article class="rc-card" id="n-${n.id}"><header><span class="rc-ni">${I(icon, 17)}</span><div><b>${label}${n.patient_name ? ` about <button type="button" class="pg-link" data-act="patient" data-id="${E(n.patient_id)}">${E(n.patient_name)}</button>` : ''}</b>
        <small>${E(n.by_name)}${n.to_name ? ` to ${E(n.to_name)}` : ''}, ${E(when(n.created_at))}</small></div>${n.done ? '<span class="ds-pill ok">Done</span>' : ''}</header>
      <p class="rc-main">${text(n.text)}</p>
      ${(n.replies || []).map(r => `<div class="rc-reply"><small><b>${E(r.by_name)}</b>, ${E(when(r.at))}</small><p>${text(r.text)}</p></div>`).join('')}
      ${n.done ? `<p class="rc-seen">${I('circle-check', 15)}Done by ${E(n.done.by_name)}, ${E(when(n.done.at))}</p>` : ''}
      <footer>${n.can_reply ? `<button type="button" class="pg-chip" data-act="reply" data-id="${n.id}">${I('message-square-text', 15)}Reply</button>` : ''}
        ${n.can_finish ? `<button type="button" class="pg-chip" data-act="finish" data-id="${n.id}">${I('check', 15)}Mark as done</button>` : ''}</footer></article>`;
  }

  /** What the buttons on the cards do. `reload` runs after something was saved. */
  const actions = reload => ({
    patient: b => open(b.dataset.id),
    review: async b => { await api(`/updates/${b.dataset.id}/review`, 'POST'); window.showToast('Marked as reviewed.', 'success'); reload(); },
    correct: async b => { const u = b.closest('.pg').page.updates.find(x => x.id === b.dataset.id); if (await form({ update: u })) reload(); },
    note: async b => { if (await note({ patientId: b.dataset.pid, kind: b.dataset.kind, to: b.dataset.to, toName: b.dataset.name, updateId: b.dataset.update })) reload(); },
    reply: async b => { if (await reply(b.dataset.id)) reload(); },
    finish: async b => { await api(`/notes/${b.dataset.id}/done`, 'POST'); window.showToast('Marked as done.', 'success'); reload(); },
    write: async b => { if (await write(b.dataset.id)) reload(); },
  });

  const reply = id => window.Page.ask({ title: 'Reply', ok: 'Send', html: '<label class="pg-f"><span>Your answer</span><textarea name="text" rows="4" maxlength="3000"></textarea></label>',
    check: async v => { if (!v.text) return 'Please write your answer.'; await api(`/notes/${id}/replies`, 'POST', { text: v.text }); return ''; } });

  /** kind: one of KIND, or empty to choose. Whoever only treats can ask questions. */
  async function note({ patientId = '', kind = '', to = '', toName = '', updateId = '' }) {
    const doctor = can('monitoring.review');
    const people = to ? [] : await api('/colleagues' + (patientId ? `?patient_id=${encodeURIComponent(patientId)}` : ''));
    const kinds = Object.keys(KIND).filter(k => doctor ? patientId || ['question', 'feedback'].includes(k) : k === 'question');
    const needsPerson = !patientId;
    const v = await window.Page.ask({ title: kind ? { observation: 'Write an observation', question: `Ask ${toName || 'a question'}`, feedback: 'Send feedback', instruction: 'Give an instruction', reassessment: 'Ask for a new assessment' }[kind] : 'Write a note',
      ok: kind === 'observation' ? 'Save' : 'Send', wide: true,
      html: `${kind ? '' : `<label class="pg-f"><span>What is it?</span><select name="kind">${kinds.map(k => `<option value="${k}">${KIND[k][0] === 'New assessment asked for' ? 'Ask for a new assessment' : KIND[k][0]}</option>`).join('')}</select></label>`}
        <label class="pg-f"><span>${kind === 'question' ? 'Your question' : 'Your note'}</span><textarea name="text" rows="5" maxlength="3000" autofocus></textarea></label>
        ${to ? '' : `<label class="pg-f"><span>For</span><select name="to"><option value="">${needsPerson ? 'Choose a person' : doctor ? 'The staff member of this patient' : 'The doctor of this patient'}</option>${people.map(p => `<option value="${E(p.user_id)}">${E(p.name)}${p.designation ? `, ${E(p.designation)}` : ''}</option>`).join('')}</select>
        ${patientId ? '<small>Observations and instructions can be read by everyone who treats this patient.</small>' : ''}</label>`}`,
      check: async x => {
        if (!x.text || x.text.length < 2) return 'Please write something first.';
        if (needsPerson && !to && !x.to) return 'Please choose who should get this.';
        await api('/notes', 'POST', { kind: kind || x.kind, text: x.text, patient_id: patientId, to: to || x.to || '', update_id: updateId }); return '';
      } });
    if (v) window.showToast('Sent.', 'success');
    return !!v;
  }

  // ------------------------------------------------------------------ the form after a session
  async function write(appointmentId) {
    const d = await api('/sessions/' + encodeURIComponent(appointmentId));
    if (d.written) { window.showToast('This session already has an update.', 'info'); open(d.session.patient_id, { focus: d.written.id }); return false; }
    if (!d.started) { window.showToast('This session has not started yet.', 'info'); return false; }
    return form(d);
  }

  /** A new update (`session`), or the correction of one (`update`). */
  function form({ session: s, last, update: u }) {
    return new Promise(ok => {
      const now = { ...(u || {}) }; let saved = false;
      const first = Object.fromEntries(['status', 'pain', ...FIELDS.map(f => f[0])].map(k => [k, now[k] ?? '']));
      const read = p => { FIELDS.forEach(([k]) => { now[k] = p.$(`[name="${k}"]`).value.trim(); }); return now; };
      const dirty = p => { read(p); return Object.keys(first).some(k => String(now[k] ?? '') !== String(first[k])); };
      const p = window.Page.open({ title: u ? 'Correct the update' : 'Recovery update', sub: u ? `Session ${u.session_number || ''}, ${day(u.session_date)}` : s.patient_name, cls: 'rc-form',
        leave: async () => saved || !dirty(p) || !!(await window.Page.ask({ title: 'Leave without saving?', html: '<p>What you wrote is not saved yet.</p>', ok: 'Leave without saving', danger: true, cancel: 'Stay here' })),
        onClose: () => ok(saved),
        act: {
          status: b => { now.status = b.dataset.id; p.$$('[data-act=status]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); }); p.$('.pg-err').hidden = true; },
          pain: b => { const v = Number(b.dataset.id); now.pain = now.pain === v ? null : v; p.$$('[data-act=pain]').forEach(x => { const on = Number(x.dataset.id) === now.pain; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); },
          save: async () => {
            read(p);
            const err = p.$('.pg-err'), say = t => { err.textContent = t; err.hidden = false; err.scrollIntoView({ block: 'center' }); };
            if (!now.status) return say('Please choose how the patient is doing.');
            if (!FIELDS.some(([k]) => now[k])) return say('Please write at least one sentence about the patient.');
            const body = { status: now.status, pain: now.pain === '' || now.pain === undefined ? null : now.pain, ...Object.fromEntries(FIELDS.map(([k]) => [k, now[k] || ''])) };
            if (u) {
              const why = await window.Page.ask({ title: 'Why do you correct it?', html: '<p>The first text stays in the history with your reason.</p><label class="pg-f"><span>Reason</span><input type="text" name="reason" maxlength="300" autofocus></label>', ok: 'Save correction', check: v => v.reason.length < 3 ? 'Please write a short reason.' : '' });
              if (!why) return;
              try { await api('/updates/' + u.id, 'PUT', { ...body, version: u.version, reason: why.reason }); }
              catch (e) { return say(e.code === 'stale_version' ? 'Someone changed this update just now. Please close it and open it again.' : e.message); }
            } else {
              const b = p.$('[data-act=save]'); b.disabled = true;
              try { await api('/updates', 'POST', { ...body, patient_id: s.patient_id, appointment_id: s.appointment_id }); }
              catch (e) { b.disabled = false; return say(e.message); }
            }
            saved = true; window.showToast(u ? 'The correction is saved.' : 'The recovery update is saved.', 'success');
            p.close(); if (window.loadDashboard) loadDashboard(); if (window.Notices) window.Notices.look();
          },
        } });
      p.body.innerHTML = `${s ? `<div class="pg-card2 rc-facts"><div><small>Patient</small><b>${E(s.patient_name)}${s.age === null ? '' : `, ${s.age} years`}</b></div><div><small>Session</small><b>${s.session_number ? `${s.session_number}${s.total_sessions ? ` of ${s.total_sessions}` : ''}` : E(s.session_type)}</b></div>
          <div><small>Date and time</small><b>${E(day(s.date))}, ${E(Slots.clock(s.time))}</b></div><div><small>Staff member</small><b>${E(s.staff_name || 'You')}</b></div></div>
          ${last ? `<p class="pg-note">${I('history', 16)}<span>Last time (${E(day(last.session_date))}): <b>${last.status_label}</b>${last.pain === null || last.pain === undefined ? '' : `, pain ${last.pain} of 10`}. ${E(last.comment || last.condition || '')}</span></p>` : ''}` : ''}
        <h3 class="pg-h">How is the patient doing?</h3>
        <div class="rc-status" role="radiogroup" aria-label="Recovery status">${Object.entries(STATUS).map(([k, [l, tone, ic]]) => `<button type="button" role="radio" data-act="status" data-id="${k}" class="${tone} ${now.status === k ? 'on' : ''}" aria-checked="${now.status === k}">${I(ic, 18)}<span>${l}</span></button>`).join('')}</div>
        <h3 class="pg-h">Pain now <i>optional</i></h3>
        <div class="rc-painrow" role="group" aria-label="Pain from 0 to 10">${Array.from({ length: 11 }, (_, i) => `<button type="button" data-act="pain" data-id="${i}" class="${now.pain === i ? 'on' : ''}" aria-pressed="${now.pain === i}">${i}</button>`).join('')}</div><p class="pg-tip rc-scale"><span>0 no pain</span><span>10 worst pain</span></p>
        <h3 class="pg-h">What did you see?</h3><p class="pg-tip">Write what is useful. One sentence is enough.</p>
        ${FIELDS.map(([k, l, hint, max]) => `<label class="pg-f ${k === 'concerns' ? 'rc-concern' : ''}"><span>${l}</span>${k === 'comment' ? `<input type="text" name="${k}" maxlength="${max}" placeholder="${hint}" value="${E(now[k] || '')}">` : `<textarea name="${k}" rows="2" maxlength="${max}" placeholder="${hint}">${E(now[k] || '')}</textarea>`}</label>`).join('')}
        <p class="pg-err" role="alert" hidden></p>`;
      p.foot(`<span></span><button type="button" class="ds-btn ds-btn-primary" data-act="save">${u ? 'Save correction' : 'Save update'}</button>`);
    });
  }

  // ------------------------------------------------------------------ the page of one patient
  async function open(pid, { tab = '', focus = '' } = {}) {
    if (!can('recovery.view')) { window.showToast('You don\'t have access to recovery updates. The clinic owner can switch it on for you.', 'warning'); return; }
    let d = null, on = tab || 'updates', type = '';
    const load = async () => {
      if (!d) p.wait();
      try { d = await api('/patients/' + encodeURIComponent(pid)); } catch (e) { if (p.open) p.fail(e, 'load'); return; }
      if (!p.open) return;
      p.updates = d.updates;
      if (focus && d.notes.some(n => n.id === focus)) on = 'notes';
      p.title(d.patient.full_name, [d.patient.age === null ? '' : `${d.patient.age} years`, d.patient.gender].filter(Boolean).join(', ')); draw();
      if (focus) { const el = p.$(`#u-${focus}, #n-${focus}`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('lit'); } focus = ''; }
    };
    const p = window.Page.open({ title: 'Recovery', sub: 'Progress of the patient', cls: 'rc-page', act: {
      ...actions(() => load()), patient: () => {}, load, tab: b => { on = b.dataset.id; draw(); p.scroll.scrollTop = 0; },
      only: b => { type = b.dataset.id; draw(); },
      new: async () => { if (await note({ patientId: pid })) { on = 'notes'; load(); } },
      ask: () => askFeedback(pid),
      plan: () => { window.Page.closeAll(); const v = document.getElementById('view-overlay'); if (v) v.classList.remove('open'); window.TreatmentAI.openFor(pid, d.plan.plan_id); },
    } });
    p.el.page = p;
    await load();

    function draw() {
      const pl = d.plan, share = pl && pl.total_sessions ? Math.min(100, Math.round(100 * pl.completed / pl.total_sessions)) : 0, last = d.updates[0];
      p.tabs([['updates', 'Updates', 0], ['timeline', 'Timeline', 0], ['notes', 'Notes and questions', 0]], on);
      const types = [...new Set(d.timeline.map(e => e.kind))];
      p.body.innerHTML = `<div class="pg-card2 rc-head">
          <div class="rc-now"><small>Recovery status</small>${pill(last && last.status)}${last ? `<small>${E(when(last.created_at))} by ${E(last.author_name)}</small>` : ''}</div>
          ${pl ? `<div class="rc-prog"><small>Sessions</small><b>${pl.completed} of ${pl.total_sessions || '?'} completed</b><span class="mo-bar"><i style="width:${share}%"></i></span><small>${pl.missed ? `${pl.missed} missed. ` : ''}Doctor: ${E(pl.doctor_name || 'not chosen')}. Staff: ${E(pl.staff_name || 'not chosen')}</small></div>` : '<div class="rc-prog"><small>No approved treatment plan yet</small></div>'}
          <div><small>Next appointment</small><b>${d.next ? `${E(day(d.next.date))}, ${E(Slots.clock(d.next.time))}` : 'None'}</b></div></div>
        ${d.due.map(s => `<div class="pg-note warn">${I('pencil', 17)}<span><b>${E(session(s))}</b> has no recovery update yet.</span><button type="button" class="ds-btn ds-btn-primary" data-act="write" data-id="${E(s.appointment_id)}">Write update</button></div>`).join('')}
        <div class="rc-acts">${can('monitoring.review') || can('recovery.submit') ? `<button type="button" class="ds-btn ds-btn-soft" data-act="new">${I(can('monitoring.review') ? 'pencil' : 'circle-help', 16)}<span>${can('monitoring.review') ? 'Write a note' : 'Ask the doctor'}</span></button>` : ''}
          ${pl ? `<button type="button" class="ds-btn ds-btn-soft" data-act="plan" data-can="plans.view">${I('notebook-pen', 16)}<span>Treatment plan</span></button>` : ''}
          <button type="button" class="ds-btn ds-btn-soft" data-act="ask" data-can="feedback.ask">${I('star', 16)}<span>Ask for feedback</span></button></div>
        ${on === 'updates' ? painChart(d.updates) + (d.updates.map(u => updateCard(u)).join('') || window.DS.empty({ icon: 'activity', title: 'No recovery updates yet', text: 'After each session, the staff member writes how the patient is doing. Every update stays here.' }))
          : on === 'notes' ? d.notes.map(noteCard).join('') || window.DS.empty({ icon: 'message-square-text', title: 'No notes yet', text: 'Observations, questions and instructions about this patient are kept here.' })
          : `${types.length > 1 ? `<div class="rc-types">${['', ...types].map(k => `<button type="button" class="pg-chip ${k === type ? 'on' : ''}" data-act="only" data-id="${k}" aria-pressed="${k === type}">${{ '': 'Everything', assessment: 'Assessments', plan: 'Plan', session: 'Sessions', recovery: 'Updates', patient_feedback: 'Feedback' }[k] || KIND[k][0]}</button>`).join('')}</div>` : ''}
            <ol class="rc-line">${d.timeline.filter(e => !type || e.kind === type).map(e => { const [ic, tone] = EVENT[e.kind] || [KIND[e.kind][1], 'info'];
              return `<li><span class="rc-dot ${e.kind === 'recovery' ? STATUS[e.status][1] : e.status === 'Missed' ? 'warn' : tone}">${I(ic, 15)}</span><div><b>${E(e.title)}</b>${e.kind === 'recovery' ? pill(e.status) : ''}${e.rating ? stars(e.rating) : ''}
                ${e.text ? `<p>${text(e.text)}</p>` : ''}<small>${E(when(e.at))}${e.by ? ` by ${E(e.by)}` : ''}</small></div></li>`; }).join('')}</ol>${d.timeline.length ? '' : '<p class="pg-none">Nothing has happened yet.</p>'}`}`;
    }
  }

  /** Pain over the sessions, oldest left. Only what the staff wrote down, and only when there are two numbers to compare. */
  function painChart(updates) {
    const v = updates.filter(u => u.pain !== null && u.pain !== undefined).slice(0, 12).reverse();
    if (v.length < 2) return '';
    return `<figure class="pg-card2 mo-cols" style="--n:${v.length}"><figcaption><b>Pain, 0 to 10</b><small>As written after each session</small></figcaption>
      <div>${v.map(u => `<span title="${E(day(u.session_date))}: pain ${u.pain} of 10"><em>${u.pain}</em><i style="height:${Math.max(3, u.pain * 10)}%"></i><small>${u.session_number ? `S${u.session_number}` : E(day(u.session_date).split(' ').slice(0, 2).join(' '))}</small></span>`).join('')}</div></figure>`;
  }

  // ------------------------------------------------------------------ asking a patient for feedback
  async function askFeedback(pid) {
    const r = await API._fetch('/feedback/ask', 'POST', { patient_id: pid }), url = location.origin + r.path, words = `${r.text} ${url}`;
    const phone = String(r.phone || '').replace(/\D/g, ''), wa = phone.length === 10 ? '91' + phone : phone;
    await window.Page.ask({ title: `Feedback from ${r.patient_name}`, wide: true, ok: '', cancel: 'Close',
      html: `${r.again ? `<p class="pg-note">${I('info', 16)}<span>${E(r.patient_name)} was asked on ${E(day(r.asked_on))}${r.asked_by ? ` by ${E(r.asked_by)}` : ''} and has not answered yet. This is the same link.</span></p>` : ''}
        <p>Send this message to the patient. The link works once, for 60 days, and needs no sign-in.</p><div class="rc-msg">${E(words)}</div>
        <div class="rc-acts">${wa.length >= 11 ? `<button type="button" class="ds-btn ds-btn-primary" data-act="wa">${I('message-square-text', 16)}<span>WhatsApp</span></button>` : ''}
          <button type="button" class="ds-btn ${wa.length >= 11 ? 'ds-btn-soft' : 'ds-btn-primary'}" data-act="share">${I('share-2', 16)}<span>Share</span></button>
          <button type="button" class="ds-btn ds-btn-soft" data-act="copy">${I('link', 16)}<span>Copy</span></button></div>`,
      act: {
        wa: () => { const to = `https://wa.me/${wa}?text=${encodeURIComponent(words)}`; if (window.AndroidBridge) location.href = to; else window.open(to, '_blank', 'noopener'); },
        share: () => window.Page.share(words),
        copy: async () => { await navigator.clipboard.writeText(words); window.showToast('Copied. You can paste it into any message.', 'success'); },
      } });
  }

  window.Recovery = { open, write, note, askFeedback, actions, updateCard, noteCard, pill, stars, session, STATUS };
})();
