/* =====================================================================
   AI Treatment Planning (Treatment Plan tab)
   Talks to /api/treatment/* (backend/app/routes/treatment.py). Everything the AI writes is a draft:
   the doctor edits, approves, and only the approved version goes into the PDF.
   ===================================================================== */
(function () {
  'use strict';

  const S = {
    overview: null, patientId: null, planId: null, ctx: null, plan: null, sessions: [],
    sessionNo: null, session: null, chat: [], prev: null, tab: 'strategy', filter: '',
    saving: { plan: false, session: false }, dirty: { plan: false, session: false }, timers: {},
    busy: false, usage: null, sideOpen: false,
  };

  // ------------------------------------------------------------------ helpers
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const toast = (m, t) => (typeof showToast === 'function' ? showToast(esc(m), t || 'success') : alert(m));
  const lines = v => Array.isArray(v) ? v.join('\n') : (v || '');
  const api = (path, method, body) => API._fetch('/treatment' + path, method || 'GET', body === undefined ? null : body);
  const pbase = () => `/patients/${S.patientId}/plans/${S.planId}`;
  const root = () => $('#txp-root');

  function getPath(obj, path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj); }
  function setPath(obj, path, val) {
    const ks = path.split('.'); let o = obj;
    for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; o = o[ks[i]]; }
    o[ks[ks.length - 1]] = val;
  }
  function parseVal(el) {
    const t = el.dataset.type, v = el.type === 'checkbox' ? el.checked : el.value;
    if (t === 'int') return parseInt(v, 10) || 0;
    if (t === 'lines') return String(v).split('\n').map(x => x.trim()).filter(Boolean);
    if (t === 'csv') return String(v).split(',').map(x => x.trim()).filter(Boolean);
    return v;
  }
  function errMsg(e) { return (e && e.message) || 'Something went wrong. Please try again.'; }
  const ic = (n, sz) => (window.DS ? window.DS.icon(n, sz || 18) : '');
  const EMPTY_MAIN = () => (window.DS
    ? `<div class="txp-card txp-welcome">${window.DS.empty({ art: 'plan', title: 'Pick a patient to plan their care', text: 'Choose a patient from the list, or open a completed assessment and tap Generate Treatment Plan. AI drafts stay drafts until you approve them.' })}
        <ol class="txp-howto"><li>${ic('clipboard-check', 16)}<span><b>Assessment</b>Complete it first</span></li><li>${ic('sparkles', 16)}<span><b>AI draft</b>Generate and edit</span></li><li>${ic('circle-check', 16)}<span><b>Approve</b>Lock a version</span></li><li>${ic('file-down', 16)}<span><b>Sessions &amp; PDF</b>Plan visits, export</span></li></ol></div>`
    : '<div class="txp-empty">Choose a patient on the left, or open a completed assessment and tap <b>Generate Treatment Plan</b>.</div>');
  function srcBadge(src) {
    const m = { ai: ['AI draft', 'ai'], doctor: ['Doctor edited', 'dr'], chat: ['Chat change', 'chat'] }[src] || ['', ''];
    return m[0] ? `<span class="txp-badge ${m[1]}">${m[0]}</span>` : '';
  }
  function setBusy(on, text) {
    S.busy = on;
    const o = $('#txp-busy');
    if (!o) return;
    o.style.display = on ? 'flex' : 'none';
    if (text) $('#txp-busy-text').textContent = text;
  }

  // ------------------------------------------------------------------ shell
  function shell() {
    const sec = document.getElementById('treatment-plan');
    if (!sec || $('#txp-root')) return;
    sec.innerHTML = `
      <div id="txp-root" class="txp">
        <div class="txp-top">
          <div class="txp-top-l"><span class="txp-top-ic">${ic('sparkles', 22)}</span><div><h2 class="txp-h1">AI Treatment Planning</h2>
          <div class="txp-sub">Individual plans from the patient's own assessment and your clinic's real equipment. AI output is a draft until you approve it.</div></div></div>
          <div id="txp-usage" class="txp-usage" data-tip="Estimated AI spend and today's limits for this clinic"></div>
        </div>
        <button class="txp-side-toggle" onclick="TreatmentAI.toggleSide()">${ic('users', 18)} Patients and sessions</button>
        <div class="txp-layout">
          <aside id="txp-side" class="txp-side" data-tour="plan-side">${window.DS ? window.DS.skeleton(4, 'card') : ''}</aside>
          <main id="txp-main" class="txp-main">${EMPTY_MAIN()}</main>
        </div>
        <div id="txp-busy" class="txp-busy" style="display:none"><div class="txp-spin"></div><div id="txp-busy-text">Working…</div></div>
        <div id="txp-modal" class="txp-modal" style="display:none"></div>
      </div>`;
  }

  async function loadOverview() {
    try {
      S.overview = await api('/overview');
    } catch (e) {
      $('#txp-side').innerHTML = `<div class="txp-err">${esc(errMsg(e))} <button class="txp-link" onclick="TreatmentAI.refresh()">Retry</button></div>`;
      return;
    }
    renderSide();
    loadUsage();
  }

  async function loadUsage() {
    try {
      const u = await api('/usage'); S.usage = u;
      const el = $('#txp-usage'); if (!el) return;
      el.innerHTML = `<span title="Estimated AI spend this month for this server">AI this month: <b>$${u.estimated_usd.toFixed(3)}</b> of $${u.budget_usd.toFixed(2)} cap</span>`
        + (u.today ? `<span>Today: ${u.today.generations}/${u.today.generation_limit} plans · ${u.today.chats}/${u.today.chat_limit} chats</span>` : '');
    } catch (_) { /* usage is informational */ }
  }

  // Name: every word typed must appear (any order, any case). Phone: digits only, so "+91 98765" finds "9876543210".
  function matches(p, q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const name = (p.full_name || '').toLowerCase();
    const digits = q.replace(/\D/g, '');
    const phone = (p.phone || '').replace(/\D/g, '');
    if (digits.length >= 3 && phone && (phone.includes(digits) || digits.includes(phone.slice(-10)))) return true;
    return words.every(w => name.includes(w));
  }

  // The search box is drawn once and keeps focus and the phone keyboard; only the list below it redraws.
  function renderSide() {
    const side = $('#txp-side'); if (!side || !S.overview) return;
    if (!$('#txp-search', side)) {
      side.innerHTML = `
        <div class="txp-search-wrap" style="position:relative">
          <input id="txp-search" class="txp-input" type="search" inputmode="search" autocomplete="off" enterkeyhint="search"
            placeholder="Search patient by name or phone" aria-label="Search patient by name or phone" oninput="TreatmentAI.search(this.value)">
        </div>
        <div id="txp-search-count" class="txp-muted txp-small" style="margin:6px 2px 0"></div>
        ${S.overview.ai_enabled ? '' : '<div class="txp-warn">AI is switched off on this server. You can still view and edit plans.</div>'}
        <div class="txp-plist" id="txp-plist"></div>`;
      $('#txp-search', side).value = S.filter;
    }
    renderList();
  }

  function renderList() {
    const list = $('#txp-plist'); if (!list || !S.overview) return;
    const q = S.filter.trim();
    const rows = S.overview.patients.filter(p => matches(p, q));
    const count = $('#txp-search-count');
    if (count) count.textContent = q ? `${rows.length} of ${S.overview.patients.length} patients` : `${S.overview.patients.length} patients`;
    list.innerHTML = rows.map(p => `
        <div class="txp-pt ${p.patient_id === S.patientId ? 'on' : ''}">
          <button class="txp-pt-name" onclick="TreatmentAI.openPatient('${p.patient_id}')">${esc(p.full_name)}
            <span>${p.phone ? esc(p.phone) + ' · ' : ''}${p.plans.length ? p.plans.length + ' plan' + (p.plans.length > 1 ? 's' : '') : 'No plan yet'}</span></button>
          ${p.plans.map(pl => `
            <div class="txp-plan-row ${p.patient_id === S.patientId && pl.id === S.planId ? 'on' : ''}">
              <button class="txp-link" onclick="TreatmentAI.openPlan('${p.patient_id}','${pl.id}')">Assessment S${pl.assessment_session} plan · <i>${esc(pl.status === 'approved' ? 'Approved' : pl.status === 'empty' ? 'Not generated' : 'Draft')}</i></button>
              <div class="txp-sess">${(pl.sessions || []).map(s => `
                <button class="txp-sess-chip ${s.status === 'completed' ? 'done' : ''} ${p.patient_id === S.patientId && pl.id === S.planId && s.number === S.sessionNo ? 'on' : ''}"
                  onclick="TreatmentAI.openPlan('${p.patient_id}','${pl.id}',${s.number})">Session ${pad(s.number)}${s.approved ? ' ✓' : ''}</button>`).join('')}</div>
            </div>`).join('')}
        </div>`).join('') || `<div class="txp-muted">${q ? 'No patient matches “' + esc(q) + '”. Try part of the name or the last digits of the phone.' : 'No patients yet. Register a patient first.'}</div>`;
  }

  // ------------------------------------------------------------------ open patient / plan
  async function openPatient(pid) {
    S.patientId = pid; S.planId = null; S.plan = null; S.sessionNo = null; S.session = null;
    S.sideOpen = false; $('#txp-side') && $('#txp-side').classList.remove('open');
    renderSide();
    $('#txp-main').innerHTML = window.DS ? `<div class="txp-card">${window.DS.skeleton(5)}</div>` : '<div class="txp-loading">Loading patient…</div>';
    try {
      S.ctx = await api(`/patients/${pid}/context`);
    } catch (e) {
      $('#txp-main').innerHTML = `<div class="txp-err">${esc(errMsg(e))}</div>`; return;
    }
    const sessions = S.ctx.context.assessment_sessions || [];
    $('#txp-main').innerHTML = `
      ${contextHtml(S.ctx, false)}
      <div class="txp-card"><h3 class="txp-hic">${ic('clipboard-check')} Treatment plans by assessment</h3>
        ${sessions.length ? sessions.map(a => {
          const pl = (S.ctx.plans || []).find(p => p.assessment_session === a.session_number);
          return `<div class="txp-arow"><div><b>Assessment session ${a.session_number}</b> · ${esc(a.date)} · ${a.status === 'completed' ? 'Completed' : 'Draft'}</div>
            ${a.status === 'completed'
              ? `<button class="btn btn-primary" onclick="TreatmentAI.openFromAssessment('${pid}',${a.session_number})">${pl ? 'Open treatment plan' : 'Start treatment planning'}</button>`
              : '<span class="txp-muted">Finish this assessment first</span>'}</div>`;
        }).join('') : '<div class="txp-muted">This patient has no assessment yet. Complete an assessment first.</div>'}
      </div>`;
  }

  async function openFromAssessment(pid, assessmentSession) {
    if (typeof show === 'function') {
      const btn = Array.from(document.querySelectorAll('.nav-btn')).find(b => (b.getAttribute('onclick') || '').includes("'treatment-plan'"));
      show('treatment-plan', btn);
    }
    if (typeof closeViewPanel === 'function') { try { closeViewPanel(); } catch (_) { /* not open */ } }
    shell();
    try {
      const plan = await api(`/patients/${pid}/plans`, 'POST', { assessment_session: assessmentSession });
      if (!S.overview) await loadOverview();
      await openPlan(pid, plan.id);
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  async function openPlan(pid, planId, sessionNo) {
    if (!(await flushAll())) return;
    S.patientId = pid; S.planId = planId;
    S.sideOpen = false; $('#txp-side') && $('#txp-side').classList.remove('open');
    $('#txp-main').innerHTML = '<div class="txp-loading">Loading treatment plan…</div>';
    try {
      const [ctx, data] = await Promise.all([
        S.ctx && S.ctx.context.patient.id === pid ? Promise.resolve(S.ctx) : api(`/patients/${pid}/context`),
        api(pbase()),
      ]);
      S.plan = data.plan; S.sessions = data.sessions; S.docInfo = data.document; S.pdfs = data.pdfs;
      S.ctx = await api(`/patients/${pid}/context?assessment_session=${S.plan.assessment_session}`).catch(() => ctx);
    } catch (e) {
      $('#txp-main').innerHTML = `<div class="txp-err">${esc(errMsg(e))} <button class="txp-link" onclick="TreatmentAI.openPlan('${pid}','${planId}')">Retry</button></div>`;
      return;
    }
    S.sessionNo = sessionNo || (S.sessions.length ? S.sessions[S.sessions.length - 1].number : null);
    renderSide();
    renderMain();
    if (S.sessionNo) await openSession(S.sessionNo, true);
  }

  // ------------------------------------------------------------------ patient context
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
        ${f.red_flags.length ? `<div class="txp-flag red"><b>Red flags: medical review needed before exercise.</b><ul>${f.red_flags.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${f.conflicts.length ? `<div class="txp-flag amber"><b>Conflicting information</b><ul>${f.conflicts.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${f.missing.length ? `<div class="txp-flag grey"><b>Missing information</b> (the AI will not invent it)<ul>${f.missing.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${f.unverified.length ? `<div class="txp-flag grey"><b>Unverified</b><ul>${f.unverified.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      </div>` : '';
    const prev = (c.plans || []).filter(x => !withPlanInfo || x.id !== S.planId);
    return `
      <div class="txp-card txp-ctx">
        <div class="txp-ctx-head"><div><h3>${esc(p.full_name)}</h3>
          <div class="txp-muted">${p.age != null ? p.age + ' y' : 'Age not recorded'} · ${esc(p.gender || 'Gender not recorded')}${p.occupation ? ' · ' + esc(p.occupation) : ''}${a.session_number ? ' · Assessment session ' + a.session_number : ''}</div></div>
          ${a.pain_score != null ? `<div class="txp-pain">Pain <b>${a.pain_score}</b>/10</div>` : ''}</div>
        ${flagBox}
        <details open><summary>Registration and medical history</summary>
          ${row('Date of birth', p.date_of_birth)}${row('Phone', p.phone)}${historyRow(p)}${row('Medications', p.medications)}${row('Registered', (p.registered_at || '').slice(0, 10))}</details>
        <details ${withPlanInfo ? '' : 'open'}><summary>Present complaint, symptoms and pain</summary>
          ${row('Chief complaint', a.chief_complaint)}${row('Onset', a.onset)}${row('Pain', a.pain_score != null ? a.pain_score + '/10' : '')}${row('Pain type', a.pain_types)}${row('Symptoms', a.symptoms)}</details>
        <details><summary>Assessment findings</summary>
          ${row('Posture', a.posture_observation)}${row('Range of motion', fmtRom(a))}${row('Special tests', a.special_tests)}${a.transcript ? row('Voice notes', a.transcript.slice(0, 1200)) : ''}</details>
        <details><summary>Function and mobility</summary>${row('Functional limitations', a.functional_limitations)}</details>
        <details><summary>Goals and expected outcomes</summary>${row('Short-term', g.short_term_goals)}${row('Long-term', g.long_term_goals)}</details>
        <details><summary>Previous plans and sessions</summary>
          ${prev.length ? prev.map(x => `<div class="txp-kv"><span>Assessment S${x.assessment_session}</span><div>${esc(x.status)} · ${(x.sessions || []).length} session(s)</div></div>`).join('') : '<div class="txp-muted">None</div>'}
          ${(c.context.other_assessments || []).length ? `<div class="txp-kv"><span>Other assessments</span><div>${c.context.other_assessments.map(o => 'S' + o.session_number + ': ' + esc((o.chief_complaint || '').slice(0, 60))).join('<br>')}</div></div>` : ''}</details>
        <details><summary>Clinic services, equipment and team</summary>
          ${row('Equipment', cl.equipment.map(e => e.name + (e.quantity > 1 ? ' ×' + e.quantity : '')))}
          ${row('Services', cl.services)}${row('Facilities', cl.facilities)}
          ${row('Session length', cl.session_minutes + ' min' + (cl.session_minutes_from_profile ? '' : ' (default)'))}
          ${row('Physiotherapists', cl.staff_counts.physiotherapists)}${row('Rehab assistants', cl.staff_counts.rehab_assistants)}${row('Treatment rooms', cl.treatment_rooms)}</details>
      </div>`;
  }

  function fmtRom(a) {
    const ex = a.extra || {};
    if (Array.isArray(ex.rom) && ex.rom.length) {
      return ex.rom.filter(r => r.active || r.passive || r.pain).map(r => `${r.joint}: A ${r.active || '-'} / P ${r.passive || '-'}${r.pain ? ' (pain ' + r.pain + ')' : ''}`).join('; ');
    }
    return a.range_of_motion;
  }

  // ------------------------------------------------------------------ main plan view
  function renderMain() {
    const pl = S.plan, c = pl.content, fl = S.ctx.flags;
    const approved = pl.approved_version_no;
    const statusLine = pl.status === 'approved'
      ? `<span class="txp-state ok">Approved · version ${approved}</span>`
      : pl.status === 'draft'
        ? `<span class="txp-state draft">${pl.content_source === 'ai' ? 'AI draft: needs your review' : 'Draft with your edits'}${approved ? ` · last approved: version ${approved}` : ''}</span>`
        : '<span class="txp-state">Not generated yet</span>';
    const gen = pl.last_generation;
    $('#txp-main').innerHTML = `
      ${contextHtml(S.ctx, true)}
      <div class="txp-card txp-gen">
        <div class="txp-row-between"><h3>Treatment plan · Assessment S${pl.assessment_session}</h3>${statusLine}</div>
        ${gen && gen.issues && gen.issues.length ? `<div class="txp-flag amber"><b>Checks on the last AI draft</b><ul>${gen.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        <textarea id="txp-instr" class="txp-input" rows="2" placeholder="Optional instructions for the AI, e.g. 'avoid floor exercises, patient cannot kneel'"></textarea>
        ${fl.red_flags.length ? `<label class="txp-ack"><input type="checkbox" id="txp-ack"> I have reviewed the red flags above and want a conservative draft anyway.</label>` : ''}
        <div class="txp-actions">
          <button class="btn btn-primary txp-big" onclick="TreatmentAI.generate(false)" ${S.overview && !S.overview.ai_enabled ? 'disabled' : ''}>${ic('sparkles')} ${c ? 'Regenerate AI Treatment Plan' : 'Generate AI Treatment Plan'}</button>
          ${c ? '<button class="btn btn-outline" onclick="TreatmentAI.generate(true)" title="Ask again even if nothing changed">Force a fresh draft</button>' : ''}
        </div>
        ${gen && gen.usage ? `<div class="txp-muted txp-small">Last AI draft: ${esc((gen.at || '').replace('T', ' ').slice(0, 16))} UTC · ${gen.usage.input_tokens + gen.usage.output_tokens} tokens · about $${Number(gen.usage.usd || 0).toFixed(4)}</div>` : ''}
      </div>
      ${c ? planEditorHtml() : ''}
      <div id="txp-session-area"></div>
      ${c ? `<div class="txp-card txp-pdf-cta" data-tour="plan-pdf">
        <div><h3>Treatment plan PDF</h3><div class="txp-muted">${approved ? `Made from approved version ${approved}${pl.status !== 'approved' ? ' (your newer edits are not in it until you approve them)' : ''}.` : 'Approve the plan first. The PDF only ever contains the approved version.'}</div></div>
        <button class="btn btn-primary txp-big" onclick="TreatmentAI.openDocument()" ${approved ? '' : 'disabled'}>${ic('file-down')} Generate Treatment Plan PDF</button></div>` : ''}`;
  }

  function planEditorHtml() {
    const tabs = [['strategy', 'Strategy'], ['phases', 'Phases'], ['exercises', 'Exercises'], ['home', 'Home programme'], ['safety', 'Safety'], ['versions', 'Versions']];
    return `
      <div class="txp-card" id="txp-editor">
        <div class="txp-tabs">${tabs.map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" onclick="TreatmentAI.tabTo('${k}')">${l}</button>`).join('')}</div>
        <div id="txp-tab">${tabHtml()}</div>
        <div class="txp-savebar">
          <span id="txp-save-state" class="txp-muted">All changes saved</span>
          <button class="btn btn-outline" onclick="TreatmentAI.savePlan(true)">Save version</button>
          <button class="btn btn-primary" onclick="TreatmentAI.approvePlan()">${ic('circle-check')} Approve plan</button>
        </div>
      </div>`;
  }

  const F = (label, path, val, opts) => {
    opts = opts || {};
    const t = opts.type || '', r = opts.root || 'plan';
    if (opts.area) return `<label class="txp-f ${opts.cls || ''}"><span>${label}</span><textarea class="txp-input" rows="${opts.rows || 2}" data-root="${r}" data-bind="${path}" data-type="${t}">${esc(t === 'lines' ? lines(val) : t === 'csv' ? (val || []).join(', ') : val)}</textarea></label>`;
    if (opts.select) return `<label class="txp-f ${opts.cls || ''}"><span>${label}</span><select class="txp-input" data-root="${r}" data-bind="${path}">${opts.select.map(o => `<option ${o === val ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
    return `<label class="txp-f ${opts.cls || ''}"><span>${label}</span><input class="txp-input" ${t === 'int' ? 'type="number" min="0"' : ''} data-root="${r}" data-bind="${path}" data-type="${t}" value="${esc(t === 'csv' ? (val || []).join(', ') : val)}"></label>`;
  };

  function tabHtml() {
    const c = S.plan.content;
    if (S.tab === 'strategy') {
      const st = c.strategy, r = c.clinical_reasoning;
      return `
        ${F('Summary', 'strategy.summary', st.summary, { area: true, rows: 3 })}
        <div class="txp-grid3">${F('Duration (weeks)', 'strategy.duration_weeks', st.duration_weeks, { type: 'int' })}${F('Sessions per week', 'strategy.sessions_per_week', st.sessions_per_week, { type: 'int' })}${F('Estimated sessions', 'strategy.estimated_sessions', st.estimated_sessions, { type: 'int' })}</div>
        <div class="txp-grid2">
          ${F('Primary goals (one per line)', 'strategy.primary_goals', st.primary_goals, { area: true, type: 'lines' })}
          ${F('Outcome measures', 'strategy.outcome_measures', st.outcome_measures, { area: true, type: 'lines' })}
          ${F('Short-term goals', 'strategy.short_term_goals', st.short_term_goals, { area: true, type: 'lines' })}
          ${F('Long-term goals', 'strategy.long_term_goals', st.long_term_goals, { area: true, type: 'lines' })}
          ${F('Progression criteria', 'strategy.progression_criteria', st.progression_criteria, { area: true, type: 'lines' })}
          ${F('Modification criteria', 'strategy.modification_criteria', st.modification_criteria, { area: true, type: 'lines' })}
          ${F('Discharge criteria', 'strategy.discharge_criteria', st.discharge_criteria, { area: true, type: 'lines' })}
          ${F('Clinical notes', 'doctor_notes', c.doctor_notes, { area: true })}
        </div>
        <details><summary>Clinical reasoning (AI)</summary>
          ${F('Key findings', 'clinical_reasoning.key_findings', r.key_findings, { area: true, type: 'lines' })}
          ${F('Problem list', 'clinical_reasoning.problem_list', r.problem_list, { area: true, type: 'lines' })}
          ${F('Considerations', 'clinical_reasoning.considerations', r.considerations, { area: true, type: 'lines' })}
          ${F('Missing information', 'missing_information', c.missing_information, { area: true, type: 'lines' })}
          ${F('Evidence notes (no invented citations)', 'evidence_notes', c.evidence_notes, { area: true, type: 'lines' })}
        </details>`;
    }
    if (S.tab === 'phases') {
      return (c.phases || []).map((p, i) => `
        <div class="txp-sub-card">
          <div class="txp-grid3">${F('Phase', `phases.${i}.name`, p.name)}${F('When', `phases.${i}.weeks`, p.weeks)}${F('Focus', `phases.${i}.focus`, p.focus)}</div>
          <div class="txp-grid2">${F('Goals', `phases.${i}.goals`, p.goals, { area: true, type: 'lines' })}${F('Move on when', `phases.${i}.progression_criteria`, p.progression_criteria, { area: true, type: 'lines' })}</div>
          <div class="txp-muted txp-small">Exercises: ${(p.exercise_ids || []).map(id => esc((c.exercises.find(e => e.id === id) || {}).name || id)).join(', ') || 'none'}</div>
        </div>`).join('') || '<div class="txp-muted">No phases.</div>';
    }
    if (S.tab === 'exercises') {
      return `<div class="txp-muted txp-small">Approve or reject each AI suggestion. Rejected exercises stay in the history but are left out of the approved plan and the PDF.</div>
        ${(c.exercises || []).map((e, i) => exerciseHtml(e, i, 'plan', 'exercises')).join('')}
        <button class="btn btn-outline" onclick="TreatmentAI.addExercise('plan')">+ Add exercise</button>`;
    }
    if (S.tab === 'home') {
      const h = c.home_programme;
      return `
        <div class="txp-muted txp-small">Home exercises: ${(c.exercises || []).filter(e => (h.exercise_ids || []).includes(e.id) || e.setting === 'home').map(e => esc(e.name)).join(', ') || 'none'} (set an exercise's setting to Home or Both to include it)</div>
        ${F('Instructions for the patient', 'home_programme.instructions', h.instructions, { area: true, rows: 3 })}
        <div class="txp-grid2">${F('How often', 'home_programme.frequency', h.frequency)}${F('How long', 'home_programme.duration', h.duration)}</div>
        ${F('Precautions', 'home_programme.precautions', h.precautions, { area: true, type: 'lines' })}`;
    }
    if (S.tab === 'safety') {
      const s = c.safety;
      return `<div class="txp-grid2">
        ${F('Warning signs (stop or modify)', 'safety.warning_signs', s.warning_signs, { area: true, type: 'lines', rows: 4 })}
        ${F('Precautions', 'safety.precautions', s.precautions, { area: true, type: 'lines', rows: 4 })}
        ${F('Contraindications', 'safety.contraindications', s.contraindications, { area: true, type: 'lines' })}
        ${F('Fall prevention', 'safety.fall_prevention', s.fall_prevention, { area: true, type: 'lines' })}
        ${F('Pain monitoring', 'safety.pain_monitoring', s.pain_monitoring, { area: true })}
        ${F('Patient education', 'safety.education', s.education, { area: true, type: 'lines' })}</div>`;
    }
    return '<div id="txp-versions" class="txp-muted">Loading versions…</div>';
  }

  function exerciseHtml(e, i, rootName, base) {
    const p = `${base}.${i}`, o = { root: rootName };
    const rej = e.review === 'rejected';
    return `
      <div class="txp-ex ${rej ? 'rejected' : ''} ${e.flags && e.flags.length ? 'flagged' : ''}">
        <div class="txp-ex-head">
          <input class="txp-input txp-ex-name" data-root="${rootName}" data-bind="${p}.name" value="${esc(e.name)}">
          ${srcBadge(e.source)}${e.session_change ? `<span class="txp-badge">${esc(e.session_change)}</span>` : ''}
          <span class="txp-badge ${e.review === 'approved' ? 'ok' : rej ? 'rej' : ''}">${e.review === 'approved' ? 'Approved' : rej ? 'Rejected' : 'Pending review'}</span>
        </div>
        ${e.flags && e.flags.length ? `<div class="txp-flag red small">${e.flags.map(esc).join('<br>')}</div>` : ''}
        ${e.session_note ? `<div class="txp-muted txp-small">${esc(e.session_note)}</div>` : ''}
        <div class="txp-grid4">
          ${F('Sets', p + '.sets', e.sets, { ...o, type: 'int' })}${F('Reps', p + '.reps', e.reps, o)}${F('Hold / duration', p + '.hold_or_duration', e.hold_or_duration, o)}${F('Rest', p + '.rest', e.rest, o)}
          ${F('Frequency', p + '.frequency', e.frequency, o)}${F('Intensity', p + '.intensity', e.intensity, o)}
          ${F('Setting', p + '.setting', e.setting, { ...o, select: ['clinic', 'home', 'both'] })}${F('Equipment (comma separated)', p + '.equipment', e.equipment, { ...o, type: 'csv' })}
        </div>
        <details><summary>Purpose, instructions and variations</summary>
          <div class="txp-grid2">
            ${F('Clinical purpose', p + '.purpose', e.purpose, { ...o, area: true })}${F('Why for this patient', p + '.rationale', e.rationale, { ...o, area: true })}
            ${F('Target muscles / areas', p + '.targets', e.targets, o)}${F('Starting position', p + '.starting_position', e.starting_position, o)}
          </div>
          ${F('Steps (one per line)', p + '.steps', e.steps, { ...o, area: true, type: 'lines', rows: 4 })}
          <div class="txp-grid2">
            ${F('Progression', p + '.progression', e.progression, { ...o, area: true })}${F('Precautions', p + '.precautions', e.precautions, { ...o, area: true })}
            ${F('Easier', p + '.easier', e.easier, { ...o, area: true })}${F('Harder', p + '.harder', e.harder, { ...o, area: true })}
          </div>
        </details>
        <div class="txp-ex-actions">
          <button class="txp-link" onclick="TreatmentAI.review('${rootName}','${base}',${i},'approved')">✓ Approve</button>
          <button class="txp-link" onclick="TreatmentAI.review('${rootName}','${base}',${i},'rejected')">✗ Reject</button>
          <button class="txp-link danger" onclick="TreatmentAI.removeExercise('${rootName}','${base}',${i})">Remove</button>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------------ binding + autosave
  function onInput(ev) {
    const el = ev.target;
    if (!el.dataset || !el.dataset.bind) return;
    const r = el.dataset.root;
    if (r === 'plan' && S.plan && S.plan.content) { setPath(S.plan.content, el.dataset.bind, parseVal(el)); markDirty('plan'); }
    else if (r === 'session' && S.session && S.session.content) {
      setPath(S.session.content, el.dataset.bind, parseVal(el)); markDirty('session');
      if (el.dataset.bind.startsWith('blocks')) updateBlockTotal();
    } else if (r === 'doc' && S.doc) { setPath(S.doc.document, el.dataset.bind, parseVal(el)); S.doc.dirty = true; }
  }

  function markDirty(kind) {
    S.dirty[kind] = true;
    const st = $(kind === 'plan' ? '#txp-save-state' : '#txs-save-state'); if (st) st.textContent = 'Unsaved changes…';
    clearTimeout(S.timers[kind]);
    S.timers[kind] = setTimeout(() => (kind === 'plan' ? savePlan(false) : saveSession(false)), 1800);
  }

  async function savePlan(snapshot) {
    clearTimeout(S.timers.plan);
    if (!S.plan || !S.plan.content) return true;
    if (S.saving.plan) { S.dirty.plan = true; return false; }
    if (!S.dirty.plan && !snapshot) return true;
    S.saving.plan = true; S.dirty.plan = false;
    const st = $('#txp-save-state'); if (st) st.textContent = 'Saving…';
    try {
      const r = await api(pbase(), 'PUT', { version: S.plan.version, content: S.plan.content, snapshot: !!snapshot });
      S.plan = r.plan;
      if (st) st.textContent = snapshot ? `Saved as version ${S.plan.current_version_no}` : 'All changes saved';
      if (r.issues && r.issues.length && snapshot) toast('Saved. Check: ' + r.issues[0], 'warning');
      if (snapshot) { renderMain(); if (S.sessionNo) renderSession(); }
      return true;
    } catch (e) {
      S.dirty.plan = true;
      if (st) st.textContent = e.status === 409 ? 'Someone else changed this plan. Reload to continue.' : 'Not saved: ' + errMsg(e);
      if (e.status === 409) conflict();
      return false;
    } finally {
      S.saving.plan = false;
      if (S.dirty.plan && !snapshot) S.timers.plan = setTimeout(() => savePlan(false), 1500);
    }
  }

  function conflict() {
    modal(`<h3>This record changed</h3><p>Someone else saved a newer version while you were editing. Your unsaved change could not be stored.</p>
      <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.reload()">Reload latest</button></div>`);
  }

  async function flushAll() {
    let ok = true;
    if (S.dirty.plan) ok = (await savePlan(false)) && ok;
    if (S.dirty.session) ok = (await saveSession(false)) && ok;
    if (!ok) return confirm('Some changes could not be saved. Leave anyway?');
    return true;
  }

  // ------------------------------------------------------------------ generation
  async function generate(force) {
    if (S.busy) return;
    if (!(await flushAll())) return;
    const ack = $('#txp-ack');
    const body = { force: !!force, doctor_instructions: ($('#txp-instr') || {}).value || '', acknowledge_flags: !!(ack && ack.checked) };
    if (S.plan.content && S.plan.status === 'approved' && !confirm('The current plan is approved. A new AI draft will become the editable plan; the approved version stays in the history and in the PDF until you approve again. Continue?')) return;
    setBusy(true, 'The AI is reading the assessment and your clinic resources… (usually 20-90 seconds)');
    try {
      const r = await api(pbase() + '/generate', 'POST', body);
      if (r.reused) toast('Nothing changed since the last draft, so it was reused (no AI cost). Use "Force a fresh draft" for a new one.', 'warning');
      else toast('AI draft ready. Review every exercise before approving.');
      S.tab = 'strategy';
      await openPlan(S.patientId, S.planId, 1);
      loadUsage(); refreshOverviewSoon();
    } catch (e) {
      const d = e.detail || {};
      if (d.code === 'red_flags') toast('Red flags found. Review them and tick the box to continue.', 'error');
      else modal(`<h3>AI plan not generated</h3><p>${esc(errMsg(e))}</p><div class="txp-actions">
        <button class="btn btn-primary" onclick="TreatmentAI.closeModal();TreatmentAI.generate(${!!force})">Try again</button>
        <button class="btn btn-outline" onclick="TreatmentAI.closeModal()">Close</button></div>`);
    } finally { setBusy(false); }
  }

  async function approvePlan() {
    if (!(await savePlan(false))) return;
    try {
      const r = await api(pbase() + '/approve', 'POST', { version: S.plan.version });
      S.plan = r.plan; toast(`Plan approved (version ${S.plan.approved_version_no}).`);
      renderMain(); if (S.sessionNo) renderSession(); refreshOverviewSoon();
    } catch (e) {
      const d = e.detail || {};
      if (d.issues) modal(`<h3>Not approved yet</h3><p>${esc(d.message)}</p><ul>${d.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.closeModal();TreatmentAI.tabTo('exercises')">Go to exercises</button></div>`);
      else if (e.status === 409) conflict();
      else toast(errMsg(e), 'error');
    }
  }

  function review(rootName, base, i, val) {
    const obj = rootName === 'plan' ? S.plan.content : S.session.content;
    const e = getPath(obj, base)[i]; e.review = val;
    markDirty(rootName === 'plan' ? 'plan' : 'session');
    rootName === 'plan' ? rerenderTab() : renderSession();
  }

  function addExercise(rootName) {
    const obj = rootName === 'plan' ? S.plan.content : S.session.content;
    const ids = new Set((obj.exercises || []).map(e => e.id));
    let n = (obj.exercises || []).length + 1; while (ids.has('ex' + n)) n++;
    obj.exercises.push({ id: 'ex' + n, name: 'New exercise', purpose: '', targets: '', setting: 'clinic', phase: 1, starting_position: '', steps: [], sets: 2, reps: '10', hold_or_duration: '', rest: '30 s', frequency: '', intensity: '', progression: '', equipment: ['None'], precautions: '', easier: '', harder: '', rationale: '', review: 'pending', source: 'doctor', flags: [] });
    markDirty(rootName === 'plan' ? 'plan' : 'session');
    rootName === 'plan' ? rerenderTab() : renderSession();
  }

  function removeExercise(rootName, base, i) {
    if (!confirm('Remove this exercise? It stays in the version history.')) return;
    const obj = rootName === 'plan' ? S.plan.content : S.session.content;
    getPath(obj, base).splice(i, 1);
    markDirty(rootName === 'plan' ? 'plan' : 'session');
    rootName === 'plan' ? rerenderTab() : renderSession();
  }

  function rerenderTab() {
    const t = $('#txp-tab'); if (t) t.innerHTML = tabHtml();
    document.querySelectorAll('#txp-editor .txp-tabs button').forEach(b => b.classList.toggle('on', b.getAttribute('onclick').includes(`'${S.tab}'`)));
    if (S.tab === 'versions') loadVersions();
  }

  async function loadVersions() {
    try {
      const vs = await api(pbase() + '/versions');
      $('#txp-versions').innerHTML = `<table class="txp-table"><tr><th>Version</th><th>Status</th><th>Source</th><th>When</th><th>Note</th><th></th></tr>
        ${vs.map(v => `<tr><td>${v.no}</td><td>${esc(v.status)}</td><td>${srcBadge(v.source)}</td><td>${esc((v.created_at || '').replace('T', ' ').slice(0, 16))}</td><td>${esc(v.note || '')}</td>
        <td><button class="txp-link" onclick="TreatmentAI.restore(${v.no})">Restore as draft</button></td></tr>`).join('')}</table>`;
    } catch (e) { $('#txp-versions').textContent = errMsg(e); }
  }

  async function restore(no) {
    if (!(await savePlan(false))) return;
    if (!confirm(`Bring version ${no} back as the editable draft? Nothing is deleted.`)) return;
    try {
      const r = await api(pbase() + `/versions/${no}/restore`, 'POST', { version: S.plan.version });
      S.plan = r.plan; toast(`Version ${no} restored as a draft.`); S.tab = 'strategy'; renderMain(); if (S.sessionNo) renderSession();
    } catch (e) { e.status === 409 ? conflict() : toast(errMsg(e), 'error'); }
  }

  // ------------------------------------------------------------------ sessions
  async function openSession(no, quiet) {
    if (!quiet && !(await flushAll())) return;
    S.sessionNo = no;
    const area = $('#txp-session-area'); if (!area) return;
    area.innerHTML = '<div class="txp-card txp-loading">Loading session…</div>';
    try {
      const r = await api(pbase() + `/sessions/${no}`);
      S.session = r.session; S.chat = r.chat; S.prev = r.previous; S.sessionVersions = r.versions;
    } catch (e) { area.innerHTML = `<div class="txp-card txp-err">${esc(errMsg(e))}</div>`; return; }
    renderSide(); renderSession();
  }

  function sessionTabsHtml() {
    return `<div class="txp-sess-tabs">${S.sessions.map(s => `<button class="txp-sess-chip ${s.status === 'completed' ? 'done' : ''} ${s.number === S.sessionNo ? 'on' : ''}" onclick="TreatmentAI.openSession(${s.number})">Session ${pad(s.number)}${s.approved_version_no ? ' ✓' : ''}</button>`).join('')}
      ${S.plan.approved_version_no ? '<button class="txp-sess-chip add" onclick="TreatmentAI.newSession()">+ Next session</button>' : ''}</div>`;
  }

  function renderSession() {
    const area = $('#txp-session-area'); if (!area) return;
    if (!S.sessions.length) { area.innerHTML = ''; return; }
    const s = S.session; if (!s) { area.innerHTML = `<div class="txp-card">${sessionTabsHtml()}</div>`; return; }
    const c = s.content, n = s.number, pr = s.progress || {};
    const rec = c && c.recommendation;
    const target = S.ctx.clinic.session_minutes;
    area.innerHTML = `
      <div class="txp-card" id="txs" data-tour="plan-sessions">
        <div class="txp-row-between"><h3>Session ${pad(n)} ${s.date ? '· ' + esc(s.date) : ''}</h3>
          <span class="txp-state ${s.status === 'completed' ? 'ok' : ''}">${s.status === 'completed' ? 'Completed' : 'Planned'}${s.approved_version_no ? ' · plan approved' : c ? ' · plan not approved' : ''}</span></div>
        ${sessionTabsHtml()}
        ${n > 1 && S.prev ? `<div class="txp-flag grey"><b>From previous sessions:</b> rule check suggests <b>${esc(S.prev.baseline_decision)}</b> (${S.prev.baseline_reasons.map(esc).join('; ')})</div>` : ''}
        ${!c ? `<div class="txp-empty">${n === 1 ? 'Generate the AI treatment plan above to plan Session 01.' : `Plan Session ${pad(n)} from what actually happened in earlier sessions.`}</div>
          ${n > 1 ? `<div class="txp-actions"><button class="btn btn-primary txp-big" onclick="TreatmentAI.generateSession()">${ic('sparkles')} Generate Session ${pad(n)} with AI</button>
            <button class="btn btn-outline" onclick="TreatmentAI.blankSession()">Plan it myself</button></div>` : ''}` : `
          ${rec ? `<div class="txp-rec ${rec}"><b>AI recommendation: ${esc(rec)}</b> ${esc(c.recommendation_reason || '')}${c.progress_summary ? `<div class="txp-small">${esc(c.progress_summary)}</div>` : ''}</div>` : ''}
          ${srcBadge(s.content_source)}
          ${F('Session objectives (one per line)', 'objectives', c.objectives, { root: 'session', area: true, type: 'lines' })}
          <h4>Session structure <span id="txs-total" class="txp-muted"></span></h4>
          <table class="txp-table txp-blocks"><tr><th>Activity</th><th>Min</th><th>Details</th><th></th></tr>
            ${(c.blocks || []).map((b, i) => `<tr><td><input class="txp-input" data-root="session" data-bind="blocks.${i}.title" value="${esc(b.title)}"></td>
              <td><input class="txp-input txp-min" type="number" min="0" data-root="session" data-type="int" data-bind="blocks.${i}.minutes" value="${b.minutes}"></td>
              <td><textarea class="txp-input" rows="2" data-root="session" data-bind="blocks.${i}.details">${esc(b.details)}</textarea></td>
              <td><button class="txp-link danger" onclick="TreatmentAI.removeBlock(${i})">✗</button></td></tr>`).join('')}
          </table>
          <button class="txp-link" onclick="TreatmentAI.addBlock()">+ Add activity</button>
          <h4>Exercise prescription for this session</h4>
          ${(c.exercises || []).map((e, i) => exerciseHtml(e, i, 'session', 'exercises')).join('')}
          <button class="btn btn-outline" onclick="TreatmentAI.addExercise('session')">+ Add exercise</button>
          <div class="txp-grid2">
            ${F('Patient education', 'education', c.education, { root: 'session', area: true, type: 'lines' })}
            ${F('Home programme notes', 'home_programme_notes', c.home_programme_notes, { root: 'session', area: true })}
            ${F('Expected outcome', 'expected_outcome', c.expected_outcome, { root: 'session', area: true })}
            ${F('Clinical notes', 'clinical_notes', c.clinical_notes, { root: 'session', area: true })}
          </div>
          <div class="txp-savebar">
            <span id="txs-save-state" class="txp-muted">All changes saved</span>
            ${n > 1 && s.status !== 'completed' ? '<button class="btn btn-outline" onclick="TreatmentAI.generateSession()">Regenerate with AI</button>' : ''}
            <button class="btn btn-outline" onclick="TreatmentAI.saveSession(true)">Save version</button>
            <button class="btn btn-primary" onclick="TreatmentAI.approveSession()">${ic('circle-check')} Approve session plan</button>
          </div>
          <details><summary>Session versions (${(S.sessionVersions || []).length})</summary>
            <table class="txp-table">${(S.sessionVersions || []).map(v => `<tr><td>v${v.no}</td><td>${esc(v.status)}</td><td>${srcBadge(v.source)}</td><td>${esc((v.created_at || '').replace('T', ' ').slice(0, 16))}</td><td>${esc(v.note || '')}</td>
              <td><button class="txp-link" onclick="TreatmentAI.restoreSession(${v.no})">Restore</button></td></tr>`).join('')}</table></details>`}
      </div>
      ${c ? progressHtml(s, pr) : ''}
      ${chatHtml()}`;
    updateBlockTotal(target);
    scrollChat();
  }

  function updateBlockTotal() {
    const el = $('#txs-total'); if (!el || !S.session || !S.session.content) return;
    const tot = (S.session.content.blocks || []).reduce((a, b) => a + (parseInt(b.minutes, 10) || 0), 0);
    const target = S.ctx.clinic.session_minutes;
    S.session.content.total_minutes = target;
    el.innerHTML = tot === target ? `· ${tot} of ${target} min ✓` : `<span class="txp-bad">· ${tot} of ${target} min: adjust to match the appointment</span>`;
  }

  function progressHtml(s, pr) {
    const ex = (s.content.exercises || []).filter(e => e.review !== 'rejected');
    const done = new Set(pr.completed_exercise_ids || []);
    const sel = (id, opts, v) => `<select class="txp-input" id="${id}">${opts.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const pain = [['', '-']].concat([...Array(11).keys()].map(i => [i, i + '/10']));
    return `
      <div class="txp-card" id="txs-progress">
        <h3 class="txp-hic">${ic('notebook-pen')} Session ${pad(s.number)} record: what actually happened</h3>
        <div class="txp-muted txp-small">The next session is planned from this record, never from the plan alone.</div>
        <label class="txp-ack"><input type="checkbox" id="pr-attended" ${pr.attended === false ? '' : 'checked'}> Patient attended</label>
        <div class="txp-checks">${ex.map(e => `<label><input type="checkbox" class="pr-done" value="${esc(e.id)}" ${done.has(e.id) ? 'checked' : ''}> ${esc(e.name)}</label>`).join('')}</div>
        <div class="txp-grid3">
          <label class="txp-f"><span>Pain before</span>${sel('pr-pb', pain, pr.pain_before ?? '')}</label>
          <label class="txp-f"><span>Pain after</span>${sel('pr-pa', pain, pr.pain_after ?? '')}</label>
          <label class="txp-f"><span>Objectives met</span>${sel('pr-om', [['', '-'], ['yes', 'Yes'], ['partly', 'Partly'], ['no', 'No']], pr.objectives_met || '')}</label>
        </div>
        <div class="txp-grid2">
          <label class="txp-f"><span>Patient feedback</span><textarea class="txp-input" id="pr-fb" rows="2">${esc(pr.patient_feedback || '')}</textarea></label>
          <label class="txp-f"><span>Updated findings (ROM, strength, function)</span><textarea class="txp-input" id="pr-fi" rows="2">${esc(pr.findings || '')}</textarea></label>
          <label class="txp-f"><span>Improvements observed</span><textarea class="txp-input" id="pr-im" rows="2">${esc(pr.improvements || '')}</textarea></label>
          <label class="txp-f"><span>Exercises modified</span><textarea class="txp-input" id="pr-mo" rows="2">${esc(pr.modified || '')}</textarea></label>
          <label class="txp-f"><span>Exercises discontinued and why</span><textarea class="txp-input" id="pr-di" rows="2">${esc(pr.discontinued || '')}</textarea></label>
          <label class="txp-f"><span>Adverse events</span><textarea class="txp-input" id="pr-ae" rows="2">${esc(pr.adverse_events || '')}</textarea></label>
        </div>
        <div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.saveProgress(true)">${s.status === 'completed' ? 'Update session record' : 'Mark session completed'}</button>
          ${s.status === 'completed' ? '<button class="btn btn-outline" onclick="TreatmentAI.saveProgress(false)">Reopen session</button><button class="btn btn-outline" onclick="TreatmentAI.bill()">Create invoice</button>' : ''}</div>
      </div>`;
  }

  function chatHtml() {
    const s = S.session; if (!s) return '';
    const quick = ['Why did you recommend these exercises?', 'Suggest an alternative using our available equipment', 'Can we reduce the exercise intensity?', 'What should we focus on in the next session?', 'The patient reports increased pain. How should I reassess?'];
    return `
      <div class="txp-card txp-chat" id="txs-chat" data-tour="plan-chat">
        <h3 class="txp-hic"><span class="txp-bot">${ic('bot', 18)}</span>Session ${pad(s.number)} AI chat</h3>
        <div class="txp-muted txp-small">Knows this patient's record, the plan, earlier sessions and this session. Suggested changes are only applied when you approve them.</div>
        <div class="txp-msgs" id="txs-msgs">${S.chat.length ? S.chat.map(msgHtml).join('') : `<div class="txp-chat-empty">${ic('message-square-text', 22)}<span>No messages yet. Ask a question or tap a suggestion below.</span></div>`}</div>
        <div class="txp-quick">${quick.map(q => `<button class="txp-chip" onclick="TreatmentAI.ask(${esc(JSON.stringify(q))})">${esc(q)}</button>`).join('')}</div>
        <div class="txp-chat-in"><textarea id="txs-q" class="txp-input" rows="2" placeholder="Ask about this patient or session…" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();TreatmentAI.send();}"></textarea>
          <button class="btn btn-primary" id="txs-send" onclick="TreatmentAI.send()">Send</button></div>
      </div>`;
  }

  function msgHtml(m) {
    const prop = m.proposal_status && m.proposal_status !== 'none' ? `
      <div class="txp-prop ${m.proposal_status}"><b>Proposed change:</b> ${esc(m.proposal_summary)}
        <ul>${(m.changes || []).map(ch => `<li>${esc(ch.op.replace('_', ' '))}${ch.exercise_id ? ' ' + esc(ch.exercise_id) : ''}${ch.sets ? ', sets ' + ch.sets : ''}${ch.reps ? ', reps ' + esc(ch.reps) : ''}${ch.intensity ? ', ' + esc(ch.intensity) : ''}${ch.reason ? ': ' + esc(ch.reason) : ''}</li>`).join('')}</ul>
        ${m.proposal_status === 'pending' ? `<button class="btn btn-primary" onclick="TreatmentAI.decide('${m.id}','approve')">Approve change</button> <button class="btn btn-outline" onclick="TreatmentAI.decide('${m.id}','reject')">Reject</button>`
          : `<i>${m.proposal_status === 'approved' ? 'Approved and applied as a new session version' : 'Rejected'}</i>`}
      </div>` : '';
    return `<div class="txp-msg ${m.role}"><div class="txp-bubble">${esc(m.text).replace(/\n/g, '<br>')}</div>${prop}</div>`;
  }
  function scrollChat() { const b = $('#txs-msgs'); if (b) b.scrollTop = b.scrollHeight; }

  async function send(text) {
    const box = $('#txs-q'); const q = (text || (box && box.value) || '').trim();
    if (!q || S.chatBusy) return;
    if (!(await flushAll())) return;
    S.chatBusy = true; const btn = $('#txs-send'); if (btn) { btn.disabled = true; btn.textContent = '…'; }
    const msgs = $('#txs-msgs');
    if (msgs) msgs.insertAdjacentHTML('beforeend', `<div class="txp-msg user pending"><div class="txp-bubble">${esc(q)}</div></div><div class="txp-msg assistant pending"><div class="txp-bubble txp-typing">Thinking…</div></div>`);
    scrollChat();
    try {
      const r = await api(pbase() + `/sessions/${S.sessionNo}/chat`, 'POST', { message: q });
      S.chat = S.chat.concat(r.messages); if (box) box.value = '';
      loadUsage();
    } catch (e) { toast(errMsg(e), 'error'); if (box) box.value = q; }
    finally {
      S.chatBusy = false;
      const area = $('#txs-chat'); if (area) area.outerHTML = chatHtml();
      scrollChat();
    }
  }

  async function decide(id, decision) {
    if (!(await flushAll())) return;
    try {
      const r = await api(pbase() + `/sessions/${S.sessionNo}/chat/${id}/decision`, 'POST', { decision });
      toast(decision === 'approve' ? 'Change applied as a new session version. Approve the session plan when ready.' : 'Proposal rejected.');
      await openSession(S.sessionNo, true);
      if (r.applied && r.applied.length && decision === 'approve') toast(r.applied.join('; '));
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  async function saveSession(snapshot) {
    clearTimeout(S.timers.session);
    if (!S.session || !S.session.content) return true;
    if (S.saving.session) { S.dirty.session = true; return false; }
    if (!S.dirty.session && !snapshot) return true;
    S.saving.session = true; S.dirty.session = false;
    const st = $('#txs-save-state'); if (st) st.textContent = 'Saving…';
    try {
      const r = await api(pbase() + `/sessions/${S.sessionNo}`, 'PUT', { version: S.session.version, content: S.session.content, snapshot: !!snapshot });
      S.session = r.session;
      if (st) st.textContent = snapshot ? 'Saved as a new version' : 'All changes saved';
      if (snapshot) await openSession(S.sessionNo, true);
      return true;
    } catch (e) {
      S.dirty.session = true;
      if (st) st.textContent = e.status === 409 ? 'Someone else changed this session. Reload.' : 'Not saved: ' + errMsg(e);
      if (e.status === 409) conflict();
      return false;
    } finally {
      S.saving.session = false;
      if (S.dirty.session && !snapshot) S.timers.session = setTimeout(() => saveSession(false), 1500);
    }
  }

  async function approveSession() {
    if (!(await saveSession(false))) return;
    try {
      const r = await api(pbase() + `/sessions/${S.sessionNo}/approve`, 'POST', { version: S.session.version });
      S.session = r.session; toast(`Session ${pad(S.sessionNo)} plan approved.`); await reloadSessions(); renderSession(); refreshOverviewSoon();
    } catch (e) {
      const d = e.detail || {};
      if (d.issues) modal(`<h3>Not approved yet</h3><p>${esc(d.message)}</p><ul>${d.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul><div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.closeModal()">OK</button></div>`);
      else if (e.status === 409) conflict(); else toast(errMsg(e), 'error');
    }
  }

  async function saveProgress(completed) {
    if (!(await saveSession(false))) return;
    const g = id => ($('#' + id) || {}).value || '';
    const num = id => g(id) === '' ? null : parseInt(g(id), 10);
    const progress = {
      attended: !!($('#pr-attended') || {}).checked,
      completed_exercise_ids: Array.from(document.querySelectorAll('.pr-done:checked')).map(x => x.value),
      pain_before: num('pr-pb'), pain_after: num('pr-pa'), objectives_met: g('pr-om'),
      patient_feedback: g('pr-fb'), findings: g('pr-fi'), improvements: g('pr-im'), modified: g('pr-mo'),
      discontinued: g('pr-di'), adverse_events: g('pr-ae'),
    };
    try {
      const r = await api(pbase() + `/sessions/${S.sessionNo}/progress`, 'PUT', { version: S.session.version, progress, completed });
      S.session = r.session; toast(completed ? `Session ${pad(S.sessionNo)} recorded as completed.` : 'Session reopened.');
      await reloadSessions(); renderSession(); refreshOverviewSoon();
    } catch (e) { e.status === 409 ? conflict() : toast(errMsg(e), 'error'); }
  }

  async function reloadSessions() {
    const d = await api(pbase()); S.plan = d.plan; S.sessions = d.sessions;
  }

  async function newSession() {
    if (!(await flushAll())) return;
    try {
      const s = await api(pbase() + '/sessions', 'POST', {});
      await reloadSessions(); await openSession(s.number, true); refreshOverviewSoon();
      toast(`Session ${pad(s.number)} added. Record the previous session's outcome first so the AI can plan from it.`);
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  async function generateSession() {
    if (S.busy) return;
    if (!(await flushAll())) return;
    const prevDone = S.sessions.filter(s => s.number < S.sessionNo).every(s => s.status === 'completed');
    if (!prevDone && !confirm('An earlier session has no recorded outcome. The AI will not assume progress and will likely suggest reassessment. Continue?')) return;
    setBusy(true, `Planning Session ${pad(S.sessionNo)} from the recorded progress…`);
    try {
      const r = await api(pbase() + `/sessions/${S.sessionNo}/generate`, 'POST', {});
      if (r.issues && r.issues.length) toast('Check: ' + r.issues[0], 'warning'); else toast('Session plan drafted. Review and approve it.');
      await reloadSessions(); await openSession(S.sessionNo, true); loadUsage();
    } catch (e) {
      modal(`<h3>Session not generated</h3><p>${esc(errMsg(e))}</p><div class="txp-actions"><button class="btn btn-primary" onclick="TreatmentAI.closeModal();TreatmentAI.generateSession()">Try again</button><button class="btn btn-outline" onclick="TreatmentAI.closeModal()">Close</button></div>`);
    } finally { setBusy(false); }
  }

  async function blankSession() {
    const prevS = S.sessions.filter(s => s.number < S.sessionNo).pop();
    let base = null;
    try { base = prevS ? (await api(pbase() + `/sessions/${prevS.number}`)).session.content : null; } catch (_) { /* start empty */ }
    S.session.content = base ? JSON.parse(JSON.stringify(base)) : { objectives: [], total_minutes: S.ctx.clinic.session_minutes, blocks: [], exercises: [], education: [], home_programme_notes: '', expected_outcome: '', recommendation: 'continue', recommendation_reason: '', progress_summary: '', clinical_notes: '' };
    S.session.content.recommendation_reason = 'Planned by the physiotherapist';
    (S.session.content.exercises || []).forEach(e => { e.review = 'pending'; e.source = 'doctor'; });
    S.dirty.session = true; await saveSession(true);
  }

  function addBlock() { S.session.content.blocks.push({ kind: 'therapeutic_exercise', title: 'New activity', minutes: 5, details: '', exercise_ids: [], equipment: [] }); markDirty('session'); renderSession(); }
  function removeBlock(i) { S.session.content.blocks.splice(i, 1); markDirty('session'); renderSession(); }

  async function restoreSession(no) {
    if (!(await saveSession(false))) return;
    try {
      await api(pbase() + `/sessions/${S.sessionNo}/versions/${no}/restore`, 'POST', { version: S.session.version });
      toast(`Session version ${no} restored.`); await openSession(S.sessionNo, true);
    } catch (e) { e.status === 409 ? conflict() : toast(errMsg(e), 'error'); }
  }

  // ------------------------------------------------------------------ document + PDF
  async function openDocument() {
    if (!(await flushAll())) return;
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
        <div class="txp-doc-label">How to do it (one step per line)</div>${L(`${key}.${i}.how`, e.how, 3)}
        <div class="txp-doc-label">Take care</div>${T(`${key}.${i}.precautions`, e.precautions, 2)}
      </div>`).join('');
    modal(`
      <div class="txp-doc-bar"><b>Treatment plan document</b> · approved version ${d.based_on_version}${S.doc.outdated_draft ? ' · <span class="txp-bad">your earlier edits were for an older approved version and were replaced</span>' : ''}
        <span class="txp-spacer"></span>
        <button class="btn btn-outline" onclick="TreatmentAI.saveDoc()">Save changes</button>
        <button class="btn btn-primary" onclick="TreatmentAI.pdf()">⬇ Generate final PDF</button>
        <button class="btn btn-outline" onclick="TreatmentAI.closeDoc()">Close</button></div>
      <div class="txp-doc">
        <div class="txp-doc-head">${T('clinic.name', d.clinic.name)}<div class="txp-doc-small">${esc([d.clinic.address, d.clinic.city, d.clinic.phone, d.clinic.email].filter(Boolean).join(' · '))}</div></div>
        <h2>Physiotherapy Treatment Plan</h2>
        <div class="txp-doc-grid"><div><div class="txp-doc-label">Patient</div>${T('patient.name', d.patient.name)}</div><div><div class="txp-doc-label">Patient ID</div>${esc(d.patient.patient_id)}</div>
          <div><div class="txp-doc-label">Assessment date</div>${T('dates.assessment', d.dates.assessment)}</div><div><div class="txp-doc-label">Plan date</div>${T('dates.plan', d.dates.plan)}</div></div>
        <h3>Clinical summary</h3>${T('summary', d.summary, 3)}${L('findings', d.findings)}
        <h3>Rehabilitation goals</h3><div class="txp-doc-grid"><div><div class="txp-doc-label">Short-term</div>${L('goals.short_term', d.goals.short_term)}</div><div><div class="txp-doc-label">Long-term</div>${L('goals.long_term', d.goals.long_term)}</div></div>
        <h3>Phase-wise plan</h3>${(d.phases || []).map((p, i) => `<div class="txp-doc-ex">${T(`phases.${i}.name`, p.name)} ${T(`phases.${i}.weeks`, p.weeks)}<div class="txp-doc-label">Goals</div>${L(`phases.${i}.goals`, p.goals, 2)}<div class="txp-doc-label">Move on when</div>${L(`phases.${i}.move_on_when`, p.move_on_when, 2)}</div>`).join('')}
        <h3>Exercises in the clinic</h3>${exs('clinic_exercises', d.clinic_exercises)}
        <h3>Home exercise programme</h3>${T('home_programme.instructions', d.home_programme.instructions, 2)}${exs('home_programme.exercises', d.home_programme.exercises)}
        ${(d.sessions || []).map((s, i) => `<h3>${esc(s.title)}</h3>${L(`sessions.${i}.objectives`, s.objectives, 2)}<table class="txp-table">${(s.blocks || []).map((b, j) => `<tr><td>${T(`sessions.${i}.blocks.${j}.title`, b.title)}</td><td>${esc(b.minutes)} min</td><td>${T(`sessions.${i}.blocks.${j}.details`, b.details, 2)}</td></tr>`).join('')}</table>`).join('')}
        <h3>Safety: stop and contact the clinic if</h3>${L('safety.warning_signs', d.safety.warning_signs)}
        <div class="txp-doc-label">Precautions</div>${L('safety.precautions', d.safety.precautions)}
        <div class="txp-doc-label">Pain monitoring</div>${T('safety.pain_monitoring', d.safety.pain_monitoring, 2)}
        <h3>Notes from your physiotherapist</h3>${T('notes', d.notes, 3)}
        <h3>Approval</h3><div class="txp-doc-grid"><div><div class="txp-doc-label">Physiotherapist</div>${T('doctor.name', d.doctor.name)}</div><div><div class="txp-doc-label">Credentials</div>${T('doctor.credentials', d.doctor.credentials)}</div><div><div class="txp-doc-label">Registration no.</div>${T('doctor.registration', d.doctor.registration)}</div></div>
        <div class="txp-doc-sign"><span>Signature</span><span>Date</span></div>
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
    setBusy(true, 'Creating the PDF…');
    try {
      const token = await API.getAccessToken();
      const res = await fetch(`${API_BASE_URL}/treatment${pbase()}/pdf`, { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}, credentials: 'same-origin' });
      if (!res.ok) { const d = await res.json().catch(() => null); throw new Error(API._message(d, res.status)); }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const name = (cd.match(/filename="([^"]+)"/) || [])[1] || 'treatment-plan.pdf';
      if (window.AndroidBridge && typeof window.AndroidBridge.savePdf === 'function') {
        const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
        const out = window.AndroidBridge.savePdf(b64, name);
        toast(out && out.startsWith('saved') ? 'PDF saved to Downloads.' : 'Could not save the PDF on this phone.', out && out.startsWith('saved') ? 'success' : 'error');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        toast('PDF downloaded.');
      }
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  }

  function closeDoc() {
    if (S.doc && S.doc.dirty && !confirm('Close without saving your document changes?')) return;
    closeModal();
  }

  // ------------------------------------------------------------------ modal + misc
  function modal(html, wide) {
    const m = $('#txp-modal'); if (!m) return;
    m.innerHTML = `<div class="txp-modal-box ${wide ? 'wide' : ''}">${html}</div>`;
    m.style.display = 'flex';
  }
  function closeModal() { const m = $('#txp-modal'); if (m) { m.style.display = 'none'; m.innerHTML = ''; } }
  let ovTimer = null;
  function refreshOverviewSoon() { clearTimeout(ovTimer); ovTimer = setTimeout(loadOverview, 400); }

  function init() {
    shell();
    if (!root()) return;
    root().addEventListener('input', onInput);
    root().addEventListener('change', onInput);
    loadOverview();
  }

  window.addEventListener('beforeunload', e => { if (S.dirty.plan || S.dirty.session || (S.doc && S.doc.dirty)) { e.preventDefault(); e.returnValue = ''; } });

  window.TreatmentAI = {
    init, refresh: loadOverview, openPatient, openPlan, openFromAssessment, generate, approvePlan, savePlan,
    tabTo: t => { S.tab = t; rerenderTab(); }, review, addExercise, removeExercise, restore, openSession, newSession,
    generateSession, saveSession, approveSession, saveProgress, blankSession, addBlock, removeBlock, restoreSession,
    send, ask: q => send(q), decide, openDocument, saveDoc, pdf, closeDoc, closeModal,
    search: v => { S.filter = v; renderList(); },
    bill: async () => { if (await flushAll()) window.Billing.forPatient(S.patientId, 'invoice'); },
    toggleSide: () => { S.sideOpen = !S.sideOpen; $('#txp-side').classList.toggle('open', S.sideOpen); },
    reload: () => { closeModal(); S.dirty.plan = S.dirty.session = false; if (S.planId) openPlan(S.patientId, S.planId, S.sessionNo); },
    _state: S,
  };

  // Load the tab's data whenever it is opened
  const origShow = window.show;
  if (typeof origShow === 'function') {
    window.show = function (id, btn) {
      const r = origShow.apply(this, arguments);
      if (id === 'treatment-plan') { if (!root()) init(); else loadOverview(); }
      return r;
    };
  }
})();
