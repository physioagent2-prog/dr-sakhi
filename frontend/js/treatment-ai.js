/* =====================================================================
   Treatment Plan page, top to bottom: patient, additional instructions, Treatment Assistant, the plan, approval,
   staff member, appointments, PDFs. Talks to /api/treatment/* (backend/app/routes/treatment.py).
   Everything generated is a draft: the doctor edits and approves it. An approved plan stays in the Plan History.
   ===================================================================== */
(function () {
  'use strict';

  const S = {
    overview: null, pid: null, ctx: null, session: null,       // session = the assessment the plan is made from
    planId: null, plan: null, chat: [], appts: [], tab: 'strategy', openEx: new Set(),
    dirty: false, saving: false, timer: null, making: null, chatBusy: false, sending: false, load: 0, staffOpen: false,
  };

  // ------------------------------------------------------------------ helpers
  const $ = (s, r) => (r || document).querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const can = k => !window.Access || window.Access.can(k);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => showToast(esc(m), t || 'success');
  const lines = v => Array.isArray(v) ? v.join('\n') : (v || '');
  const api = (path, method, body) => API._fetch('/treatment' + path, method || 'GET', body === undefined ? null : body);
  const pbase = () => `/patients/${S.pid}/plans/${S.planId}`;
  const root = () => $('#txp-root');
  const ic = (n, sz) => DS.icon(n, sz || 18);
  const errMsg = e => (e && e.message) || 'Something went wrong. Please try again.';
  const rupees = paise => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
  /** The plan on the page. A new one waits in the chat until the doctor says yes to its weeks and sessions. */
  const content = () => S.plan && !S.plan.proposed && S.plan.content;
  const proposed = () => S.plan && S.plan.proposed && S.plan.content;
  const care = () => S.plan && S.plan.care;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const day = iso => iso ? Slots.longDay(Slots.iso(new Date(iso))) : '';
  const dayTime = iso => { const d = new Date(iso); return `${Slots.longDay(Slots.iso(d))}, ${Slots.clock(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)}`; };
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setPath(obj, path, val) {
    const ks = path.split('.'); let o = obj;
    for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = val;
  }
  function parseVal(el) {
    const t = el.dataset.type, v = el.value;
    if (t === 'int') return parseInt(v, 10) || 0;
    if (t === 'lines') return String(v).split('\n').map(x => x.trim()).filter(Boolean);
    if (t === 'csv') return String(v).split(',').map(x => x.trim()).filter(Boolean);
    return v;
  }
  function setBusy(on, text) {
    const o = $('#txp-busy');
    if (!o) return;
    o.style.display = on ? 'flex' : 'none';
    if (text) $('#txp-busy-text').textContent = text;
  }

  // ------------------------------------------------------------------ page
  function shell() {
    const sec = document.getElementById('treatment-plan');
    if (!sec || root()) return;
    sec.innerHTML = `
      <div id="txp-root" class="txp">
        <div class="txp-top"><div class="txp-top-l"><span class="txp-top-ic">${ic('clipboard-check', 22)}</span>
          <div><h2 class="txp-h1">Treatment Plan</h2><div class="txp-sub">Choose a patient, add your instructions, approve, then book.</div></div></div></div>
        <main class="txp-main" id="txp-main">
          <div id="txp-pick" data-tour="plan-pick"></div>
          <div id="txp-ctx"></div>
          <div id="txp-instr"></div>
          <div id="txp-chat"></div>
          <div id="txp-plan"></div>
          <div id="txp-care"></div>
        </main>
        <div id="txp-busy" class="txp-busy" style="display:none"><div class="txp-spin"></div><div id="txp-busy-text"></div></div>
        <div id="txp-modal" class="txp-modal" style="display:none"></div>
      </div>`;
    root().addEventListener('input', onInput);
    root().addEventListener('change', onInput);
    root().addEventListener('toggle', e => {
      const id = e.target.dataset && e.target.dataset.ex;
      if (id) S.openEx[e.target.open ? 'add' : 'delete'](id);
    }, true);
  }

  async function loadOverview() {
    if (!S.overview && !S.pid) $('#txp-pick').innerHTML = `<div class="txp-card">${DS.skeleton(4)}</div>`;
    try { S.overview = await api('/overview'); }
    catch (e) {
      if (!S.pid) $('#txp-pick').innerHTML = `<div class="txp-card txp-err">${esc(errMsg(e))} <button class="txp-link" onclick="TreatmentAI.refresh()">Try again</button></div>`;
      return;
    }
    if (!S.pid) renderPick();
  }

  // ------------------------------------------------------------------ 1. patient
  // Name: every word typed must appear (any order, any case). Phone: digits only, so "+91 98765" finds "9876543210".
  function matches(p, q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const name = (p.full_name || '').toLowerCase(), digits = q.replace(/\D/g, ''), phone = (p.phone || '').replace(/\D/g, '');
    if (digits.length >= 3 && phone && (phone.includes(digits) || digits.includes(phone.slice(-10)))) return true;
    return words.every(w => name.includes(w));
  }
  const pill = s => s === 'approved' ? '<span class="ds-pill ok">Approved</span>' : s === 'draft' ? '<span class="ds-pill warn">Draft</span>' : '';
  const who = p => [p.age == null ? '' : `${p.age} years`, p.gender].filter(Boolean).join(' · ');

  function renderPick() {
    const box = $('#txp-pick');
    if (S.pid) { box.innerHTML = ''; return; }
    if (!S.overview) return;
    if (!$('#txp-search')) {
      box.innerHTML = `
        <div class="txp-card">
          <label class="txp-lead" for="txp-search">Select patient</label>
          <div class="txp-search-wrap">${ic('search', 18)}
            <input id="txp-search" class="txp-input" type="search" autocomplete="off" enterkeyhint="search" placeholder="Search by name or phone"
              role="combobox" aria-expanded="true" aria-controls="txp-results" oninput="TreatmentAI.search()" onkeydown="TreatmentAI.searchKey(event)"></div>
          ${S.overview.ai_enabled ? '' : '<div class="txp-warn">New plans can\'t be generated on this server. Saved plans still open.</div>'}
          <div id="txp-results" class="txp-results" role="listbox" aria-label="Patients"></div>
        </div>`;
    }
    renderResults();
  }

  function renderResults() {
    const list = $('#txp-results'); if (!list) return;
    const q = $('#txp-search').value.trim(), all = S.overview.patients;
    const rows = (q ? all.filter(p => matches(p, q)) : all).slice(0, 30);
    list.innerHTML = (q || !rows.some(p => p.status) ? '' : '<div class="txp-muted txp-small">Latest plans first</div>') + rows.map(p => `
      <button type="button" class="txp-pt" role="option" data-pid="${p.patient_id}" onclick="TreatmentAI.openPatient('${p.patient_id}')">
        <span class="txp-pt-av">${esc((p.full_name || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase())}</span>
        <span class="txp-pt-txt"><b>${esc(p.full_name)}</b><small>${esc([who(p), p.phone].filter(Boolean).join(' · ') || 'No details yet')}</small></span>
        ${pill(p.status)}</button>`).join('')
      || `<div class="txp-muted">${q ? 'No patient found. Try part of the name or the phone number.' : 'No patients yet. Register a patient first.'}</div>`;
  }
  function searchKey(e) {
    const first = $('#txp-results .txp-pt');
    if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
    if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
  }

  /** Shows the patient with everything recorded, and their latest plan if there is one. Makes nothing new.
      planId: one plan; session: the assessment a plan is wanted for. */
  async function openPatient(pid, { planId, session } = {}) {
    if (S.making) { toast('A plan is being generated. One moment.', 'warning'); return; }
    if (!(await flush())) return;
    if (typeof mediaRecorder !== 'undefined' && mediaRecorder && mediaRecorder.state === 'recording') { toast('Stop the recording first.', 'warning'); return; }
    const load = ++S.load;
    Object.assign(S, { pid, ctx: null, session: null, planId: null, plan: null, chat: [], appts: [], tab: 'strategy', staffOpen: false });
    S.openEx.clear();
    ['pick', 'instr', 'chat', 'plan', 'care'].forEach(x => { $('#txp-' + x).innerHTML = ''; });
    $('#txp-ctx').innerHTML = `<div class="txp-card">${DS.skeleton(5)}</div>`;
    try {
      let ctx = await api(`/patients/${pid}/context${session ? `?assessment_session=${session}` : ''}`);
      const plan = planId ? ctx.plans.find(p => p.id === planId) : ctx.plans.find(p => !session || p.assessment_session === session);
      const ready = (ctx.context.assessment_sessions || []).filter(a => a.status === 'completed').map(a => a.session_number);
      const want = plan ? plan.assessment_session : session || (ready.length ? Math.max(...ready) : null);
      const [right, data] = await Promise.all([
        want && want !== (ctx.context.assessment || {}).session_number ? api(`/patients/${pid}/context?assessment_session=${want}`) : ctx,
        plan ? api(`/patients/${pid}/plans/${plan.id}`) : null,
        Slots.load().catch(() => null)]);
      if (load !== S.load) return;
      ctx = right;
      Object.assign(S, { ctx, session: want });
      if (data) Object.assign(S, { planId: plan.id, plan: data.plan, chat: data.chat, appts: data.appointments });
    } catch (e) {
      if (load !== S.load) return;
      $('#txp-ctx').innerHTML = `<div class="txp-card txp-err">${esc(errMsg(e))}
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.openPatient('${pid}')">Try again</button>
        <button class="btn btn-outline" onclick="TreatmentAI.change()">Choose another patient</button></div></div>`;
      return;
    }
    renderAll();
  }

  async function change() {
    if (S.making) { toast('A plan is being generated. One moment.', 'warning'); return; }
    if (!(await flush())) return;
    S.load++;
    Object.assign(S, { pid: null, ctx: null, planId: null, plan: null, chat: [], appts: [] });
    ['ctx', 'instr', 'chat', 'plan', 'care'].forEach(x => { $('#txp-' + x).innerHTML = ''; });
    renderPick();
    window.scrollTo(0, 0);
    loadOverview();
  }

  function goHere() {
    const btn = Array.from(document.querySelectorAll('.nav-btn')).find(b => (b.getAttribute('onclick') || '').includes("'treatment-plan'"));
    if (typeof closeViewPanel === 'function') { try { closeViewPanel(); } catch (_) { /* not open */ } }
    window.show('treatment-plan', btn);
    shell();
    window.scrollTo(0, 0);
  }
  const openFromAssessment = (pid, session) => { goHere(); return openPatient(pid, { session }); };
  const openFor = (pid, planId) => { goHere(); return openPatient(pid, { planId }); };

  function renderAll() {
    renderPick();
    renderContext();
    renderInstructions();
    renderChat();
    renderPlan();
    renderCare();
  }

  // ------------------------------------------------------------------ patient's record
  function renderContext() {
    const plans = S.ctx.plans || [], newest = Math.max(0, ...(S.ctx.context.assessment_sessions || []).filter(a => a.status === 'completed').map(a => a.session_number));
    const newer = S.plan && newest > S.plan.assessment_session;
    $('#txp-ctx').innerHTML = contextHtml(S.ctx, Boolean(content()))
      + (plans.length > 1 || newer || (care() && S.plan.status === 'approved') ? `
        <div class="txp-planbar">
          ${plans.length > 1 ? `<select class="txp-input" aria-label="Plan" onchange="TreatmentAI.openPatient('${S.pid}', { planId: this.value })">${plans.map(p =>
            `<option value="${esc(p.id)}" ${p.id === S.planId ? 'selected' : ''}>Plan of ${day(p.created_at)} · ${p.approved_at ? 'Approved' : 'Draft'}</option>`).join('')}</select>` : ''}
          ${newer ? '<span class="txp-small">There is a newer assessment.</span>' : ''}
          <button type="button" class="txp-link" data-can="plans.generate" onclick="TreatmentAI.newPlan(${newer ? newest : S.plan ? S.plan.assessment_session : newest})">${ic('plus', 15)} Start a new plan</button>
        </div>` : '');
  }

  function contextHtml(c, withPlanInfo) {
    const p = c.context.patient, a = c.context.assessment || {}, cl = c.clinic, f = c.flags, g = c.context.goals || {};
    const v = x => (x === null || x === undefined || x === '' || (Array.isArray(x) && !x.length)) ? '<span class="txp-missing">Not recorded</span>' : esc(Array.isArray(x) ? x.join(', ') : x);
    const row = (k, x) => `<div class="txp-kv"><span>${k}</span><div>${v(x)}</div></div>`;
    const historyRow = pt => {
      const secs = pt.medical_history_sections || [];
      if (!secs.length) return row('Medical history', pt.medical_history);
      return `<div class="txp-kv"><span>Medical history</span><div class="txp-history">${secs.map(s =>
        `${s.label ? `<div class="txp-history-label">${esc(s.label)}</div>` : ''}${s.items.length > 1
          ? `<ul>${s.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : `<div>${esc(s.items[0])}</div>`}`).join('')}</div></div>`;
    };
    const flagBox = (f.red_flags.length || f.missing.length || f.conflicts.length || f.unverified.length) ? `
      <div class="txp-flags">
        ${f.red_flags.length ? `<div class="txp-flag red"><b>Red flags: review before exercise</b><ul>${f.red_flags.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${f.conflicts.length ? `<div class="txp-flag amber"><b>Conflicting information</b><ul>${f.conflicts.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${f.missing.length ? `<details class="txp-flag grey"><summary>Not recorded: ${f.missing.length}</summary><ul>${f.missing.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
        ${f.unverified.length ? `<div class="txp-flag grey"><b>Unverified</b><ul>${f.unverified.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      </div>` : '';
    return `
      <div class="txp-card txp-ctx">
        <div class="txp-ctx-head"><div><h3>${esc(p.full_name)}</h3>
          <div class="txp-muted">${p.age != null ? p.age + ' years' : 'Age not recorded'} · ${esc(p.gender || 'Gender not recorded')}${p.occupation ? ' · ' + esc(p.occupation) : ''}${a.session_number ? ' · ' + assessmentLabel(a.session_number) : ''}</div></div>
          <div class="txp-ctx-r">${a.pain_score != null ? `<div class="txp-pain">Pain <b>${a.pain_score}</b>/10</div>` : ''}
          <button type="button" class="btn btn-outline" onclick="TreatmentAI.change()">Change patient</button></div></div>
        ${flagBox}
        <details ${withPlanInfo ? '' : 'open'}><summary>Registration and medical history</summary>
          ${row('Date of birth', p.date_of_birth)}${row('Phone', p.phone)}${historyRow(p)}${row('Medications', p.medications)}${row('Registered', (p.registered_at || '').slice(0, 10))}</details>
        ${AssessmentFields.SECTIONS.map((sec, i) => {
          const rows = sec.fields.filter(x => !x.patient && (!(x.beside || x.type === 'flag') || AssessmentFields.text(x, AssessmentFields.value(a, x.key))));
          return `<details ${!withPlanInfo && i < 3 ? 'open' : ''}><summary>${esc(sec.id === 'history' ? 'Blood pressure' : sec.title)}</summary>${rows.map(x => row(x.label, AssessmentFields.text(x, AssessmentFields.value(a, x.key)))).join('')}</details>`;
        }).join('').replace(/<details [^>]*><summary>[^<]*<\/summary><\/details>/g, '')}
        ${a.transcript ? `<details><summary>Voice notes</summary>${row('Notes', a.transcript.slice(0, 1200))}</details>` : ''}
        <details><summary>Goals and expected outcomes</summary>${row('Short-term', g.short_term_goals)}${row('Long-term', g.long_term_goals)}</details>
        ${(c.context.other_assessments || []).length ? `<details><summary>Other assessments</summary>${c.context.other_assessments.map(o => row(assessmentLabel(o.session_number), (o.chief_complaint || '').slice(0, 60))).join('')}</details>` : ''}
        <details><summary>Clinic services, equipment and team</summary>
          ${row('Equipment', cl.equipment.map(e => e.name + (e.quantity > 1 ? ' ×' + e.quantity : '')))}
          ${row('Services', cl.services)}${row('Facilities', cl.facilities)}
          ${row('Session length', cl.session_minutes + ' min' + (cl.session_minutes_from_profile ? '' : ' (default)'))}
          ${row('Physiotherapists', cl.staff_counts.physiotherapists)}${row('Rehab assistants', cl.staff_counts.rehab_assistants)}${row('Treatment rooms', cl.treatment_rooms)}</details>
      </div>`;
  }

  // ------------------------------------------------------------------ 2. additional treatment instructions
  function micHtml(id, label) {
    return `<button type="button" class="txp-mic" id="${id}" aria-label="${label}" onclick="TreatmentAI.mic('${id}')">${ic('mic', 18)}<span></span></button>`;
  }
  const boxes = { 'txp-instr-mic': '#txp-instr-text', 'txp-chat-mic': '#txp-q' };
  const targets = {};
  /** Tap to speak, tap to stop; the words are added to the box, where they can be changed before they are sent. */
  function mic(id) {
    const at = S.pid;
    const target = targets[id] = targets[id] || { show(state, text) {
      const b = $('#' + id); if (!b) return;
      b.className = 'txp-mic ' + state;
      b.disabled = state === 'busy';
      b.querySelector('span').textContent = state === 'recording' ? `${text} Stop` : state === 'busy' ? 'Writing…' : '';
    }, text(words) {
      const box = $(boxes[id]);
      if (!box || S.pid !== this.patientId) return;
      if (!words) { toast('Nothing was heard. Please try again.', 'warning'); return; }
      box.value = [box.value.trim(), words].filter(Boolean).join(box.id === 'txp-q' ? ' ' : '\n');
      if (box.id === 'txp-q') grow(box);
      box.focus();
    } };
    if (!(mediaRecorder && mediaRecorder.state === 'recording')) Object.assign(target, { patientId: at, session: S.session || 1 });
    toggleRecordingFor(target);
  }

  function renderInstructions() {
    if (!S.session) {
      const draft = (S.ctx.context.assessment_sessions || []).length;
      $('#txp-instr').innerHTML = `<div class="txp-card">${DS.empty({ icon: 'clipboard-list', title: draft ? 'The assessment is not finished' : 'No assessment yet', text: 'Complete the assessment first. The plan is made from it.' })}
        <div class="txp-actions center"><button class="btn btn-primary" data-can="assessments.create" onclick="addAssessmentFor('${S.pid}')">${draft ? 'Continue the assessment' : 'Start assessment'}</button></div></div>`;
      return;
    }
    $('#txp-instr').innerHTML = `
      <div class="txp-card" data-tour="plan-instr">
        <label class="txp-lead" for="txp-instr-text">Additional Treatment Instructions <small>(optional)</small></label>
        <textarea id="txp-instr-text" class="txp-input" rows="3" maxlength="4000" placeholder="For example: recent knee surgery, avoid squats, prefers home exercises">${esc((S.plan && S.plan.doctor_instructions) || '')}</textarea>
        <div class="txp-row-between">${micHtml('txp-instr-mic', 'Speak your instructions')}
          <button class="btn btn-primary" id="txp-submit" onclick="TreatmentAI.submit()">Submit</button></div>
      </div>`;
  }

  /** The plan's record, made when the doctor sends something for the first time; choosing a patient makes nothing. */
  async function ensurePlan() {
    if (S.plan) return;
    const plan = await api(`/patients/${S.pid}/plans`, 'POST', { assessment_session: S.session });
    Object.assign(S, { plan, planId: plan.id });
  }

  /** Instructions that are typed but not submitted still count. */
  async function keepInstructions() {
    const box = $('#txp-instr-text'), text = box ? box.value.trim() : '';
    if (!box || text === ((S.plan && S.plan.doctor_instructions) || '')) return;
    await ensurePlan();
    S.plan = (await api(pbase() + '/instructions', 'PUT', { instructions: text, ask: false })).plan;
  }

  async function submit() {
    if (S.sending || S.making || S.chatBusy) return;
    const btn = $('#txp-submit'), pid = S.pid;
    if (!(await flush())) return;
    S.sending = true; btn.disabled = true; btn.textContent = 'Reading…';
    renderChat();
    try {
      await ensurePlan();
      const r = await api(pbase() + '/instructions', 'PUT', { instructions: $('#txp-instr-text').value });
      if (S.pid !== pid) return;
      S.plan = r.plan; S.chat = S.chat.concat(r.messages);
    } catch (e) { toast(errMsg(e), 'error'); }
    finally {
      S.sending = false;
      const b = $('#txp-submit'); if (b) { b.disabled = false; b.textContent = 'Submit'; }
      if (S.pid === pid) { renderChat(); showAnswer(); }
    }
  }

  // ------------------------------------------------------------------ 3. Treatment Assistant
  const EXAMPLES = ['Can you simplify this treatment strategy?', 'Suggest an alternative exercise.', 'Explain why this exercise is recommended.',
    'Modify the home programme.', 'Review the safety precautions.', 'Suggest a suitable progression.'];

  /** Ready in the box when the talk about a new plan has not begun: the doctor only taps Send. */
  const opener = () => S.session && !content() && !proposed() && !S.chat.length && !S.sending
    ? `Start creating a treatment plan for ${S.ctx.context.patient.full_name}.` : '';
  /** The answer, Proceed and the box to write in are on the screen, above the phone's menu. */
  const showAnswer = () => { const row = $('.txp-chat-in'); if (row) row.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'nearest' }); };
  const grow = box => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight + 2, 130) + 'px'; };

  /** The bar on the right of the chat. Phones hide their own one, so nobody saw that there is more above. It can be dragged with a
   *  finger or the mouse, tapped, and the messages themselves still scroll as before. `top` = where to start, null = the newest message. */
  function scroller(top) {
    const box = $('#txp-msgs'), rail = $('#txp-rail'), thumb = rail.firstElementChild, latest = $('#txp-latest');
    const room = () => box.scrollHeight - box.clientHeight, path = () => rail.clientHeight - thumb.offsetHeight;
    let end = top === null, grab = null;
    const draw = () => {
      const more = room();
      rail.hidden = more < 4;
      latest.hidden = more - box.scrollTop < 90;
      if (rail.hidden) return;
      thumb.style.height = Math.max(44, rail.clientHeight * box.clientHeight / box.scrollHeight) + 'px';
      thumb.style.transform = `translateY(${path() * Math.min(1, box.scrollTop / more)}px)`;
    };
    const drag = e => { box.scrollTop = (e.clientY - rail.getBoundingClientRect().top - grab) / Math.max(1, path()) * room(); };
    box.addEventListener('scroll', () => { end = room() - box.scrollTop < 4; draw(); }, { passive: true });
    rail.addEventListener('pointerdown', e => {
      e.preventDefault(); rail.setPointerCapture(e.pointerId); rail.classList.add('on');
      const t = thumb.getBoundingClientRect(), on = e.clientY >= t.top && e.clientY <= t.bottom;
      grab = on ? e.clientY - t.top : t.height / 2; if (!on) drag(e);
    });
    rail.addEventListener('pointermove', e => { if (grab !== null) drag(e); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => rail.addEventListener(n, () => { grab = null; rail.classList.remove('on'); }));
    latest.addEventListener('click', () => box.scrollTo({ top: box.scrollHeight, behavior: calm() ? 'auto' : 'smooth' }));
    const settle = () => { if (end) box.scrollTop = box.scrollHeight; draw(); };
    if (top !== null) box.scrollTop = top;
    settle();
    if (window.ResizeObserver) new ResizeObserver(settle).observe(box);      // turned phone, or the page was not on the screen yet
  }

  function renderChat() {
    const box = $('#txp-chat');
    if (!S.session) { box.innerHTML = ''; return; }
    const old = $('#txp-q') ? $('#txp-q').value : '', typed = !old || old === S.opener ? opener() : old, last = [...S.chat].reverse().find(m => m.role === 'assistant');
    const asking = last && ['ready', 'question'].includes(last.kind) && last === S.chat[S.chat.length - 1] && !S.making;
    const confirm = proposed() && !S.making && !(asking && last.kind === 'ready');
    // An answer or a question of ours goes to the newest message; anything else leaves the doctor where they are reading
    const was = $('#txp-msgs'), of = [S.planId, S.chat.length, !!(S.sending || S.chatBusy)].join(), top = was && was.dataset.of === of ? was.scrollTop : null;
    const known = ((S.plan || {}).last_generation || {}).red_flags_ok || [], flags = S.ctx.flags.red_flags.some(f => !known.includes(f)), off = S.overview && !S.overview.ai_enabled;
    box.innerHTML = `
      <div class="txp-card txp-chat" data-can="assistant.chat" data-tour="plan-chat">
        <h3 class="txp-hic"><span class="txp-bot">${ic('message-square-text', 17)}</span>Treatment Assistant</h3>
        <div class="txp-scroll"><div class="txp-msgs" id="txp-msgs" data-of="${of}" role="log" aria-live="polite" aria-label="Messages with the Treatment Assistant" tabindex="0">${S.chat.map(msgHtml).join('')
          || (S.sending ? '' : `<div class="txp-chat-empty">Tap Send to start. You can change the message first.</div>`)}${S.sending || S.chatBusy ? '<div class="txp-msg assistant"><div class="txp-bubble txp-dots"><i></i><i></i><i></i></div></div>' : ''}</div>
          <div class="txp-rail" id="txp-rail" aria-hidden="true" hidden><i></i></div>
          <button type="button" class="txp-latest" id="txp-latest" hidden>${ic('chevron-down', 16)}Latest</button></div>
        ${confirm && !S.sending && !S.chatBusy ? `<div class="txp-proceed">
          <button class="btn btn-outline txp-big" onclick="TreatmentAI.wantChange()">Change</button>
          <button class="btn btn-primary txp-big" id="txp-show" onclick="TreatmentAI.showPlan()">Proceed</button></div>` : ''}
        ${asking && !confirm && !S.sending && !S.chatBusy ? `<div class="txp-proceed">
          ${flags ? `<label class="txp-ack"><input type="checkbox" id="txp-ack"> I have reviewed the red flags</label>` : ''}
          <button class="btn btn-primary txp-big" onclick="TreatmentAI.generate()" ${off ? 'disabled' : ''}>${last.kind === 'ready' ? 'Proceed' : 'Proceed without this'}</button></div>` : ''}
        ${content() && !asking ? `<div class="txp-quick">${EXAMPLES.map((q, i) => `<button type="button" class="txp-chip" onclick="TreatmentAI.ask(${i})">${esc(q)}</button>`).join('')}</div>` : ''}
        <div class="txp-chat-in">${micHtml('txp-chat-mic', 'Speak')}
          <textarea id="txp-q" class="txp-input" rows="1" maxlength="2000" enterkeyhint="send" oninput="TreatmentAI.grow(this)" placeholder="Type a message" aria-label="Message to the Treatment Assistant"
            onkeydown="if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); TreatmentAI.send(); }"></textarea>
          <button class="btn btn-primary" onclick="TreatmentAI.send()" ${S.chatBusy || S.sending ? 'disabled' : ''}>Send</button></div>
      </div>`;
    S.opener = opener();
    $('#txp-q').value = typed;
    grow($('#txp-q'));
    scroller(top);
  }

  function changeText(ch) {
    const ex = ((content() || proposed() || {}).exercises || []).find(e => e.id === ch.exercise_id), name = ex ? ex.name : (ch.exercise || {}).name || 'exercise';
    if (ch.op === 'add_exercise') return `Add ${(ch.exercise || {}).name || 'an exercise'}`;
    if (ch.op === 'remove_exercise') return `Take out ${name}`;
    if (ch.op === 'set_text') return `${{ summary: 'Strategy', primary_goals: 'Main goals', key_priorities: 'Key priorities', short_term_goals: 'Short-term goals', long_term_goals: 'Long-term goals',
      home_instructions: 'Home programme', home_frequency: 'Home programme, how often', home_duration: 'Home programme, how long', home_precautions: 'Home precautions', precautions: 'Precautions',
      warning_signs: 'Warning signs', doctor_notes: 'Notes' }[ch.field] || 'Plan'}: ${ch.text}`;
    return `${name}: ${[ch.sets ? plural(ch.sets, 'set') : '', ch.reps ? `${ch.reps} reps` : '', ch.hold_or_duration, ch.intensity].filter(Boolean).join(', ') || 'new instructions'}`;
  }

  function msgHtml(m) {
    const st = m.proposal_status;
    const prop = st && st !== 'none' ? `
      <div class="txp-prop ${st}"><b>Suggested change</b><ul>${(m.changes || []).map(ch => `<li>${esc(changeText(ch))}</li>`).join('')}</ul>
        ${st === 'pending' ? `<button class="btn btn-primary" data-can="assistant.apply" onclick="TreatmentAI.decide('${m.id}','approve')">Apply</button> <button class="btn btn-outline" onclick="TreatmentAI.decide('${m.id}','reject')">No, keep the plan</button>`
          : `<i>${st === 'approved' ? 'Applied' : 'Not applied'}</i>`}</div>` : '';
    return `<div class="txp-msg ${m.role}"><div class="txp-bubble">${esc(m.text).replace(/\n/g, '<br>')}</div>${prop}</div>`;
  }

  async function send(text) {
    const box = $('#txp-q'), q = (text || box.value).trim(), pid = S.pid;
    if (!q || S.chatBusy || S.sending || S.making) return;
    if (!(await flush())) return;
    S.chatBusy = true;
    if (!text) box.value = '';
    S.chat.push({ role: 'user', text: q, waiting: true });
    renderChat();
    let start = false, shown = false;
    try {
      await ensurePlan();
      if (!content()) await keepInstructions();
      const r = await api(pbase() + '/chat', 'POST', { message: q });
      if (S.pid !== pid) return;
      S.chat = S.chat.filter(m => !m.waiting).concat(r.messages);
      start = r.start;
      if (proposed()) { S.plan = r.plan; shown = !proposed(); }     // a plan on the page may have newer edits: it stays
    } catch (e) {
      if (S.pid !== pid) return;
      S.chat = S.chat.filter(m => !m.waiting);
      toast(errMsg(e), 'error');
      if ($('#txp-q') && !$('#txp-q').value) $('#txp-q').value = q;     // not lost: it can be sent again
    } finally {
      S.chatBusy = false;
      if (S.pid === pid) { renderChat(); shown ? reveal() : showAnswer(); }
    }
    if (start) generate();      // "we can start": the same as Proceed
  }

  /** Yes to the strategy in the chat: the plan appears below. */
  async function showPlan() {
    const btn = $('#txp-show'), pid = S.pid;
    if (btn) btn.disabled = true;
    try {
      const r = await api(pbase() + '/show', 'POST', {});
      if (S.pid !== pid) return;
      Object.assign(S, { plan: r.plan, chat: S.chat.concat(r.messages) });
      renderChat();
      reveal();
    } catch (e) { if (btn) btn.disabled = false; e.status === 409 ? conflict() : toast(errMsg(e), 'error'); }
  }
  function reveal() {
    S.tab = 'strategy';
    renderContext(); renderPlan(); renderCare();
    setTimeout(() => $('#txp-plan').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }), 60);
    refreshSoon();
  }
  function wantChange() {
    const box = $('#txp-q');
    box.placeholder = 'For example: 6 weeks, 3 sessions a week';
    box.focus();
  }

  async function decide(id, decision) {
    if (!(await flush())) return;
    try {
      const r = await api(pbase() + `/chat/${id}/decision`, 'POST', { decision });
      const m = S.chat.find(x => x.id === id);
      if (m) m.proposal_status = decision === 'approve' ? 'approved' : 'rejected';
      S.plan = r.plan;
      renderChat();
      if (decision === 'approve') { renderPlan(); renderCare(); toast('Applied. Approve the plan when you are ready.'); refreshSoon(); }
    } catch (e) { e.status === 409 && e.code !== 'proposal_decided' ? conflict() : toast(errMsg(e), 'error'); }
  }

  // ------------------------------------------------------------------ 4. making the plan
  const STEPS = ['Reading the assessment', 'Matching your clinic\'s equipment', 'Choosing exercises', 'Checking safety'];

  async function generate() {
    if (S.making || S.sending || S.chatBusy) return;
    const ack = $('#txp-ack');
    if (ack && !ack.checked) { toast('Please confirm that you reviewed the red flags.', 'warning'); ack.focus(); return; }
    if (!(await flush())) return;
    const pid = S.pid, chatBtn = S.chat.length;
    S.making = { step: 0 };
    renderChat(); renderPlan();
    $('#txp-plan').scrollIntoView({ behavior: 'smooth', block: 'center' });
    const steps = setInterval(() => { if (S.making && S.making.step < STEPS.length - 1) { S.making.step++; paintSteps(); } }, 3500);
    try {
      await keepInstructions();
      const r = await api(pbase() + '/generate', 'POST', { acknowledge_flags: Boolean(ack && ack.checked), force: chatBtn > 0 && Boolean(S.plan.content) });
      clearInterval(steps);
      if (S.pid !== pid) return;
      S.making.step = STEPS.length; paintSteps();
      await new Promise(done => setTimeout(done, calm() ? 300 : 1100));       // the green tick is seen before the plan replaces it
      Object.assign(S, { plan: r.plan, chat: S.chat.concat(r.messages), making: null, tab: 'strategy' });
      S.openEx.clear();
      renderAll();
      if (proposed()) showAnswer();
      else $('#txp-plan').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
      refreshSoon();
    } catch (e) {
      clearInterval(steps);
      S.making = null;
      renderChat(); renderPlan();
      if (e.status === 409) conflict();
      else $('#txp-plan').insertAdjacentHTML('afterbegin', `<div class="txp-card txp-flag red" role="alert"><b>The plan was not generated.</b> ${esc(errMsg(e))}
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.generate()">Try again</button></div></div>`);
    }
  }

  function paintSteps() {
    const box = $('#txp-making'); if (!box) return;
    const n = S.making.step, done = n >= STEPS.length;
    box.classList.toggle('done', done);
    $('.txp-ring', box).innerHTML = done ? ic('check', 40) : '';
    $('h3', box).textContent = done ? 'Treatment plan ready' : 'Generating the treatment plan';
    box.querySelectorAll('li').forEach((li, i) => { li.className = i < n ? 'ok' : i === n ? 'now' : ''; });
  }

  // ------------------------------------------------------------------ 5. the plan
  function renderPlan() {
    const box = $('#txp-plan'), c = content();
    if (S.making) {
      box.innerHTML = `<div class="txp-card txp-making" id="txp-making" role="status"><div class="txp-ring"></div><h3></h3><ul>${STEPS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
      paintSteps();
      return;
    }
    if (!c) { box.innerHTML = ''; return; }
    const tabs = [['strategy', 'Strategy'], ['phases', 'Phases'], ['exercises', 'Exercises'], ['home', 'Home programme'], ['safety', 'Safety'], ...(can('plans.history') ? [['history', 'Plan History']] : [])];
    const issues = [...new Set((c.exercises || []).filter(e => e.review !== 'rejected').flatMap(e => (e.flags || []).map(f => `${e.name}: ${f}`)))];
    box.innerHTML = `
      <div class="txp-card" id="txp-editor" data-tour="plan-editor">
        <div class="txp-row-between"><h3>Generated Treatment Plan</h3><span id="txp-state">${stateHtml()}</span></div>
        ${issues.length && !approvedNow() ? `<div class="txp-flag amber"><b>Please check</b><ul>${issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        <div class="txp-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${S.tab === k}" class="${S.tab === k ? 'on' : ''}" onclick="TreatmentAI.tabTo('${k}')">${l}</button>`).join('')}</div>
        <div id="txp-tab">${tabHtml()}</div>
        <div class="txp-savebar"><span id="txp-save-state" class="txp-muted">Saved</span>
          <button class="btn btn-outline" data-can="plans.edit" onclick="TreatmentAI.keep()">Save to history</button>
          <button class="btn btn-primary" id="txp-approve" data-can="plans.approve" onclick="TreatmentAI.approve()" ${approvedNow() ? 'hidden' : ''}>${ic('circle-check')} Approve Treatment Plan</button></div>
      </div>`;
    if (S.tab === 'history') loadHistory();
    lock();
  }
  /** Without the right to change the plan, it can only be read. */
  function lock() {
    if (can('plans.edit') || S.tab === 'history') return;
    $$('#txp-tab input, #txp-tab textarea, #txp-tab select').forEach(x => { x.disabled = true; });
    $$('#txp-tab button').forEach(x => { x.hidden = true; });
  }
  const approvedNow = () => S.plan.status === 'approved' && Boolean(care()) && !S.dirty;
  const stateHtml = () => approvedNow() ? '<span class="txp-state ok">Approved</span>'
    : `<span class="txp-state draft">${S.plan.approved_version_no && care() ? 'Changed since approval' : 'Draft'}</span>`;

  const rowsFor = (v, min) => Math.min(9, Math.max(min || 1, String(v || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 62)), 0)));
  const F = (label, path, val, o = {}) => {
    const t = o.type || '', r = o.root || 'plan', v = t === 'lines' ? lines(val) : t === 'csv' ? (val || []).join(', ') : val;
    if (o.area) return `<label class="txp-f ${o.cls || ''}"><span>${label}</span><textarea class="txp-input" rows="${rowsFor(v, o.rows || 2)}" data-root="${r}" data-bind="${path}" data-type="${t}">${esc(v)}</textarea></label>`;
    if (o.select) return `<label class="txp-f"><span>${label}</span><select class="txp-input" data-root="${r}" data-bind="${path}">${o.select.map(([k, l]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
    return `<label class="txp-f ${o.cls || ''}"><span>${label}</span><input class="txp-input" ${t === 'int' ? `type="number" inputmode="numeric" min="${o.min || 0}" max="${o.max || 99}"` : ''} data-root="${r}" data-bind="${path}" data-type="${t}" value="${esc(v)}"></label>`;
  };
  const L = (label, path, val) => F(label, path, val, { area: true, type: 'lines' });

  function tabHtml() {
    const c = S.plan.content;
    if (S.tab === 'strategy') {
      const st = c.strategy, r = c.clinical_reasoning;
      return `
        <div class="txp-tiles">
          ${F('Weeks', 'strategy.duration_weeks', st.duration_weeks, { type: 'int', min: 1, max: 52, cls: 'tile' })}
          ${F('Sessions a week', 'strategy.sessions_per_week', st.sessions_per_week, { type: 'int', min: 1, max: 7, cls: 'tile' })}
          <div class="txp-f tile"><span>Total sessions</span><b id="txp-total">${st.estimated_sessions}</b></div></div>
        ${st.duration_reason ? `<div class="txp-why">${esc(st.duration_reason)}</div>` : ''}
        ${F('Strategy', 'strategy.summary', st.summary, { area: true })}
        <div class="txp-grid2">${L('Main goals', 'strategy.primary_goals', st.primary_goals)}${L('Key priorities', 'strategy.key_priorities', st.key_priorities)}</div>
        <details class="txp-more"><summary>More details</summary>
          <div class="txp-grid2">
            ${L('Short-term goals', 'strategy.short_term_goals', st.short_term_goals)}${L('Long-term goals', 'strategy.long_term_goals', st.long_term_goals)}
            ${L('How progress is measured', 'strategy.outcome_measures', st.outcome_measures)}${L('Move on when', 'strategy.progression_criteria', st.progression_criteria)}
            ${L('Change the plan when', 'strategy.modification_criteria', st.modification_criteria)}${L('Finish when', 'strategy.discharge_criteria', st.discharge_criteria)}
            ${L('Key findings', 'clinical_reasoning.key_findings', r.key_findings)}${L('Problems', 'clinical_reasoning.problem_list', r.problem_list)}
            ${L('Considered', 'clinical_reasoning.considerations', r.considerations)}${L('Still missing', 'missing_information', c.missing_information)}
          </div></details>
        ${F('Your notes for the patient', 'doctor_notes', c.doctor_notes, { area: true })}`;
    }
    if (S.tab === 'phases') {
      return (c.phases || []).map((p, i) => `
        <div class="txp-sub-card">
          <div class="txp-grid2">${F(`Phase ${i + 1}`, `phases.${i}.name`, p.name)}${F('When', `phases.${i}.weeks`, p.weeks)}</div>
          <div class="txp-grid2">${L('Goals', `phases.${i}.goals`, p.goals)}${L('Move on when', `phases.${i}.progression_criteria`, p.progression_criteria)}</div>
          <div class="txp-muted txp-small">${(p.exercise_ids || []).map(id => (c.exercises.find(e => e.id === id) || {}).name).filter(Boolean).map(esc).join(', ')}</div>
        </div>`).join('') || '<div class="txp-muted">No phases.</div>';
    }
    if (S.tab === 'exercises') {
      return `${(c.exercises || []).map(exerciseHtml).join('')}
        <button type="button" class="btn btn-outline" onclick="TreatmentAI.addExercise()">${ic('plus', 16)} Add exercise</button>`;
    }
    if (S.tab === 'home') {
      const h = c.home_programme, at = (c.exercises || []).filter(e => e.review !== 'rejected' && ((h.exercise_ids || []).includes(e.id) || e.setting === 'home'));
      return `
        <div class="txp-homelist">${at.map(e => `<div>${ic('house', 15)}<b>${esc(e.name)}</b><span>${esc(dose(e))}</span></div>`).join('') || '<div class="txp-muted">No home exercises.</div>'}</div>
        ${F('Instructions', 'home_programme.instructions', h.instructions, { area: true })}
        <div class="txp-grid2">${F('How often', 'home_programme.frequency', h.frequency)}${F('How long', 'home_programme.duration', h.duration)}</div>
        ${L('Take care', 'home_programme.precautions', h.precautions)}`;
    }
    if (S.tab === 'safety') {
      const s = c.safety;
      return `<div class="txp-grid2">${L('Stop and call the clinic if', 'safety.warning_signs', s.warning_signs)}${L('Precautions', 'safety.precautions', s.precautions)}
        ${L('Do not do', 'safety.contraindications', s.contraindications)}${L('Preventing falls', 'safety.fall_prevention', s.fall_prevention)}
        ${F('Pain', 'safety.pain_monitoring', s.pain_monitoring, { area: true })}${L('Advice', 'safety.education', s.education)}</div>`;
    }
    return '<div id="txp-history" class="txp-muted">Loading…</div>';
  }

  const PLACES = { clinic: 'Clinic', home: 'Home', both: 'Clinic and home' };
  const dose = e => [e.sets ? plural(e.sets, 'set') : '', e.reps ? `${e.reps} reps` : '', e.hold_or_duration].filter(Boolean).join(' · ');

  function exerciseHtml(e, i) {
    const p = `exercises.${i}`, out = e.review === 'rejected';
    return `
      <details class="txp-ex ${out ? 'rejected' : ''} ${(e.flags || []).length && !out ? 'flagged' : ''}" data-ex="${esc(e.id)}" ${S.openEx.has(e.id) ? 'open' : ''}>
        <summary><span class="txp-ex-t"><b>${esc(e.name)}</b><small>${esc(dose(e))}</small></span>
          <span class="txp-badge ${out ? 'rej' : ''}">${out ? 'Left out' : PLACES[e.setting] || ''}</span></summary>
        ${(e.flags || []).length ? `<div class="txp-flag amber small">${e.flags.map(esc).join('<br>')}</div>` : ''}
        ${F('Exercise', p + '.name', e.name)}
        <div class="txp-grid4">${F('Sets', p + '.sets', e.sets, { type: 'int' })}${F('Reps', p + '.reps', e.reps)}${F('Hold or time', p + '.hold_or_duration', e.hold_or_duration)}${F('Rest', p + '.rest', e.rest)}
          ${F('How often', p + '.frequency', e.frequency)}${F('Intensity', p + '.intensity', e.intensity)}${F('Where', p + '.setting', e.setting, { select: Object.entries(PLACES) })}${F('Equipment', p + '.equipment', e.equipment, { type: 'csv' })}</div>
        ${F('Why', p + '.purpose', e.purpose, { area: true, rows: 1 })}
        ${L('Steps', p + '.steps', e.steps)}
        ${F('Take care', p + '.precautions', e.precautions, { area: true, rows: 1 })}
        <div class="txp-grid2">${F('Easier', p + '.easier', e.easier, { area: true, rows: 1 })}${F('Harder', p + '.harder', e.harder, { area: true, rows: 1 })}</div>
        <div class="txp-ex-actions"><button type="button" class="txp-link" onclick="TreatmentAI.leaveOut(${i})">${out ? 'Put back' : 'Leave out'}</button>
          <button type="button" class="txp-link danger" onclick="TreatmentAI.removeExercise(${i})">Delete</button></div>
      </details>`;
  }

  function leaveOut(i) {
    const e = content().exercises[i];
    e.review = e.review === 'rejected' ? 'pending' : 'rejected';
    markDirty(); rerenderTab();
  }
  function addExercise() {
    const list = content().exercises, ids = new Set(list.map(e => e.id));
    let n = list.length + 1; while (ids.has('ex' + n)) n++;
    list.push({ id: 'ex' + n, name: 'New exercise', purpose: '', targets: '', setting: 'clinic', phase: 1, starting_position: '', steps: [], sets: 2, reps: '10', hold_or_duration: '', rest: '30 s', frequency: '', intensity: '', progression: '', equipment: ['None'], precautions: '', easier: '', harder: '', rationale: '', review: 'pending', source: 'doctor', flags: [] });
    S.openEx.add('ex' + n);
    markDirty(); rerenderTab();
  }
  function removeExercise(i) {
    if (!confirm('Delete this exercise from the plan?')) return;
    content().exercises.splice(i, 1);
    markDirty(); rerenderTab();
  }
  function rerenderTab() {
    const t = $('#txp-tab'); if (!t) return;
    t.innerHTML = tabHtml();
    lock();
    document.querySelectorAll('#txp-editor .txp-tabs button').forEach(b => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    if (S.tab === 'history') loadHistory();
  }

  // ------------------------------------------------------------------ typing + autosave
  function onInput(ev) {
    const el = ev.target;
    if (!el.dataset || !el.dataset.bind) return;
    if (el.dataset.root === 'doc') { if (S.doc) { setPath(S.doc.document, el.dataset.bind, parseVal(el)); S.doc.dirty = true; } return; }
    if (!content()) return;
    setPath(S.plan.content, el.dataset.bind, parseVal(el));
    const st = S.plan.content.strategy;
    if (/duration_weeks|sessions_per_week/.test(el.dataset.bind)) {
      if (ev.type === 'change') {     // when leaving the field: a number that makes sense
        const [min, max] = [Number(el.min), Number(el.max)], v = Math.min(max, Math.max(min, parseInt(el.value, 10) || min));
        el.value = v; setPath(S.plan.content, el.dataset.bind, v);
      }
      st.estimated_sessions = st.duration_weeks * st.sessions_per_week;
      $('#txp-total').textContent = st.estimated_sessions || '–';
    }
    markDirty();
  }

  function markDirty() {
    S.dirty = true;
    const st = $('#txp-save-state'); if (st) st.textContent = 'Saving…';
    const state = $('#txp-state'); if (state) state.innerHTML = stateHtml();
    const btn = $('#txp-approve'); if (btn) btn.hidden = false;
    clearTimeout(S.timer);
    S.timer = setTimeout(() => savePlan(false), 1500);
  }

  let saved = Promise.resolve(true);    // saves go one after the other
  function savePlan(snapshot) {
    clearTimeout(S.timer);
    saved = saved.then(() => saveNow(snapshot));
    return saved;
  }
  async function saveNow(snapshot) {
    if (!content() || (!S.dirty && !snapshot)) return true;
    const id = S.planId, st = $('#txp-save-state');
    S.dirty = false;
    try {
      const r = await api(pbase(), 'PUT', { version: S.plan.version, content: S.plan.content, snapshot: Boolean(snapshot) });
      if (S.planId !== id) return true;
      const typed = S.plan.content;
      S.plan = r.plan;
      if (S.dirty) S.plan.content = typed;     // typed while it was saving: goes with the next save
      const flags = JSON.stringify((typed.exercises || []).map(e => e.flags || [])) !== JSON.stringify((r.plan.content.exercises || []).map(e => e.flags || []));
      if (!S.dirty && flags && !(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.bind)) renderPlan();
      if (st && !S.dirty) st.textContent = 'Saved';
      renderCare();
      return true;
    } catch (e) {
      if (S.planId !== id) return true;
      S.dirty = true;
      if (st) st.innerHTML = `<span class="txp-bad">Not saved.</span> ${esc(errMsg(e))}`;
      if (e.status === 409) conflict();
      return false;
    }
  }
  async function keep() {
    if (await savePlan(true)) { toast('Saved to Plan History.'); if (S.tab === 'history') loadHistory(); }
  }
  /** Saves what was typed before the page shows something else. false = stay here. */
  async function flush() {
    if (!S.plan || !S.dirty) return true;
    return (await savePlan(false)) || confirm('Your last changes could not be saved. Go on without them?');
  }
  function conflict() {
    modal(`<h3>The plan was changed by someone else</h3><p>Load the latest plan to continue. Your last change was not saved.</p>
      <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.reload()">Load the latest</button></div>`);
  }

  // ------------------------------------------------------------------ Plan History
  /** Older entries have the words of earlier versions of the app. */
  function note(v) {
    const n = v.note || '';
    if (/^AI draft/i.test(n)) return 'New plan';
    if (/^Doctor edit/i.test(n)) return 'Your changes';
    if (/^Restored from version/i.test(n)) return 'Brought back an earlier plan';
    return n.replace(/^Chat proposal:\s*/i, '');
  }
  async function loadHistory() {
    const id = S.planId;
    try {
      const vs = await api(pbase() + '/versions');
      const box = $('#txp-history'); if (!box || S.planId !== id) return;
      box.className = 'txp-hist';
      box.innerHTML = vs.map((v, i) => `
        <div class="txp-hrow"><div><b>${dayTime(v.created_at)}</b><span>${esc(note(v))}</span></div>
          <span class="txp-state ${v.status === 'approved' ? 'ok' : ''}">${v.status === 'approved' ? 'Approved' : v.status === 'superseded' ? 'Approved earlier' : 'Draft'}</span>
          <button type="button" class="txp-link" onclick="TreatmentAI.view(${v.no})">View</button>
          ${i ? `<button type="button" class="txp-link" data-can="plans.edit" onclick="TreatmentAI.restore(${v.no})">Use this plan</button>` : '<span class="txp-muted txp-small">Latest</span>'}</div>`).join('') || 'Nothing here yet.';
    } catch (e) { const box = $('#txp-history'); if (box) box.textContent = errMsg(e); }
  }
  async function view(no) {
    try {
      const v = await api(pbase() + `/versions/${no}`), c = v.content, st = c.strategy;
      const list = a => (a || []).length ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
      modal(`<h3>Plan of ${dayTime(v.created_at)}</h3>
        <p><b>${plural(st.duration_weeks, 'week')} · ${st.sessions_per_week} a week · ${plural(st.estimated_sessions, 'session')}</b></p><p>${esc(st.summary)}</p>
        <h4>Goals</h4>${list(st.primary_goals)}
        <h4>Exercises</h4>${list(c.exercises.filter(e => e.review !== 'rejected').map(e => `${e.name}${dose(e) ? `: ${dose(e)}` : ''}`))}
        <h4>Home programme</h4><p>${esc([c.home_programme.instructions, c.home_programme.frequency, c.home_programme.duration].filter(Boolean).join(' · '))}</p>
        <h4>Precautions</h4>${list(c.safety.precautions)}
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.closeModal()">Close</button></div>`);
    } catch (e) { toast(errMsg(e), 'error'); }
  }
  async function restore(no) {
    if (!(await flush())) return;
    try {
      S.plan = (await api(pbase() + `/versions/${no}/restore`, 'POST', { version: S.plan.version })).plan;
      S.tab = 'strategy'; renderPlan(); renderCare(); refreshSoon();
      toast('This plan is back as a draft. The other one stays in Plan History.');
    } catch (e) { e.status === 409 ? conflict() : toast(errMsg(e), 'error'); }
  }

  // ------------------------------------------------------------------ 6. approval
  function overlay(id, title, sub, html, foot) {
    closeOverlay();
    const box = document.createElement('div');
    box.className = 'sched-overlay open txo'; box.id = id;
    box.innerHTML = `<div class="sched-modal" role="dialog" aria-modal="true" aria-labelledby="${id}-t"><div class="sched-header"><h2 id="${id}-t">${title}</h2><p>${sub}</p></div>
      <div class="sched-body">${html}</div><div class="sched-footer">${foot}</div></div>`;
    box.dataset.txo = '1';
    box.addEventListener('click', e => { if (e.target === box) closeOverlay(); });      // a tap beside the window closes it
    document.body.appendChild(box);
    document.body.style.overflow = 'hidden';
    return box;
  }
  function closeOverlay() {
    const box = $('[data-txo]'); if (!box) return;
    box.remove(); document.body.style.overflow = '';
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeOverlay(); if (!S.doc) closeModal(); } });

  async function approve() {
    if (!(await savePlan(false))) return;
    const c = content(), st = c.strategy, p = S.ctx.context.patient, old = care() || {}, me = (window.currentUser || {}).id;
    let prices = [];
    try {
      await Slots.load();
      const services = can('billing.view') ? await API._fetch('/billing/services', 'GET') : [];
      prices = services.filter(s => s.active && s.kind === 'service' && s.rate_paise && s.id !== 'fee-assessment');
    } catch (_) { /* the fee can be typed */ }
    const doctors = Slots.options().members.filter(m => ['owner', 'admin', 'doctor'].includes(m.role) || /doctor|physio/i.test(m.designation));
    const mine = doctors.find(m => m.id === old.doctor_id) || doctors.find(m => m.user_id && m.user_id === me) || doctors[0] || {};
    const standard = prices.find(s => s.id === 'fee-session') || (prices.length === 1 ? prices[0] : null);
    const fee = old.fee_paise || (standard ? standard.rate_paise : 0);
    const fact = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
    const box = overlay('txa', 'Approve Treatment Plan', 'Check the details, then approve.', `
      <div class="txa-facts">${fact('Patient', esc(p.full_name))}${fact('Age', p.age == null ? '–' : `${p.age} years`)}${fact('Duration', plural(st.duration_weeks, 'week'))}
        ${fact('Sessions a week', st.sessions_per_week)}${fact('Total sessions', st.estimated_sessions)}</div>
      ${doctors.length > 1 ? `<label class="txp-f"><span>Doctor</span><select id="txa-doctor" class="txp-input">${doctors.map(m => `<option value="${esc(m.id)}" ${m.id === mine.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>` : ''}
      <label class="txp-f"><span>Fee per session (₹)</span><input id="txa-fee" class="txp-input" inputmode="decimal" autocomplete="off" value="${fee ? fee / 100 : ''}" placeholder="0"></label>
      ${prices.length ? `<div class="txp-quick">${prices.slice(0, 6).map(s => `<button type="button" class="txp-chip" data-fee="${s.rate_paise}">${esc(s.name)} ${rupees(s.rate_paise)}</button>`).join('')}</div>` : ''}
      <div class="txa-total"><span>Estimated total</span><b id="txa-total"></b><small>An estimate, not a payment received.</small></div>
      <div id="txa-notes" role="status"></div><div id="txa-msg" role="alert"></div>`,
      `<button type="button" class="btn-outline" onclick="TreatmentAI.closeOverlay()">Back</button><button type="button" class="btn btn-primary" id="txa-ok" onclick="TreatmentAI.approveNow()">Approve</button>`);
    const input = $('#txa-fee', box), total = () => { const f = feeOf(input.value); $('#txa-msg', box).innerHTML = ''; $('#txa-total', box).textContent = f === null ? '–' : rupees(f * st.estimated_sessions); };
    input.addEventListener('input', total);
    box.addEventListener('click', e => { const b = e.target.closest('[data-fee]'); if (b) { input.value = b.dataset.fee / 100; total(); } });
    total();
  }
  /** Paise, or null when it is not an amount. Empty is a plan without a fee. */
  function feeOf(text) {
    const t = String(text).replace(/[₹,\s]/g, '');
    return t === '' ? 0 : /^\d{1,6}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
  }

  async function approveNow() {
    const fee = feeOf($('#txa-fee').value), btn = $('#txa-ok'), doctor = $('#txa-doctor');
    if (fee === null) { $('#txa-msg').innerHTML = '<div class="txp-flag red small">Write the fee as a number, for example 500.</div>'; $('#txa-fee').focus(); return; }
    const seen = Boolean($('#txa-notes').innerHTML);   // the notes are on screen: this tap is "Approve anyway"
    btn.disabled = true; btn.textContent = 'Approving…';
    try {
      const r = await api(pbase() + '/approve', 'POST', { version: S.plan.version, fee_paise: fee, doctor_id: doctor ? doctor.value : '', notes_seen: seen });
      S.plan = r.plan;
      closeOverlay();
      renderPlan(); renderContext(); renderCare(); refreshSoon();
      toast('Treatment plan approved.');
      $('#txp-care').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
    } catch (e) {
      const d = e.detail || {};
      if (e.code === 'stale_version') { closeOverlay(); conflict(); return; }
      btn.disabled = false; btn.textContent = seen ? 'Approve anyway' : 'Approve';
      if (e.code !== 'plan_has_notes') { $('#txa-msg').innerHTML = `<div class="txp-flag red small">${esc(errMsg(e))}</div>`; return; }
      // Advice, not a stop: the doctor reads it once and decides
      $('#txa-notes').innerHTML = `<div class="txp-flag amber small"><b>Please check these exercises</b><ul>${d.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        <p>You can change them, or approve the plan as it is.</p>
        <button type="button" class="txp-link" onclick="TreatmentAI.closeOverlay();TreatmentAI.tabTo('exercises')">Go to the exercises</button></div>`;
      btn.textContent = 'Approve anyway';
      $('#txa-notes').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'nearest' });
    }
  }

  // ------------------------------------------------------------------ 7. staff member, appointments, PDFs
  const active = () => S.appts.filter(a => a.status !== 'Cancelled');
  /** One row per session: its appointment, or the cancelled one if it has no other. */
  function rows() {
    const by = new Map();
    S.appts.forEach(a => { const was = by.get(a.session_number); if (!was || was.status === 'Cancelled') by.set(a.session_number, a); });
    return [...by.values()].sort((a, b) => a.session_number - b.session_number);
  }
  function openNumbers() {
    const has = new Set(active().filter(a => a.status !== 'Missed').map(a => a.session_number));     // a missed session can be booked again
    return Array.from({ length: care().total_sessions }, (_, i) => i + 1).filter(n => !has.has(n));
  }

  function renderCare() {
    const box = $('#txp-care'), k = care();
    if (!k || S.making) { box.innerHTML = ''; return; }
    const left = openNumbers(), list = rows(), who = Slots.member(k.staff_id);
    box.innerHTML = `
      <div class="txp-card" data-tour="plan-staff">
        <div class="txp-row-between"><h3 class="txp-hic">${ic('users')} Assign Treatment Staff</h3>
          ${k.staff_id && !S.staffOpen ? '<button type="button" class="txp-link" data-can="plans.schedule" onclick="TreatmentAI.staffList(true)">Change</button>' : ''}</div>
        ${k.staff_id && !S.staffOpen ? `<div class="txs-one"><span class="txp-pt-av">${esc(initials(k.staff_name))}</span><span><b>${esc(k.staff_name)}</b><small>${esc(k.staff_designation)}${who ? '' : ' (no longer in the clinic)'}</small></span></div>`
          : `<div class="txs-grid" role="radiogroup" aria-label="Staff member">${Slots.options().members.map(m => `
            <button type="button" class="txs-card ${m.id === k.staff_id ? 'on' : ''}" role="radio" aria-checked="${m.id === k.staff_id}" onclick="TreatmentAI.assign('${m.id}')">
              <span class="txp-pt-av">${esc(initials(m.name))}</span><span><b>${esc(m.name)}</b><small>${esc(m.designation || 'Team member')}</small>
              <small class="${m.booked_this_week ? '' : 'free'}">${m.booked_this_week ? `${m.booked_this_week} booked in the next 7 days` : 'Free in the next 7 days'}</small></span></button>`).join('')}</div>`}
      </div>
      ${k.staff_id ? `
      <div class="txp-card" data-tour="plan-sessions">
        <h3 class="txp-hic">${ic('calendar-days')} ${list.length ? 'Appointment Summary' : 'Schedule Appointments'}</h3>
        <div class="txa-facts">${[['Patient', S.ctx.context.patient.full_name], ['Doctor', k.doctor_name], ['Staff', k.staff_name], ['Duration', plural(k.duration_weeks, 'week')], ['Total sessions', k.total_sessions],
          ...(k.fee_paise ? [['Estimated total', `${rupees(k.fee_paise * k.total_sessions)} (${rupees(k.fee_paise)} each)`]] : [])].map(([a, b]) => `<div><span>${a}</span><b>${esc(b)}</b></div>`).join('')}</div>
        ${list.length ? `<div class="txs-list">${list.map(a => `
          <button type="button" class="txs-row ${a.status.toLowerCase()}" onclick="TreatmentAI.openAppt('${a.id}')">
            <b>Session ${a.session_number}</b><span>${a.date ? Slots.longDay(a.date) : 'No date yet'}</span><span>${Slots.clock(a.time)}</span>
            <span class="a-badge ${a.status.toLowerCase()}">${statusLabel(a.status, Boolean(a.date && a.time))}</span>${ic('chevron-right', 16)}
            ${a.staff_id && a.staff_id !== k.staff_id ? `<small>with ${esc(a.staff_name)}</small>` : ''}</button>`).join('')}</div>` : ''}
        ${left.length ? `<div class="txp-actions"><button class="btn btn-primary txp-big" data-can="plans.schedule" onclick="TreatmentAI.schedule()">${list.length ? `Schedule ${left.length} more` : `Schedule ${plural(left.length, 'appointment')}`}</button></div>` : ''}
      </div>` : ''}
      <div class="txp-card txp-pdf-cta" data-tour="plan-pdf">
        ${active().length ? `<button class="btn btn-primary" data-can="documents.plans" onclick="TreatmentAI.apptPdf()">${ic('file-down')} Generate Appointment Plan PDF</button>` : ''}
        <button class="btn btn-outline" data-can="documents.plans" onclick="TreatmentAI.openDocument()">${ic('file-text')} Treatment plan PDF</button>
        <button class="btn btn-outline" data-can="billing.create" onclick="TreatmentAI.bill()">${ic('receipt-indian-rupee')} Create invoice</button></div>`;
  }
  const initials = name => String(name || '?').replace(/^dr\.?\s+/i, '').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

  async function assign(id, onlyPlan) {
    if (id === care().staff_id && !onlyPlan) { S.staffOpen = false; renderCare(); return; }
    if (!(await flush())) return;
    const m = Slots.member(id), coming = active().filter(a => !['Completed', 'Missed'].includes(a.status) && a.date >= Slots.today() && a.staff_id !== id).length;
    if (onlyPlan === undefined && care().staff_id && coming) {
      modal(`<h3>Give the ${plural(coming, 'coming appointment')} to ${esc(m.name)} too?</h3>
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.closeModal();TreatmentAI.assign('${id}', false)">Yes, move them</button>
        <button class="btn btn-outline" onclick="TreatmentAI.closeModal();TreatmentAI.assign('${id}', true)">Only new ones</button></div>`);
      return;
    }
    setBusy(true, 'Saving…');
    try {
      const r = await api(pbase() + '/staff', 'PUT', { staff_id: id, move_appointments: !onlyPlan });
      Object.assign(S, { plan: r.plan, appts: r.appointments, staffOpen: false });
      renderCare(); refreshSoon();
      toast(`${m.name} is assigned.`);
      loadDashboard();
    } catch (e) {
      const list = (e.detail || {}).conflicts;
      if (list) modal(`<h3>${esc(errMsg(e))}</h3><ul>${list.map(x => `<li>Session ${x.session_number}, ${Slots.longDay(x.date)}: ${esc(x.message)}</li>`).join('')}</ul>
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.closeModal();TreatmentAI.assign('${id}', true)">Assign for new appointments only</button>
        <button class="btn btn-outline" onclick="TreatmentAI.closeModal()">Cancel</button></div>`);
      else e.status === 409 ? conflict() : toast(errMsg(e), 'error');
    } finally { setBusy(false); }
  }

  function schedule() {
    PlanSchedule.open({ patient: { id: S.pid, name: S.ctx.context.patient.full_name }, planId: S.planId, care: care(), numbers: openNumbers().slice(0, 45),
      done: r => { S.appts = r.appointments; renderCare(); loadDashboard(); Slots.load().catch(() => null); } });
  }

  /** An appointment opens in the normal scheduler: date, time, status, staff member. A cancelled one gets a new time. */
  function openAppt(id) {
    const a = S.appts.find(x => x.id === id);
    if (a.status === 'Cancelled') openRestoreScheduler(id, 'This session was cancelled.', a);
    else openEditModal(id, a);
  }
  /** Something was changed in the scheduler, here or on the dashboard: read the appointments again. */
  async function reloadAppts() {
    if (!S.planId || !care()) return;
    const id = S.planId;
    try {
      const d = await api(pbase());
      if (S.planId !== id) return;
      S.appts = d.appointments;
      renderCare();
    } catch (e) { toast(errMsg(e), 'error'); }
  }
  window.addEventListener('appointmentsChanged', reloadAppts);

  async function newPlan(session) {
    if (!(await flush())) return;
    try {
      const plan = await api(`/patients/${S.pid}/plans`, 'POST', { assessment_session: session, another: true });
      await openPatient(S.pid, { planId: plan.id });
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  // ------------------------------------------------------------------ PDFs
  async function download(path, fallback) {
    setBusy(true, 'Creating the PDF…');
    try {
      const token = await API.getAccessToken();
      const res = await fetch(`${API_BASE_URL}/treatment${pbase()}${path}`, { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, credentials: 'same-origin' });
      if (!res.ok) { const d = await res.json().catch(() => null); throw new Error(API._message(d, res.status)); }
      const blob = await res.blob();
      const name = ((res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || fallback;
      if (window.AndroidBridge && typeof window.AndroidBridge.savePdf === 'function') {
        const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
        const out = window.AndroidBridge.savePdf(b64, name), ok = out && out.startsWith('saved');
        toast(ok ? 'PDF saved to Downloads.' : 'Could not save the PDF on this phone.', ok ? 'success' : 'error');
      } else {
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        toast('PDF downloaded.');
      }
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }
  const apptPdf = () => download('/appointments/pdf', 'appointment-plan.pdf');

  async function openDocument() {
    if (!(await flush())) return;
    setBusy(true, 'Preparing the document…');
    try { S.doc = await api(pbase() + '/document'); S.doc.dirty = false; }
    catch (e) { toast(errMsg(e), 'error'); return; } finally { setBusy(false); }
    renderDoc();
  }

  function renderDoc() {
    const d = S.doc.document;
    const T = (path, v, rows) => `<textarea class="txp-doc-in" rows="${rows || 1}" data-root="doc" data-bind="${path}">${esc(v || '')}</textarea>`;
    const L = (path, v, rows) => `<textarea class="txp-doc-in" rows="${rows || 3}" data-root="doc" data-bind="${path}" data-type="lines">${esc(lines(v))}</textarea>`;
    const exs = (key, arr) => (arr || []).map((e, i) => `
      <div class="txp-doc-ex">
        ${T(`${key}.${i}.name`, e.name)}
        <div class="txp-doc-label">Why</div>${T(`${key}.${i}.purpose`, e.purpose, 2)}
        <div class="txp-doc-grid"><div><div class="txp-doc-label">Dose</div>${T(`${key}.${i}.dose`, e.dose)}</div><div><div class="txp-doc-label">How often</div>${T(`${key}.${i}.frequency`, e.frequency)}</div><div><div class="txp-doc-label">Equipment</div>${T(`${key}.${i}.equipment`, e.equipment)}</div></div>
        <div class="txp-doc-label">How to do it</div>${L(`${key}.${i}.how`, e.how, 3)}
        <div class="txp-doc-label">Take care</div>${T(`${key}.${i}.precautions`, e.precautions, 2)}
      </div>`).join('');
    modal(`
      <div class="txp-doc-bar"><b>Treatment plan PDF</b>${S.doc.outdated_draft ? ' <span class="txp-bad">Made new from the plan you approved last.</span>' : ''}
        <span class="txp-spacer"></span>
        <button class="btn btn-outline" onclick="TreatmentAI.saveDoc()">Save</button>
        <button class="btn btn-primary" onclick="TreatmentAI.pdf()">Generate PDF</button>
        <button class="btn btn-outline" onclick="TreatmentAI.closeDoc()">Close</button></div>
      <div class="txp-doc">
        <h2>Physiotherapy Treatment Plan</h2>
        <div class="txp-doc-grid"><div><div class="txp-doc-label">Patient</div>${T('patient.name', d.patient.name)}</div><div><div class="txp-doc-label">Phone</div>${T('patient.phone', d.patient.phone)}</div>
          <div><div class="txp-doc-label">Assessment date</div>${T('dates.assessment', d.dates.assessment)}</div><div><div class="txp-doc-label">Plan date</div>${T('dates.plan', d.dates.plan)}</div></div>
        <h3>Clinical summary</h3>${T('summary', d.summary, 3)}${L('findings', d.findings)}
        <h3>Goals</h3><div class="txp-doc-grid"><div><div class="txp-doc-label">Short-term</div>${L('goals.short_term', d.goals.short_term)}</div><div><div class="txp-doc-label">Long-term</div>${L('goals.long_term', d.goals.long_term)}</div></div>
        <h3>Phases</h3>${(d.phases || []).map((p, i) => `<div class="txp-doc-ex">${T(`phases.${i}.name`, p.name)} ${T(`phases.${i}.weeks`, p.weeks)}<div class="txp-doc-label">Goals</div>${L(`phases.${i}.goals`, p.goals, 2)}<div class="txp-doc-label">Move on when</div>${L(`phases.${i}.move_on_when`, p.move_on_when, 2)}</div>`).join('')}
        <h3>Exercises in the clinic</h3>${exs('clinic_exercises', d.clinic_exercises)}
        <h3>Home programme</h3>${T('home_programme.instructions', d.home_programme.instructions, 2)}${exs('home_programme.exercises', d.home_programme.exercises)}
        <h3>Stop and call the clinic if</h3>${L('safety.warning_signs', d.safety.warning_signs)}
        <div class="txp-doc-label">Precautions</div>${L('safety.precautions', d.safety.precautions)}
        <div class="txp-doc-label">Pain monitoring</div>${T('safety.pain_monitoring', d.safety.pain_monitoring, 2)}
        <h3>Notes from your physiotherapist</h3>${T('notes', d.notes, 3)}
        <h3>Approval</h3><div class="txp-doc-grid"><div><div class="txp-doc-label">Physiotherapist</div>${T('doctor.name', d.doctor.name)}</div><div><div class="txp-doc-label">Credentials</div>${T('doctor.credentials', d.doctor.credentials)}</div><div><div class="txp-doc-label">Registration no.</div>${T('doctor.registration', d.doctor.registration)}</div></div>
      </div>`, true);
  }

  async function saveDoc() {
    try {
      const r = await api(pbase() + '/document', 'PUT', { version: S.doc.version, document: S.doc.document });
      S.doc.version = r.version; S.doc.dirty = false; S.doc.outdated_draft = false; toast('Document changes saved.'); return true;
    } catch (e) { toast(errMsg(e), 'error'); return false; }
  }

  async function pdf() {
    if (S.doc && S.doc.dirty && !(await saveDoc())) return;
    await download('/pdf', 'treatment-plan.pdf');
  }

  function closeDoc() {
    if (S.doc && S.doc.dirty && !confirm('Close without saving your changes?')) return;
    S.doc = null;
    closeModal();
  }

  // ------------------------------------------------------------------ modal + misc
  function modal(html, wide) {
    const m = $('#txp-modal'); if (!m) return;
    m.innerHTML = `<div class="txp-modal-box ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
    m.style.display = 'flex';
  }
  function closeModal() { const m = $('#txp-modal'); if (m) { m.style.display = 'none'; m.innerHTML = ''; } }
  let ovTimer = null;
  function refreshSoon() { clearTimeout(ovTimer); ovTimer = setTimeout(loadOverview, 600); }

  window.addEventListener('beforeunload', e => { if (S.dirty || S.making || (S.doc && S.doc.dirty)) { e.preventDefault(); e.returnValue = ''; } });

  window.TreatmentAI = {
    refresh: loadOverview, search: renderResults, searchKey, openPatient, openFromAssessment, openFor, change, newPlan,
    mic, grow, showPlan, wantChange, submit, send: () => send(), ask: i => send(EXAMPLES[i]), decide, generate,
    tabTo: t => { S.tab = t; rerenderTab(); }, leaveOut, addExercise, removeExercise, keep, view, restore,
    approve, approveNow, closeOverlay, staffList: on => { S.staffOpen = on; renderCare(); }, assign, schedule, openAppt,
    apptPdf, openDocument, saveDoc, pdf, closeDoc, closeModal,
    bill: async () => { if (await flush()) window.Billing.forPatient(S.pid, 'invoice'); },
    reload: () => { closeModal(); S.dirty = false; openPatient(S.pid, { planId: S.planId }); },
    _state: S,
  };

  // Load the page's data whenever it is opened
  const origShow = window.show;
  if (typeof origShow === 'function') {
    window.show = function (id) {
      const r = origShow.apply(this, arguments);
      if (id === 'treatment-plan') { shell(); loadOverview(); reloadAppts(); }
      return r;
    };
  }
})();
