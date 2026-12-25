/* Move Better billing: invoices, payments, price list and billing settings.
 *
 * Flow: pick sessions and charges -> review the draft -> Generate invoice -> email, record payments.
 * Every amount is worked out by the server (POST /api/billing/preview); this file only shows it, in whole paise.
 * Every action that must happen once (new draft, payment, email) carries a request_id made when its form opens, so a
 * double tap or a retry after a lost connection can never bill, charge or email twice.
 */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const E = t => DS.esc(t);
  const I = (n, s) => DS.icon(n, s || 18);
  const toast = (m, type) => DS.toast(E(m), type);
  const api = (path, method, body) => API._fetch('/billing' + path, method || 'GET', body === undefined ? null : body);

  const METHODS = { cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', other: 'Other' };
  const REASONS = { entry_error: 'Entered by mistake', bounced: 'Payment failed or bounced', refunded: 'Refunded to the patient', moved: 'Moved to another invoice' };
  const TAX = { not_set: 'Choose…', exempt: 'Exempt', nil_rated: 'Nil rated', taxable: 'Taxable' };
  const GST = { unregistered: 'Not registered for GST', registered: 'Registered (regular)', composition: 'Registered (composition scheme)' };
  const DOCS = { invoice: 'Invoice', receipt: 'Receipt', credit_note: 'Credit note' };
  const STATUS = { draft: ['Draft', 'info'], unpaid: ['Unpaid', 'err'], partially_paid: ['Partially paid', 'warn'], paid: ['Paid', 'ok'], cancelled: ['Cancelled', 'err'] };
  const EMAIL = { sending: ['Sending', 'info'], sent: ['Sent', 'info'], delivered: ['Delivered', 'ok'], delayed: ['Delayed', 'warn'], bounced: ['Not delivered', 'err'], complained: ['Marked as spam', 'err'], failed: ['Failed', 'err'], unconfirmed: ['Not confirmed', 'warn'] };
  const LOG = { draft_created: 'Draft created', draft_saved: 'Draft saved', issued: 'Invoice generated', payment_recorded: 'Payment recorded', payment_reversed: 'Payment reversed', cancelled: 'Invoice cancelled', email_sent: 'Email sent', email_failed: 'Email failed', email_unconfirmed: 'Email not confirmed', email_delivered: 'Email delivered', email_delayed: 'Email delayed', email_bounced: 'Email not delivered', email_complained: 'Email marked as spam' };
  const FEE = { assessment: 'fee-assessment', session: 'fee-session', year: 'fee-family-year' };   // the standard fees (backend/app/billing/family.py)
  const COVERS = { assessment: 'Assessments only', all: 'Assessments and all sessions' };
  const FILTERS = [['', 'All invoices'], ['draft', 'Drafts'], ['unpaid', 'Unpaid'], ['partially_paid', 'Partially paid'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['cancelled', 'Cancelled']];

  const fresh = () => ({ uid: '', view: 'list', tab: 'invoices', q: '', state: '', set: null, services: null, inv: null, ed: null, patients: null, busy: false });
  let S = fresh();
  let previewTimer = null, previewNo = 0, searchTimer = null, ticket = 0;

  // ------------------------------------------------------------------ money, dates, ids
  function rs(p) {
    return (p < 0 ? '-' : '') + '₹' + (Math.abs(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  /** "1,250.50" -> 125050 paise. Also used for percentages (18 -> 1800). null = not a valid amount. */
  function paise(v) {
    const m = String(v == null ? '' : v).replace(/[₹,\s]/g, '').match(/^(\d{1,8})(?:\.(\d{1,2}))?$/);
    return m ? parseInt(m[1], 10) * 100 + parseInt(((m[2] || '') + '00').slice(0, 2), 10) : null;
  }
  const plain = p => (p ? String(p / 100) : '');
  function day(d) {
    if (!d) return '-';
    const x = new Date(String(d).slice(0, 10) + 'T00:00:00');
    return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  const moment = t => (t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
  function newId() {
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  }
  const pill = (map, key) => `<span class="ds-pill ${(map[key] || ['', 'info'])[1]}">${E((map[key] || [key])[0])}</span>`;
  const canEdit = () => !!(S.set && S.set.can_edit);
  const mode = () => (S.set ? S.set.settings.gst_mode : 'not_set');
  const root = () => $('#billing');
  const btn = (act, label, icon, cls, extra) => `<button type="button" class="ds-btn ${cls || ''}" data-act="${act}" ${extra || ''}>${icon ? I(icon, 16) : ''}<span>${label}</span></button>`;

  // ------------------------------------------------------------------ loading
  function guard() {   // another person signed in on this device: never show the previous person's bills
    const uid = (window.currentUser || {}).id || API._getUid();
    if (S.uid !== uid) { S = fresh(); S.uid = uid; }
  }
  async function basics(force) {
    if (!S.set || force) [S.set, S.services] = await Promise.all([api('/settings'), api('/services')]);
  }
  /** Runs a loader for the current view; a slower, older one never overwrites a newer view. */
  async function load(fn) {
    const mine = ++ticket;
    try {
      await basics();
      const paint = await fn();
      if (mine === ticket) paint();
    } catch (e) {
      if (mine !== ticket) return;
      body(`<div class="card-white">${DS.empty({ icon: 'triangle-alert', title: 'Could not load billing', text: e.message })}<div class="bil-center">${btn('reload', 'Try again', 'refresh-cw', 'ds-btn-soft')}</div></div>`);
    }
  }
  /** Runs an action once: its button is disabled meanwhile, and an error is shown instead of lost. */
  async function run(button, fn, onError) {
    if (S.busy) { if (!button) toast('Still working on the last step. Please try again in a moment.', 'info'); return; }
    S.busy = true;
    if (button) { button.disabled = true; button.classList.add('bil-wait'); }
    try { await fn(); } catch (e) {
      if (!(onError && onError(e))) toast(e.message, 'error');
    } finally {
      S.busy = false;
      if (button && button.isConnected) { button.disabled = false; button.classList.remove('bil-wait'); }
    }
  }
  function body(html) { const el = $('#bil-body'); if (el) el.innerHTML = html; }

  function shell() {
    const el = root(); if (!el || $('#bil-body', el)) return;
    el.innerHTML = '<div id="bil-body"></div><div id="bil-modal" class="bil-modal" hidden></div>';
    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    el.addEventListener('change', onChange);
    el.addEventListener('submit', e => e.preventDefault());
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#bil-modal').hidden) closeModal(); });
  }

  function open() {
    guard(); shell();
    if (S.view === 'edit' && S.ed && $('.bil-editor')) return;   // keep unsaved work when coming back to this screen
    S.view === 'invoice' && S.inv ? openInvoice(S.inv.head.id) : showList(S.tab);
  }

  // ------------------------------------------------------------------ list screen
  function head(title, text, actions) {
    return `<div class="ds-page-head bil-head"><span class="ds-ph-ic">${I('receipt-indian-rupee', 22)}</span><div class="bil-grow"><h2>${title}</h2><p>${text}</p></div>${actions || ''}</div>`;
  }
  function tabs() {
    const t = [['invoices', 'Invoices'], ['payments', 'Payments'], ['family', 'Family plans'], ['services', 'Prices'], ['settings', 'Settings']];
    return `<div class="bil-tabs" role="tablist">${t.map(([k, l]) => `<button type="button" role="tab" aria-selected="${S.tab === k}" class="${S.tab === k ? 'on' : ''}" data-act="tab" data-v="${k}">${l}</button>`).join('')}</div>`;
  }
  function frame(inner) {
    body(head('Billing', 'Invoices, payments and balances for your clinic.', btn('new', 'Create invoice', 'plus', 'ds-btn-primary')) + tabs() + setupNote() + inner);
  }
  function setupNote() {
    if (!S.set || mode() !== 'not_set' || S.tab === 'settings') return '';
    return `<div class="bil-note warn">${I('triangle-alert')}<div><b>Set up billing first</b><p>Choose the clinic's GST status before the first invoice. ${canEdit() ? '' : 'Ask the clinic owner or an admin.'}</p></div>${canEdit() ? btn('tab', 'Open settings', '', 'ds-btn-soft', 'data-v="settings"') : ''}</div>`;
  }
  function showList(tab) {
    S.view = 'list'; S.tab = tab || 'invoices'; S.inv = S.ed = null;
    if (!$('.bil-tabs') || !S.set) body(head('Billing', 'Invoices, payments and balances for your clinic.') + DS.skeleton(4, 'card'));
    else $$('.bil-tabs button').forEach(b => { b.classList.toggle('on', b.dataset.v === S.tab); });
    if (S.tab === 'invoices') return load(async () => {
      const [list, sum] = await Promise.all([fetchInvoices(), api('/summary')]);
      return () => frame(invoicesHtml(list, sum));
    });
    if (S.tab === 'payments') return load(async () => { const p = await api('/payments'); return () => frame(paymentsHtml(p)); });
    if (S.tab === 'family') return load(async () => { const p = await api('/family-plans'); return () => frame(familyListHtml(p)); });
    return load(async () => { await basics(true); return () => { frame(S.tab === 'services' ? servicesHtml() : settingsHtml()); if (S.tab === 'settings') showLogo(); }; });
  }
  const fetchInvoices = () => api(`/invoices?q=${encodeURIComponent(S.q)}&state=${S.state}`);

  function invoicesHtml(list, s) {
    const kpi = (l, v, cls) => `<div class="bil-kpi ${cls || ''}"><span>${l}</span><b>${rs(v)}</b></div>`;
    const count = (l, n) => `<div class="bil-count"><span>${l}</span><b>${n}</b></div>`;
    return `<div class="bil-cols"><div class="bil-main">
        <div class="bil-find"><label class="bil-search">${I('search')}<input type="search" id="bil-q" placeholder="Patient name or invoice number" aria-label="Search invoices" value="${E(S.q)}"></label>
          <select id="bil-state" aria-label="Filter by status">${FILTERS.map(([k, l]) => `<option value="${k}" ${S.state === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div id="bil-list">${listHtml(list)}</div></div>
      <aside class="bil-side"><div class="card-white"><h3>Money received</h3><div class="bil-kpis">${kpi('Today', s.received_today_paise)}${kpi('This week', s.received_week_paise)}${kpi('This month', s.received_month_paise)}${kpi('Outstanding', s.outstanding_paise, 'due')}</div></div>
        <div class="card-white bil-stats"><h3>Invoices</h3>${count('Paid', s.paid)}${count('Partially paid', s.partially_paid)}${count('Unpaid', s.unpaid)}${count('Overdue', s.overdue)}${count('Drafts', s.drafts)}${count('Cancelled', s.cancelled)}</div></aside></div>`;
  }
  function listHtml(list) {
    if (!list.invoices.length) {
      return `<div class="card-white">${S.q || S.state ? DS.empty({ icon: 'search', title: 'No invoices match', text: 'Try another name, number or status.' })
        : DS.empty({ icon: 'receipt-indian-rupee', title: 'No invoices yet', text: 'Create one from a patient\'s completed sessions.' })}</div>`;
    }
    return list.invoices.map(card).join('') + (list.total > list.invoices.length ? `<p class="bil-muted bil-center">Showing the newest ${list.invoices.length} of ${list.total}. Search to find older ones.</p>` : '');
  }
  function overdue(h) { return h.status === 'issued' && h.balance_paise > 0 && S.set && h.due_date < S.set.today; }
  const state = h => (h.status === 'draft' ? 'draft' : h.payment_status);
  function card(h) {
    const id = `data-id="${E(h.id)}"`, due = h.status === 'issued' && h.balance_paise > 0;
    return `<article class="card-white bil-card">
      <div class="bil-row"><div><b class="bil-num">${E(h.number || 'Draft invoice')}</b><div class="bil-pt">${E(h.patient_name)}</div></div><div class="bil-pills">${overdue(h) ? '<span class="ds-pill err">Overdue</span>' : ''}${pill(STATUS, state(h))}</div></div>
      <div class="bil-row bil-facts"><span>${h.status === 'draft' ? 'Not issued' : day(h.invoice_date)}</span><span>Total <b>${rs(h.total_paise)}</b></span>${h.status === 'issued' ? `<span>Balance <b class="${due ? 'bil-due' : ''}">${rs(h.balance_paise)}</b></span>` : ''}</div>
      <div class="bil-acts">${h.status === 'draft' ? btn('view', 'Continue', 'pencil', 'ds-btn-soft', id) : `${due ? btn('pay-card', 'Payment', 'indian-rupee', 'ds-btn-soft', id) : ''}${btn('view', 'View', 'file-text', '', id)}${btn('pdf', 'PDF', 'file-down', '', `data-path="/invoices/${E(h.id)}/pdf"`)}`}</div></article>`;
  }

  function paymentsHtml(rows) {
    if (!rows.length) return `<div class="card-white">${DS.empty({ icon: 'indian-rupee', title: 'No payments yet', text: 'Payments you record on invoices are listed here.' })}</div>`;
    return `<div class="card-white bil-list">${rows.map(p => `<div class="bil-item ${p.status}"><div class="bil-grow"><b>${rs(p.amount_paise)}</b> <span>${E(METHODS[p.method])}${p.reference ? ' · ' + E(p.reference) : ''}</span>
      <small>${E(p.patient_name)} · ${E(p.invoice_number)} · ${E(p.receipt_number)} · ${day(p.paid_on)}</small></div>${p.status === 'reversed' ? '<span class="ds-pill err">Reversed</span>' : ''}${btn('view', 'Invoice', '', '', `data-id="${E(p.invoice_id)}"`)}</div>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------ yearly family plans
  const service = id => (S.services || []).find(s => s.id === id && s.active);
  function familyListHtml(plans) {
    const fee = service(FEE.year);
    return `<div class="card-white"><div class="bil-row"><div><h3>Yearly family plans</h3><p class="bil-muted">${fee ? `${rs(fee.rate_paise)} for 12 months. ` : ''}Any family member on the plan can use it. The first to end is on top.</p></div>${fee ? btn('new-family', 'New plan', 'plus', 'ds-btn-primary') : ''}</div>
      ${plans.map(p => `<div class="bil-item"><div class="bil-grow"><b>${E(p.holder_name)}</b><small>${p.members.length} ${p.members.length === 1 ? 'person' : 'people'} · ${day(p.starts_on)} to ${day(p.ends_on)} · ${E(COVERS[p.covers])}</small></div>${btn('open-patient', 'Open', '', '', `data-id="${E(p.holder_id)}"`)}</div>`).join('') || DS.empty({ icon: 'users', title: 'No family plans yet', text: 'A plan starts when you generate the invoice for it.' })}</div>`;
  }
  function familyHtml(d) {
    const fee = service(FEE.year), id = E(d.patient.id), plans = d.family_plans;
    if (!plans.some(p => p.running) && !fee) return '';
    const sell = label => (fee ? btn('sell-family', `${label} (${rs(fee.rate_paise)})`, 'plus', 'ds-btn-soft', `data-id="${id}"`) : '');
    return `<div class="card-white" id="bil-family"><h3>Yearly family plan</h3>${plans.filter(p => p.running).map(p => {
      const own = p.holder_id === d.patient.id;
      return `<div class="bil-plan"><p><span class="ds-pill ok">${p.starts_on > S.set.today ? 'Starts later' : 'Active'}</span> <b>${day(p.starts_on)} to ${day(p.ends_on)}</b></p>
        <p class="bil-muted">${E(COVERS[p.covers])}, free for everyone below.${own ? '' : ` Bought by ${E(p.holder_name)}.`}</p>
        ${p.members.map(m => `<div class="bil-item"><div class="bil-grow"><b>${E(m.full_name)}</b><small>${m.id === p.holder_id ? 'Bought the plan' : E(m.phone || 'Family member')}</small></div>${m.id === p.holder_id ? '' : btn('family-off', 'Remove', '', 'ds-btn-ghost', `data-plan="${E(p.id)}" data-id="${E(m.id)}"`)}</div>`).join('')}
        ${btn('family-add', 'Add family member', 'plus', 'ds-btn-soft', `data-plan="${E(p.id)}"`)}</div>`;
    }).join('') || `<p class="bil-muted">One yearly fee for the whole family: ${E(COVERS[fee.covers] || COVERS.assessment).toLowerCase()}, for 12 months.</p>${sell('Start the plan')}`}
      ${plans.some(p => p.running && p.holder_id === d.patient.id) && plans.filter(p => p.running).length === 1 ? sell('Renew') : ''}</div>`;
  }
  const familyPlan = id => S.pat.family_plans.find(p => p.id === id);
  async function saveFamily(plan, members, done) {
    await api(`/family-plans/${plan.id}/members`, 'PUT', { members, version: plan.version });
    closeModal(); toast(done); await openPatient(S.pat.patient.id);
  }
  function familyModal(plan) {
    const on = new Set(plan.members.map(m => m.id));
    modal('Add a family member', `<p class="bil-muted">The person must be registered as a patient first.</p><label class="bil-search">${I('search')}<input type="search" id="fm-q" placeholder="Search by name or phone" aria-label="Search patients" autocomplete="off"></label><div id="fm-list" class="bil-sessions"></div>`);
    const list = () => { if ($('#fm-list')) $('#fm-list').innerHTML = S.patients ? pickHtml($('#fm-q').value, 'family-pick', p => !on.has(p.id), 8) : DS.skeleton(2, 'card'); };
    $('#fm-q').addEventListener('input', list); list();
    S.famPlan = plan;
    API.getPatients().then(p => { S.patients = p; list(); }, e => modalError(e.message));
  }

  // ------------------------------------------------------------------ prices
  function taxLabel(s) { return s.tax_treatment === 'taxable' ? `GST ${s.tax_rate_bp / 100}%` : s.tax_treatment === 'not_set' ? 'GST not chosen' : TAX[s.tax_treatment]; }
  const FEE_IDS = Object.values(FEE), FEE_USE = { [FEE.assessment]: 'Each assessment visit', [FEE.session]: 'Each treatment session', [FEE.year]: '12 months, whole family' };
  function servicesHtml() {
    const fees = S.services.filter(s => FEE_IDS.includes(s.id)), others = S.services.filter(s => !FEE_IDS.includes(s.id));
    const known = new Set(S.services.map(s => s.name.toLowerCase())), ideas = (S.set.clinic.services || []).filter(n => !known.has(n.toLowerCase()));
    return `<div class="card-white" id="bil-fees"><h3>Clinic fees</h3><p class="bil-muted">Filled in by themselves when you bill a visit. You can still change the amount on any invoice.</p>
      ${fees.map(s => `<div class="bil-item ${s.active ? '' : 'off'}"><div class="bil-grow"><b>${E(s.name)}</b><small>${FEE_USE[s.id]}${s.id === FEE.year ? ' · ' + E(COVERS[s.covers] || COVERS.assessment) : ''}${mode() === 'registered' ? ' · ' + E(taxLabel(s)) : ''}${s.active ? '' : ' · Not offered now'}</small></div><b>${s.rate_paise || s.active ? rs(s.rate_paise) : 'Not set'}</b>${canEdit() ? btn('service', 'Edit', '', '', `data-id="${E(s.id)}"`) : ''}</div>`).join('')}</div>
      <div class="card-white"><div class="bil-row"><div><h3>Other services and charges</h3><p class="bil-muted">Anything else you charge for. Changing a price never changes invoices already made.</p></div>${canEdit() ? btn('service', 'Add', 'plus', 'ds-btn-primary') : ''}</div>
      ${others.map(s => `<div class="bil-item ${s.active ? '' : 'off'}"><div class="bil-grow"><b>${E(s.name)}</b><small>${s.kind === 'charge' ? 'Extra charge' : 'Session'}${s.category ? ' · ' + E(s.category) : ''}${s.sac ? ' · SAC/HSN ' + E(s.sac) : ''} · ${E(taxLabel(s))}${s.active ? '' : ' · Not offered now'}</small></div><b>${rs(s.rate_paise)}</b>${canEdit() ? btn('service', 'Edit', '', '', `data-id="${E(s.id)}"`) : ''}</div>`).join('') || DS.empty({ icon: 'indian-rupee', title: 'Nothing else yet', text: canEdit() ? 'Add other treatments, products or a home visit charge.' : 'The clinic owner or an admin can add prices.' })}
      ${canEdit() && ideas.length ? `<div class="bil-ideas"><span class="bil-muted">From your clinic profile:</span>${ideas.map(n => btn('service', E(n), 'plus', '', `data-name="${E(n)}"`)).join('')}</div>` : ''}</div>`;
  }
  const TAX_HINT = 'Physiotherapy treatment by a qualified professional is usually GST exempt (SAC 999314). Wellness or fitness services and products you sell are often taxable. Confirm each one with your accountant.';
  function serviceModal(id, name) {
    const s = S.services.find(x => x.id === id) || { name: name || '', kind: 'service', category: '', sac: '', rate_paise: 0, tax_treatment: 'not_set', tax_rate_bp: 0, active: true };
    const fee = FEE_IDS.includes(id), was = id && (s.rate_paise || s.active);
    modal(id ? 'Edit price' : 'Add a price', `
      ${field('Name', `<input id="sv-name" maxlength="120" value="${E(s.name)}">`)}
      <div class="bil-2">${id === FEE.year ? field('What it covers', select('sv-covers', Object.entries(COVERS), s.covers || 'assessment'), 'For new plans. Plans already sold stay as they are.') : ''}${fee ? '' : field('Type', select('sv-kind', [['service', 'Treatment session'], ['charge', 'Extra charge or product']], s.kind))}${field('Price (₹)', `<input id="sv-rate" inputmode="decimal" value="${was ? plain(s.rate_paise) || '0' : ''}">`)}</div>
      <div class="bil-2">${field('Category', `<input id="sv-cat" maxlength="60" value="${E(s.category)}">`, 'Optional')}${field('SAC or HSN code', `<input id="sv-sac" inputmode="numeric" maxlength="8" value="${E(s.sac)}">`)}</div>
      <div class="bil-2">${field('GST', select('sv-tax', Object.entries(TAX), s.tax_treatment))}<div id="sv-rate-box" ${s.tax_treatment === 'taxable' ? '' : 'hidden'}>${field('GST rate (%)', `<input id="sv-bp" inputmode="decimal" value="${plain(s.tax_rate_bp)}">`)}</div></div>
      <p class="bil-hint">${TAX_HINT}</p>
      ${id ? check('sv-active', 'Offered now', s.active || (fee && !s.version)) : ''}`, 'Save price', b => run(b, async () => {
      const rate = paise($('#sv-rate').value), tax = $('#sv-tax').value, bp = paise($('#sv-bp').value);
      if (!$('#sv-name').value.trim()) return modalError('Enter a name.');
      if (rate === null) return modalError('Enter the price in rupees, for example 700.');
      if (tax === 'taxable' && !bp) return modalError('Enter the GST rate, for example 18.');
      await api('/services' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', { name: $('#sv-name').value, kind: fee ? s.kind : $('#sv-kind').value, covers: $('#sv-covers') ? $('#sv-covers').value : '', category: $('#sv-cat').value, sac: $('#sv-sac').value, rate_paise: rate, tax_treatment: tax, tax_rate_bp: tax === 'taxable' ? bp : 0, active: id ? $('#sv-active').checked : true, version: s.version || null });
      closeModal(); toast('Price saved.'); showList('services');
    }, modalFail));
    $('#sv-tax').addEventListener('change', e => { $('#sv-rate-box').hidden = e.target.value !== 'taxable'; });
  }

  // ------------------------------------------------------------------ settings
  const field = (label, input, hint) => `<label class="bil-f"><span>${label}</span>${input}${hint ? `<small>${hint}</small>` : ''}</label>`;
  const select = (id, opts, v) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${E(k)}" ${k === v ? 'selected' : ''}>${E(l)}</option>`).join('')}</select>`;
  const check = (id, label, on) => `<label class="bil-check"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const states = v => select('st-state', [['', 'Choose…']].concat(Object.entries(S.set.states).sort((a, b) => a[1].localeCompare(b[1]))), v);

  function settingsHtml() {
    const s = S.set.settings, dis = canEdit() ? '' : 'disabled', c = S.set.clinic;
    const code = s.state_code || (Object.entries(S.set.states).find(([, n]) => n.toLowerCase() === (c.state || '').toLowerCase()) || [''])[0];
    const input = (id, v, max, more) => `<input id="${id}" maxlength="${max}" value="${E(v == null ? '' : v)}" ${more || ''}>`;
    const area = (id, v, max, rows) => `<textarea id="${id}" maxlength="${max}" rows="${rows}">${E(v)}</textarea>`;
    return `<fieldset class="bil-set" ${dis}>
      ${canEdit() ? '' : `<div class="bil-note">${I('info')}<div><p>Only the clinic owner or an admin can change these.</p></div></div>`}
      <div class="card-white"><h3>GST</h3>
        <div class="bil-radios">${Object.entries(GST).map(([k, l]) => `<label><input type="radio" name="st-mode" value="${k}" ${s.gst_mode === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
        <p class="bil-hint">Not sure? Ask your accountant. Only a clinic registered under regular GST adds GST to its invoices.</p>
        <div id="st-gst" class="bil-2" ${s.gst_mode === 'registered' || s.gst_mode === 'composition' ? '' : 'hidden'}>${field('GSTIN', input('st-gstin', s.gstin || c.gst_number, 15, 'autocapitalize="characters"'))}</div>
        <div class="bil-2">${field('Clinic\'s state', states(code), 'With a GSTIN, the state comes from it.')}${field('Legal name', input('st-legal', s.legal_name, 150), 'Only if it differs from the clinic name')}</div></div>
      <div class="card-white"><h3>Invoice numbers and terms</h3>
        <div class="bil-3">${field('Invoice prefix', input('st-ip', s.invoice_prefix, 4))}${field('Receipt prefix', input('st-rp', s.receipt_prefix, 4))}${field('Credit note prefix', input('st-cp', s.credit_note_prefix, 4))}</div>
        <div class="bil-2">${field('First invoice number', input('st-first', s.first_invoice_number, 5, 'inputmode="numeric"'), 'Used for the first invoice of a financial year')}${field('Payment due after (days)', input('st-due', s.due_days, 3, 'inputmode="numeric"'), '0 = due the same day')}</div>
        ${check('st-round', 'Round the invoice total to the nearest rupee', s.round_to_rupee)}
        ${field('Terms and conditions', area('st-terms', s.terms, 1500, 3))}${field('Authorised signatory', input('st-sign', s.signatory_name, 100))}</div>
      <div class="card-white"><h3>How patients pay</h3><div class="bil-2">${field('UPI ID', input('st-upi', s.upi_id, 100, 'autocapitalize="none"'))}</div>
        ${field('Bank details', area('st-bank', s.bank_details, 400, 2))}${field('Payment instructions', area('st-pay', s.payment_instructions, 600, 2))}</div>
      <div class="card-white"><h3>Google review</h3><p class="bil-muted">A QR code and this link are added at the end of every PDF and every email to a patient.</p>
        ${field('Google review link', input('st-review', s.review_url, 300, 'type="url" inputmode="url" autocapitalize="none" placeholder="https://"'), 'Leave it empty to add nothing.')}${s.review_url ? `<a class="bil-link" href="${E(s.review_url)}" target="_blank" rel="noopener">Open the link to check it</a>` : ''}</div>
      <div class="card-white"><h3>Logo</h3><div class="bil-logo"><div id="st-logo">${S.set.has_logo ? '' : '<span class="bil-muted">No logo yet</span>'}</div>
        <label class="ds-btn bil-file">${I('images', 16)}<span>Choose picture</span><input type="file" id="st-file" accept="image/png,image/jpeg"></label>${S.set.has_logo ? btn('logo-off', 'Remove', 'trash-2', 'ds-btn-ghost') : ''}</div></div>
      <div class="card-white"><h3>Email</h3>${emailState()}
        <div class="bil-2">${field('Sender name', input('st-sender', s.sender_name, 100, `placeholder="${E(c.name)}"`), 'What patients see as the sender')}${field('Reply-to address', input('st-reply', s.reply_to, 200, 'type="email"'), 'Where patients\' replies go. Empty = the clinic\'s email')}</div></div>
      ${canEdit() ? `<div class="bil-savebar">${btn('save-settings', 'Save settings', 'check', 'ds-btn-primary')}</div>` : ''}</fieldset>`;
  }
  function emailState() {
    const e = S.set.email, note = (cls, icon, t, p) => `<div class="bil-note ${cls}">${I(icon)}<div><b>${t}</b><p>${p}</p></div></div>`;
    if (!e.enabled) return note('', 'info', 'Email is not switched on yet', 'The person who runs this server adds a sender address in Amazon SES first. Until then, download the PDF and share it.');
    if (e.verified === false) return note('warn', 'triangle-alert', 'The sender address is not verified', `Amazon SES has not confirmed ${E(e.from_email)} yet, so emails will fail.`);
    if (e.production === false) return note('warn', 'triangle-alert', 'Test mode', 'Amazon SES only delivers to verified addresses until AWS approves production access.');
    if (e.verified === null) return note('', 'info', `Emails are sent from ${E(e.from_email)}`, 'Its status could not be checked just now.');
    return note('ok', 'circle-check', 'Ready', `Emails are sent from ${E(e.from_email)}.`);
  }
  function saveSettings(b) {
    const v = id => $('#' + id).value.trim(), radio = $('input[name=st-mode]:checked');
    if (!radio) return toast('Choose the clinic\'s GST status.', 'warning');
    const first = parseInt(v('st-first') || '1', 10), due = parseInt(v('st-due') || '0', 10);
    if (!(first > 0) || !(due >= 0)) return toast('Check the first invoice number and the payment days.', 'warning');
    run(b, async () => {
      await api('/settings', 'PUT', { gst_mode: radio.value, gstin: v('st-gstin'), state_code: v('st-state'), legal_name: v('st-legal'), invoice_prefix: v('st-ip'), receipt_prefix: v('st-rp'), credit_note_prefix: v('st-cp'),
        first_invoice_number: first, due_days: due, round_to_rupee: $('#st-round').checked, terms: v('st-terms'), signatory_name: v('st-sign'), upi_id: v('st-upi'), bank_details: v('st-bank'), payment_instructions: v('st-pay'),
        sender_name: v('st-sender'), reply_to: v('st-reply') || null, review_url: v('st-review'), version: S.set.settings.version || null });
      await showList('settings'); toast('Billing settings saved.');
    });
  }
  async function raw(path, method, data) {   // logo and PDFs: not JSON
    const token = await API.getAccessToken();
    const res = await fetch(`${API_BASE_URL}/billing${path}`, { method: method || 'GET', body: data, credentials: 'same-origin', headers: token ? { Authorization: 'Bearer ' + token } : {} })
      .catch(() => { throw new Error('Something went wrong. Please check your connection and try again.'); });
    if (!res.ok) throw new Error(API._message(await res.json().catch(() => null), res.status));
    return res;
  }
  async function showLogo() {
    if (!S.set.has_logo) return;
    try {
      const url = URL.createObjectURL(await (await raw('/logo')).blob()), img = new Image();
      img.alt = 'Clinic logo'; img.onload = () => URL.revokeObjectURL(url); img.src = url;
      const box = $('#st-logo'); if (box) box.replaceChildren(img);
    } catch (_) { /* the rest of the settings still work */ }
  }
  /** Shrinks the picture on the device, so any photo or logo file fits. */
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Please choose a PNG or JPEG picture.')); i.src = url; });
      for (const size of [500, 350, 240, 160]) {
        const k = Math.min(1, size / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        if (blob && blob.size <= 58 * 1024) return blob;
      }
      throw new Error('This picture is too detailed. Please choose a simpler logo.');
    } finally { URL.revokeObjectURL(url); }
  }

  // ------------------------------------------------------------------ patient -> new invoice
  function newInvoice(pickFor) {
    S.view = 'pick'; S.pickFor = pickFor || 'patient'; S.inv = S.ed = null;
    body(head(pickFor ? 'New yearly family plan' : 'Create invoice', pickFor ? 'Choose the patient who buys it. You add the family after the invoice.' : 'Choose the patient.', btn('home', 'Back', 'arrow-left')) + `<div class="card-white"><label class="bil-search">${I('search')}<input type="search" id="bil-pq" placeholder="Search by name or phone" aria-label="Search patients" autocomplete="off"></label><div id="bil-ps">${DS.skeleton(3, 'card')}</div></div>`);
    load(async () => { S.patients = await API.getPatients(); return () => { pickList($('#bil-pq').value); $('#bil-pq').focus(); }; });
  }
  const pickList = q => { $('#bil-ps').innerHTML = pickHtml(q, S.pickFor || 'patient'); };
  function pickHtml(q, action, keep, max) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = (S.patients || []).filter(p => (!keep || keep(p)) && words.every(w => `${p.full_name} ${p.phone || ''}`.toLowerCase().includes(w)));
    return hits.slice(0, max || 30).map(p => `<button type="button" class="bil-item bil-pick" data-act="${action}" data-id="${E(p.id)}"><span class="bil-grow"><b>${E(p.full_name)}</b><small>${E(p.phone || 'No phone number')}</small></span>${I('chevron-right')}</button>`).join('') || DS.empty({ icon: 'search', title: 'No patient found', text: 'Check the spelling, or register the patient first.' });
  }
  /** One patient's bills and balance, with "Create invoice". */
  function openPatient(id) {
    S.view = 'patient'; S.inv = S.ed = null; S.patientId = id;
    body(head('Patient billing', 'Loading…', btn('home', 'All invoices', 'arrow-left')) + DS.skeleton(3, 'card'));
    load(async () => {
      const d = await api('/patients/' + id), todo = d.sessions.filter(s => s.completed && !s.invoice_id).length;
      S.pat = d;
      return () => body(head(E(d.patient.full_name), `Outstanding balance <b class="${d.due_paise ? 'bil-due' : ''}">${rs(d.due_paise)}</b>${todo ? ` · ${todo} completed session${todo === 1 ? '' : 's'} not billed yet` : ''}`,
        btn('home', 'All invoices', 'arrow-left') + btn('patient', 'Create invoice', 'plus', 'ds-btn-primary', `data-id="${E(id)}"`)) + setupNote() + familyHtml(d) + (d.invoices.map(card).join('') || `<div class="card-white">${DS.empty({ icon: 'receipt-indian-rupee', title: 'No invoices for this patient yet' })}</div>`));
    });
  }
  function startDraft(patientId, familyPlan) {
    S.view = 'edit'; S.inv = null; S.ed = null;
    body(head('New invoice', 'Loading the patient\'s sessions…') + DS.skeleton(4, 'card'));
    load(async () => {
      const p = await api('/patients/' + patientId);
      return () => {
        S.ed = { id: '', version: null, requestId: newId(), p, lines: [], discount: { type: 'amount', value: '', reason: '' }, supply: '', name: p.patient.full_name, address: clean(p.patient.address), gstin: '', notes: '', work: null, dirty: false };
        if (familyPlan && service(FEE.year)) { S.ed.lines.push(fromService(service(FEE.year))); S.ed.dirty = true; }
        editor();
      };
    });
  }
  const clean = v => (v === '--' ? '' : v || '');
  function editDraft(d) {
    S.view = 'edit';
    load(async () => {
      const p = await api('/patients/' + d.head.patient_id), disc = d.discount || {};
      return () => {
        S.ed = { id: d.head.id, version: d.head.version, requestId: '', p, replaces: d.head.replaces_number,
          lines: d.lines.map(l => ({ ...l, rate: plain(l.rate_paise) || '0', off: plain(l.discount_paise), bp: plain(l.tax_rate_bp) })),
          discount: { type: disc.type || 'amount', value: plain(disc.value), reason: disc.reason || '' }, supply: d.place_of_supply === S.set.settings.state_code ? '' : d.place_of_supply || '',
          name: d.billing_name, address: d.billing_address, gstin: d.buyer_gstin, notes: d.notes, work: null, dirty: false };
        editor();
      };
    });
  }

  // ------------------------------------------------------------------ draft editor
  /** The standard fee for a visit: the assessment fee, or the session fee (the one agreed in the treatment plan, if any). */
  function visitFee(s) {
    const fee = service(s.assessment ? FEE.assessment : FEE.session), agreed = s.assessment ? 0 : S.ed.p.agreed_fee_paise;
    return fee && agreed ? { ...fee, rate_paise: agreed } : fee;
  }
  function feesLabel() {
    const a = visitFee({ assessment: true }), b = visitFee({ assessment: false });
    return 'Clinic fees: ' + [a && `assessment ${rs(a.rate_paise)}`, b && `session ${rs(b.rate_paise)}${S.ed.p.agreed_fee_paise ? ' (treatment plan)' : ''}`].filter(Boolean).join(', ');
  }
  const sessionPrices = () => S.services.filter(s => s.active && s.kind === 'service');
  function fromService(s, more) {
    return { service_id: s ? s.id : '', description: s ? s.name : '', category: s ? s.category : '', kind: s ? s.kind : 'charge', date: null, session_ref: '', sac: s ? s.sac : '', quantity: 1, rate: s ? plain(s.rate_paise) || '0' : '', off: '', tax_treatment: s ? s.tax_treatment : 'not_set', bp: s ? plain(s.tax_rate_bp) : '', ...more };
  }
  function editor() {
    const ed = S.ed, prices = sessionPrices();
    body(head(ed.id ? 'Edit draft' : 'New invoice', `For <b>${E(ed.p.patient.full_name)}</b>${ed.replaces ? ` · replaces ${E(ed.replaces)}` : ''}`, btn('leave', 'Back', 'arrow-left')) + setupNote() + `
      <form class="bil-editor bil-cols" autocomplete="off"><div class="bil-main">
        <div class="card-white"><h3>Sessions</h3><div id="ed-sessions"></div></div>
        <div class="card-white"><h3>Items on this invoice</h3><div id="ed-lines"></div>
          <div class="bil-add">${S.services.some(s => s.active) ? `<select id="ed-add" aria-label="Add from the price list"><option value="">Add from price list…</option>${S.services.filter(s => s.active).map(s => `<option value="${E(s.id)}">${E(s.name)} (${rs(s.rate_paise)})</option>`).join('')}</select>` : ''}${btn('custom', 'Other charge', 'plus', 'ds-btn-soft')}</div></div>
        <div class="card-white"><h3>Discount on the whole invoice</h3><div class="bil-3">
          ${field('Type', select('ed-dt', [['amount', 'Amount (₹)'], ['percent', 'Percentage (%)']], ed.discount.type))}${field('Discount', `<input id="ed-dv" inputmode="decimal" value="${E(ed.discount.value)}">`)}${field('Reason', `<input id="ed-dr" maxlength="120" value="${E(ed.discount.reason)}">`)}</div></div>
        <details class="card-white bil-more" ${ed.gstin || ed.supply || ed.notes ? 'open' : ''}><summary>Bill-to details and notes</summary>
          <div class="bil-2">${field('Bill to', `<input id="ed-name" maxlength="150" value="${E(ed.name)}">`)}${field('Address', `<input id="ed-address" maxlength="300" value="${E(ed.address)}">`)}</div>
          ${mode() === 'registered' ? `<div class="bil-2">${field('Bill-to GSTIN', `<input id="ed-gstin" maxlength="15" value="${E(ed.gstin)}">`, 'Only if an employer or company pays')}${field('Place of supply', select('ed-supply', [['', 'Same as the clinic']].concat(Object.entries(S.set.states)), ed.supply), 'Usually where the treatment was given')}</div>` : ''}
          ${field('Notes on the invoice', `<textarea id="ed-notes" maxlength="600" rows="2">${E(ed.notes)}</textarea>`)}</details>
      </div><aside class="bil-side"><div class="card-white bil-sticky"><h3>Summary</h3><div id="ed-sum"></div>
        <div class="bil-stack">${btn('review', 'Review invoice', 'arrow-right', 'ds-btn-primary')}${btn('save-draft', 'Save draft', '', '')}</div></div></aside></form>`);
    ed.price = ed.price && prices.some(s => s.id === ed.price) ? ed.price : service(FEE.session) || service(FEE.assessment) ? 'fees' : (prices[0] || {}).id || '';
    sessionsHtml(); linesHtml(); preview(true);
  }
  function sessionsHtml() {
    const ed = S.ed, on = new Set(ed.lines.map(l => l.session_ref).filter(Boolean)), prices = sessionPrices();
    const open = ed.p.sessions.filter(s => !s.invoice_id), billed = ed.p.sessions.length - open.length, todo = open.filter(s => s.completed && !on.has(s.ref));
    $('#ed-sessions').innerHTML = (open.length ? `
      ${prices.length ? field('Price for the sessions you add', select('ed-price', (service(FEE.session) || service(FEE.assessment) ? [['fees', feesLabel()]] : []).concat(prices.map(s => [s.id, `${s.name} (${rs(s.rate_paise)})`])), ed.price)) : `<p class="bil-hint">No session price in your price list yet, so type the rate on each line${canEdit() ? ', or add one under Prices' : ''}.</p>`}
      ${todo.length ? btn('all-sessions', `Add ${todo.length} completed session${todo.length === 1 ? '' : 's'}`, 'check', 'ds-btn-soft') : ''}
      <div class="bil-sessions">${open.slice().reverse().map(s => `<label class="bil-check"><input type="checkbox" data-ref="${E(s.ref)}" ${on.has(s.ref) ? 'checked' : ''}><span><b>${day(s.date)}</b> ${E(s.title)}${s.session_number && !/^(Session \d|Assessment)/.test(s.title) ? ` (session ${E(s.session_number)})` : ''}<small>${s.completed ? 'Completed' : 'Booked, not marked completed'}${s.covered ? ' · <b class="bil-free">Free with the family plan</b>' : ''}</small></span></label>`).join('')}</div>`
      : '<p class="bil-muted">No sessions waiting to be billed. You can still add charges below.</p>') + (billed ? `<p class="bil-muted">${billed} session${billed === 1 ? ' is' : 's are'} already on an invoice.</p>` : '');
  }
  function linesHtml() {
    const ed = S.ed, gst = mode() === 'registered';
    $('#ed-lines').innerHTML = ed.lines.map((l, i) => {
      const f = (k, more) => `data-l="${i}" data-k="${k}" ${more || ''}`;
      return `<div class="bil-line"><div class="bil-line-top"><input ${f('description', 'maxlength="200" placeholder="Description" aria-label="Description"')} value="${E(l.description)}"><button type="button" class="bil-x" data-act="remove" data-i="${i}" aria-label="Remove line ${i + 1}">${I('trash-2')}</button></div>
        <div class="bil-line-f">${l.session_ref ? field('Date', `<input value="${day(l.date)}" disabled>`) : field('Date', `<input type="date" ${f('date')} value="${E(l.date || '')}">`)}${field('Qty', `<input ${f('quantity', 'inputmode="numeric"')} value="${E(l.quantity)}" ${l.session_ref ? 'disabled' : ''}>`)}${field('Rate (₹)', `<input ${f('rate', 'inputmode="decimal"')} value="${E(l.rate)}">`)}${field('Discount (₹)', `<input ${f('off', 'inputmode="decimal"')} value="${E(l.off)}">`)}
          ${gst ? `${field('SAC/HSN', `<input ${f('sac', 'inputmode="numeric" maxlength="8"')} value="${E(l.sac)}">`)}${field('GST', `<select ${f('tax_treatment')}>${Object.entries(TAX).map(([k, t]) => `<option value="${k}" ${k === l.tax_treatment ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}${l.tax_treatment === 'taxable' ? field('GST rate (%)', `<input ${f('bp', 'inputmode="decimal"')} value="${E(l.bp)}">`) : ''}` : ''}</div></div>`;
    }).join('') || '<p class="bil-muted">Tick the sessions above or add a charge.</p>';
  }
  /** The draft as the API wants it, or a sentence about what to fix. */
  function payload() {
    const ed = S.ed, lines = [];
    for (let i = 0; i < ed.lines.length; i++) {
      const l = ed.lines[i], rate = paise(l.rate), off = l.off === '' ? 0 : paise(l.off), bp = l.bp === '' ? 0 : paise(l.bp), qty = Number(l.quantity);
      if (!String(l.description).trim()) return `Item ${i + 1}: enter a description.`;
      if (rate === null) return `Item ${i + 1}: enter the rate in rupees.`;
      if (off === null) return `Item ${i + 1}: check the discount.`;
      if (bp === null) return `Item ${i + 1}: check the GST rate.`;
      if (!Number.isInteger(qty) || qty < 1) return `Item ${i + 1}: check the quantity.`;
      lines.push({ service_id: l.service_id || '', description: l.description, category: l.category || '', kind: l.kind, date: l.date || null, session_ref: l.session_ref || '', sac: l.sac || '', quantity: qty, rate_paise: rate, discount_paise: off, tax_treatment: l.tax_treatment, tax_rate_bp: bp });
    }
    const value = ed.discount.value === '' ? 0 : paise(ed.discount.value);
    if (value === null) return 'Check the discount on the invoice.';
    return { lines, discount: { type: ed.discount.type, value, reason: ed.discount.reason }, place_of_supply: ed.supply, billing_name: ed.name, billing_address: ed.address, buyer_gstin: ed.gstin, notes: ed.notes };
  }
  function preview(now) {
    clearTimeout(previewTimer);
    const mine = ++previewNo;
    previewTimer = setTimeout(async () => {
      const data = payload(), box = $('#ed-sum'); if (!box) return;
      if (typeof data === 'string') { box.innerHTML = `<p class="bil-hint">${E(data)}</p>`; return; }
      if (!data.lines.length) { box.innerHTML = '<p class="bil-muted">Nothing on this invoice yet.</p>'; return; }
      try {
        const w = await api('/preview', 'POST', data);
        if (mine === previewNo && $('#ed-sum')) $('#ed-sum').innerHTML = totalsHtml(w) + blockersHtml(w.blockers);
      } catch (e) { if (mine === previewNo && $('#ed-sum')) $('#ed-sum').innerHTML = `<div class="bil-note err">${I('triangle-alert')}<div><p>${E(e.message)}</p></div></div>`; }
    }, now ? 0 : 350);
  }
  function totalsHtml(w, more) {
    const t = w.totals, row = (l, v, cls) => `<div class="bil-t ${cls || ''}"><span>${l}</span><b>${rs(v)}</b></div>`;
    return `<div class="bil-totals">${row('Subtotal', t.gross_paise)}${t.discount_paise ? row('Discount', -t.discount_paise) : ''}${t.tax_paise ? row('Value after discount', t.taxable_paise) : ''}${t.cgst_paise ? row('CGST', t.cgst_paise) : ''}${t.sgst_paise ? row(E(w.state_tax_name), t.sgst_paise) : ''}${t.igst_paise ? row('IGST', t.igst_paise) : ''}${t.round_off_paise ? row('Round off', t.round_off_paise) : ''}${row('Invoice total', t.total_paise, 'final')}${more || ''}</div>`;
  }
  function blockersHtml(list) {
    if (!list || !list.length) return '';
    return `<div class="bil-note warn">${I('triangle-alert')}<div><b>Before you can generate it</b><ul>${list.map(b => `<li>${E(b.message)}</li>`).join('')}</ul></div></div>`;
  }
  async function saveDraft() {
    const ed = S.ed, data = payload();
    if (typeof data === 'string') { toast(data, 'warning'); return null; }
    if (!data.lines.length) { toast('Add at least one session or charge.', 'warning'); return null; }
    const d = ed.id ? await api('/invoices/' + ed.id, 'PUT', { ...data, version: ed.version }) : await api('/invoices', 'POST', { ...data, patient_id: ed.p.patient.id, request_id: ed.requestId });
    const again = !ed.id && ed.retry;
    ed.id = d.head.id; ed.version = d.head.version;
    if (again) return saveDraft();   // an earlier try may have reached the server with older lines: save what is on screen now
    ed.dirty = false;
    return d;
  }

  // ------------------------------------------------------------------ one invoice: review, then the issued invoice
  function openInvoice(id) {
    S.view = 'invoice';
    if (!S.inv || S.inv.head.id !== id) body(head('Invoice', 'Loading…', btn('home', 'All invoices', 'arrow-left')) + DS.skeleton(4, 'card'));
    return load(async () => { const d = await api('/invoices/' + id); return () => showInvoice(d); });
  }
  function showInvoice(d) {
    S.view = 'invoice'; S.inv = d; S.ed = null;
    const h = d.head, draft = h.status === 'draft', id = E(h.id), due = h.status === 'issued' && h.balance_paise > 0;
    const top = draft ? head('Review the invoice', 'Check every line. Nothing is sent or numbered until you generate it.', btn('home', 'All invoices', 'arrow-left'))
      : head(E(h.number), `${E(d.title)} · ${E(h.patient_name)}`, btn('home', 'All invoices', 'arrow-left'));
    const main = draft ? `
        ${blockersHtml(d.blockers)}
        ${d.patient_now.email && S.set.email.enabled ? check('iv-email', `Email it to ${E(d.patient_now.email)} after generating`, false) : ''}
        ${btn('issue', 'Generate invoice', 'check', 'ds-btn-primary', d.blockers.length ? 'disabled' : '')}${btn('edit', 'Edit', 'pencil')}${btn('pdf', 'Preview PDF', 'file-down', '', `data-path="/invoices/${id}/pdf"`)}${btn('delete', 'Delete draft', 'trash-2', 'ds-btn-ghost')}`
      : h.status === 'cancelled' ? `
        <div class="bil-note err">${I('info')}<div><b>Cancelled</b><p>${E(h.cancel_reason)} Credit note ${E(h.credit_note_number)}.</p></div></div>
        ${btn('correct', 'Make a corrected invoice', 'pencil', 'ds-btn-primary')}${btn('pdf', 'Credit note PDF', 'file-down', '', `data-path="/invoices/${id}/credit-note"`)}${btn('email', 'Email credit note', 'mail', '', 'data-doc="credit_note"')}${btn('pdf', 'Cancelled invoice PDF', 'file-down', '', `data-path="/invoices/${id}/pdf"`)}`
      : `${due ? btn('pay', 'Record payment', 'indian-rupee', 'ds-btn-primary') : ''}${btn('email', 'Send invoice email', 'mail', due ? 'ds-btn-soft' : 'ds-btn-primary', 'data-doc="invoice"')}${btn('pdf', 'Download PDF', 'file-down', '', `data-path="/invoices/${id}/pdf"`)}${canEdit() ? btn('cancel', 'Cancel invoice', 'ban', 'ds-btn-ghost') : ''}`;
    body(top + `<div class="bil-cols bil-invoice"><div class="bil-main">${paper(d)}${draft ? '' : payments(d) + emails(d)}${history(d)}</div>
      <aside class="bil-side"><div class="card-white bil-sticky"><div class="bil-pills">${overdue(h) ? '<span class="ds-pill err">Overdue</span>' : ''}${pill(STATUS, state(h))}</div>
        <div class="bil-big"><span>${draft ? 'Invoice total' : h.status === 'cancelled' ? 'Cancelled total' : 'Balance due'}</span><b class="${due ? 'bil-due' : ''}">${rs(h.status === 'issued' ? h.balance_paise : h.total_paise)}</b></div><div class="bil-stack">${main}</div></div></aside></div>`);
    window.scrollTo(0, 0);
  }
  function paper(d) {
    const h = d.head, s = d.seller, gst = s.gst_mode === 'registered', kv = (k, v) => (v ? `<div><span>${k}</span><b>${E(v)}</b></div>` : '');
    const line = l => {
      const tax = l.cgst_paise + l.sgst_paise + l.igst_paise, off = l.discount_paise + l.invoice_discount_paise;
      const bits = [l.date ? day(l.date) : '', `${l.quantity} × ${rs(l.rate_paise)}`, off ? `discount ${rs(off)}` : '', gst && l.sac ? 'SAC/HSN ' + E(l.sac) : '', gst ? (l.tax_treatment === 'taxable' ? `GST ${l.tax_rate_bp / 100}% ${rs(tax)}` : TAX[l.tax_treatment].toLowerCase()) : ''];
      return `<div class="bil-item"><div class="bil-grow"><b>${E(l.description)}</b><small>${bits.filter(Boolean).join(' · ')}</small></div><b>${rs(l.total_paise)}</b></div>`;
    };
    const paid = h.status === 'issued' ? `<div class="bil-t"><span>Amount paid</span><b>${rs(h.paid_paise)}</b></div><div class="bil-t strong"><span>Balance on this invoice</span><b>${rs(h.balance_paise)}</b></div>` : '';
    const dues = h.status !== 'cancelled' && d.other_dues_paise ? `<div class="bil-t"><span>Earlier unpaid invoices</span><b>${rs(d.other_dues_paise)}</b></div>${h.status === 'issued' ? `<div class="bil-t strong"><span>Total payable</span><b>${rs(d.payable_paise)}</b></div>` : ''}` : '';
    return `<div class="card-white bil-paper"><div class="bil-row"><div><b class="bil-seller">${E(s.name)}</b><small>${E([s.address, s.city, s.state, s.pincode].filter(Boolean).join(', '))}</small>${s.gstin ? `<small>GSTIN ${E(s.gstin)}</small>` : ''}</div><div class="bil-right"><b>${E(d.title)}</b><small>${E(h.number || 'Not numbered yet')}</small></div></div>
      <div class="bil-kv">${kv('Bill to', d.billing_name)}${kv('Address', clean(d.billing_address))}${kv('Bill-to GSTIN', d.buyer_gstin)}${kv('Invoice date', h.invoice_date && day(h.invoice_date))}${kv('Due date', h.due_date && day(h.due_date))}${gst ? kv('Place of supply', S.set.states[d.place_of_supply]) : ''}${kv('Replaces', h.replaces_number)}</div>
      ${d.lines.map(line).join('') || '<p class="bil-muted">No items yet.</p>'}${totalsHtml(d, paid + dues)}${d.notes ? `<p class="bil-hint">${E(d.notes)}</p>` : ''}</div>`;
  }
  function payments(d) {
    const id = E(d.head.id);
    return `<div class="card-white"><h3>Payments</h3>${d.payments.map(p => `<div class="bil-item ${p.status}"><div class="bil-grow"><b>${rs(p.amount_paise)}</b> <span>${E(METHODS[p.method])}${p.reference ? ' · ' + E(p.reference) : ''}</span><small>${day(p.paid_on)} · receipt ${E(p.receipt_number)}${p.note ? ' · ' + E(p.note) : ''}</small>${p.status === 'reversed' ? `<small class="bil-due">Reversed: ${E(REASONS[p.reversal_reason])}. ${E(p.reversal_note)}</small>` : ''}</div>
      <div class="bil-acts">${btn('pdf', 'Receipt', 'file-down', '', `data-path="/invoices/${id}/payments/${E(p.id)}/receipt"`)}${p.status === 'received' ? btn('email', 'Email', 'mail', '', `data-doc="receipt" data-pay="${E(p.id)}"`) + (canEdit() ? btn('reverse', 'Reverse', 'rotate-ccw', 'ds-btn-ghost', `data-pay="${E(p.id)}"`) : '') : ''}</div></div>`).join('') || '<p class="bil-muted">No payments recorded yet.</p>'}</div>`;
  }
  function emails(d) {
    if (!d.emails.length) return '';
    return `<div class="card-white"><h3>Emails</h3>${d.emails.slice().reverse().map(e => `<div class="bil-item"><div class="bil-grow"><b>${DOCS[e.document]} ${E(e.number)}</b><small>To ${E(e.to)} · ${moment(e.created_at)}</small>${e.message ? `<small class="bil-due">${E(e.message)}</small>` : ''}</div>${pill(EMAIL, e.status)}
      <div class="bil-acts">${['failed', 'unconfirmed', 'bounced'].includes(e.status) ? btn('email', 'Try again', 'refresh-cw', 'ds-btn-soft', `data-doc="${E(e.document)}" data-pay="${E(e.payment_id)}"`) : ''}${btn('pdf', 'Sent PDF', 'file-down', '', `data-path="/invoices/${E(d.head.id)}/emails/${E(e.id)}/pdf"`)}</div></div>`).join('')}</div>`;
  }
  function history(d) {
    const about = x => [x.number, x.receipt, x.amount_paise ? rs(x.amount_paise) : '', x.to, x.credit_note, x.reason, x.note].filter(Boolean).join(' · ');
    return `<details class="card-white bil-more"><summary>History</summary>${d.log.slice().reverse().map(l => `<div class="bil-item"><div class="bil-grow"><b>${E(LOG[l.action] || l.action)}</b><small>${E(about(l.details || {}))}</small></div><small>${moment(l.at)}<br>${E(l.actor_email)}</small></div>`).join('')}</details>`;
  }

  function issue(b) {
    const d = S.inv, mail = $('#iv-email') && $('#iv-email').checked;
    run(b, async () => {
      let done = await api(`/invoices/${d.head.id}/issue`, 'POST', { version: d.head.version });
      showInvoice(done);
      toast(`Invoice ${done.head.number} generated.`);
      if (mail) await sendEmail(done, { document: 'invoice', payment_id: '', request_id: newId(), to: done.patient_now.email });
    }, e => { if (['review_again', 'stale_version', 'session_billed', 'session_gone'].includes(e.code)) { toast(e.message, 'warning'); openInvoice(d.head.id); return true; } return false; });
  }

  // ------------------------------------------------------------------ payment, email, reverse, cancel
  function payModal(d) {
    const h = d.head, req = newId();
    let confirmed = false;
    modal('Record a payment', `<p class="bil-muted">${E(h.number)} · ${E(h.patient_name)} · balance ${rs(h.balance_paise)}</p>
      <div class="bil-2">${field('Amount (₹)', `<input id="py-amount" inputmode="decimal" value="${plain(h.balance_paise)}">`, 'Change it for a part payment')}${field('Method', select('py-method', Object.entries(METHODS), 'cash'))}</div>
      <div class="bil-2">${field('Transaction reference', '<input id="py-ref" maxlength="80" autocomplete="off">', 'UTR, card slip or cheque number')}${field('Payment date', `<input type="date" id="py-date" value="${E(S.set.today)}" max="${E(S.set.today)}">`)}</div>
      ${field('Note', '<input id="py-note" maxlength="200">', 'Optional, printed on the receipt')}
      <p class="bil-hint">Record money you have already received. This app does not take payments itself.</p>`, 'Record payment', b => run(b, async () => {
      const amount = paise($('#py-amount').value);
      if (!amount) return modalError('Enter the amount in rupees, for example 700.');
      const r = await api(`/invoices/${h.id}/payments`, 'POST', { request_id: req, amount_paise: amount, method: $('#py-method').value, reference: $('#py-ref').value, paid_on: $('#py-date').value || null, note: $('#py-note').value, confirm_duplicate: confirmed });
      closeModal(); showInvoice(r.invoice); toast(`Payment recorded. Receipt ${r.payment.receipt_number}.`);
    }, e => {
      if (e.code !== 'possible_duplicate') return modalFail(e);
      confirmed = true; modalError(e.message); $('#bil-ok span').textContent = 'Yes, record it too';
      return true;
    }));
    // Any change makes it a new question: ask again before accepting a look-alike payment.
    $('#bil-modal .bil-box').addEventListener('input', () => { if (confirmed) { confirmed = false; $('#bil-ok span').textContent = 'Record payment'; } });
  }

  async function sendEmail(d, req) {
    const r = await api(`/invoices/${d.head.id}/emails`, 'POST', req);
    await openInvoice(d.head.id);
    if (r.status === 'sent' || r.status === 'delivered') toast(`${DOCS[r.document]} emailed to ${r.to}.`); else toast(r.message || 'The email was not sent.', r.status === 'failed' ? 'error' : 'warning');
  }
  function emailModal(d, doc, payId) {
    const p = d.patient_now, pay = d.payments.find(x => x.id === payId), number = doc === 'receipt' ? pay.receipt_number : doc === 'credit_note' ? d.credit_note.number : d.head.number;
    let req = newId();
    if (!S.set.email.enabled) return modal('Email is not set up yet', `<p>This server has no sender address yet. Download the PDF and share it with the patient for now.</p>${canEdit() ? '<p class="bil-hint">The person who runs this server switches email on in Amazon SES. Billing settings show its status.</p>' : ''}`);
    modal(`Email ${DOCS[doc].toLowerCase()} ${E(number)}`, `<p class="bil-muted">The PDF is attached, with the amounts${doc === 'invoice' ? ', the balance and how to pay' : ''} explained in the email.</p>
      ${field('Patient\'s email', `<input id="em-to" type="email" value="${E(p.email)}" autocapitalize="none">`, p.email ? 'From the patient\'s record. Changing it here updates the record.' : 'Not on the patient\'s record yet. It will be saved there.')}
      ${S.set.email.production === false ? '<p class="bil-hint">Test mode: Amazon SES only delivers to verified addresses.</p>' : ''}`, 'Send email', b => run(b, async () => {
      const to = $('#em-to').value.trim();
      if (!V1.EMAIL.test(to)) return modalError('Enter a valid email address.');
      if (to.toLowerCase() !== p.email.toLowerCase()) {
        const saved = await API._fetch('/patients/' + p.id, 'PATCH', { email: to, version: p.version });
        p.email = saved.email; p.version = saved.version;
      }
      await sendEmail(d, { document: doc, payment_id: payId || '', request_id: req, to: p.email });
      closeModal();
    }, modalFail));
  }
  function reverseModal(d, payId) {
    const p = d.payments.find(x => x.id === payId);
    modal('Reverse this payment?', `<p>${rs(p.amount_paise)} by ${E(METHODS[p.method])}, receipt ${E(p.receipt_number)}. The balance goes up again. The payment stays in the history, marked reversed.</p>
      ${field('Reason', select('rv-reason', Object.entries(REASONS), 'entry_error'))}${field('Note', '<input id="rv-note" maxlength="200">')}
      <p class="bil-hint">This does not send money back. Refund the patient yourself.</p>`, 'Reverse payment', b => run(b, async () => {
      if ($('#rv-note').value.trim().length < 3) return modalError('Write a short note.');
      const r = await api(`/invoices/${d.head.id}/payments/${payId}/reverse`, 'POST', { reason: $('#rv-reason').value, note: $('#rv-note').value });
      closeModal(); showInvoice(r.invoice); toast('Payment reversed.');
    }, modalFail));
  }
  function cancelModal(d) {
    if (d.head.paid_paise) return modal('Reverse the payments first', `<p>${E(d.head.number)} has payments of ${rs(d.head.paid_paise)}. Reverse each one (refunded, or moved to the corrected invoice), then cancel the invoice.</p>`);
    modal(`Cancel ${E(d.head.number)}?`, `<p>The invoice keeps its number and stays in your records, marked cancelled, with a credit note. Its sessions can be billed again. This can't be undone.</p>${field('Reason', '<input id="cn-why" maxlength="300">')}`, 'Cancel invoice', b => run(b, async () => {
      if ($('#cn-why').value.trim().length < 3) return modalError('Write the reason. It is printed on the credit note.');
      const r = await api(`/invoices/${d.head.id}/cancel`, 'POST', { reason: $('#cn-why').value, version: d.head.version });
      closeModal(); showInvoice(r); toast(`Invoice cancelled. Credit note ${r.head.credit_note_number}.`);
    }, modalFail), 'Keep it');
  }

  async function download(path) {
    const res = await raw(path), blob = await res.blob();
    const name = ((res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'invoice.pdf';
    if (window.AndroidBridge && typeof window.AndroidBridge.savePdf === 'function') {
      const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
      const ok = String(window.AndroidBridge.savePdf(b64, name) || '').startsWith('saved');
      return toast(ok ? 'PDF saved to Downloads.' : 'Could not save the PDF on this phone.', ok ? 'success' : 'error');
    }
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('PDF downloaded.');
  }

  // ------------------------------------------------------------------ dialog
  let onOk = null, backTo = null;
  function modal(title, html, ok, fn, no) {
    const m = $('#bil-modal'); backTo = document.activeElement;
    m.innerHTML = `<div class="bil-box" role="dialog" aria-modal="true" aria-labelledby="bil-mt"><div class="bil-row"><h3 id="bil-mt">${title}</h3><button type="button" class="bil-x" data-act="close" aria-label="Close">${I('x')}</button></div>${html}<div id="bil-err" class="bil-note err" role="alert" hidden></div>
      <div class="bil-foot">${btn('close', ok ? no || 'Cancel' : 'Close', '', '')}${ok ? `<button type="button" id="bil-ok" class="ds-btn ds-btn-primary" data-act="ok"><span>${ok}</span></button>` : ''}</div></div>`;
    m.hidden = false; onOk = fn;
    const f = $('.bil-box input:not([type=checkbox]), .bil-box select, .bil-foot button', m); if (f) f.focus({ preventScroll: true });
  }
  function closeModal() { const m = $('#bil-modal'); m.hidden = true; m.innerHTML = ''; onOk = null; if (backTo && backTo.isConnected) backTo.focus({ preventScroll: true }); }
  function modalError(text) { const e = $('#bil-err'); if (e) { e.hidden = false; e.textContent = text; } }
  function modalFail(e) { if ($('#bil-err')) { modalError(e.message); return true; } return false; }

  // ------------------------------------------------------------------ events
  const ACTIONS = {
    reload: () => { S.set = null; open(); },
    home: () => showList('invoices'),
    tab: b => showList(b.dataset.v),
    new: () => newInvoice(),
    patient: b => startDraft(b.dataset.id),
    view: b => openInvoice(b.dataset.id),
    'open-patient': b => openPatient(b.dataset.id),
    'new-family': () => newInvoice('sell-family'),
    'sell-family': b => startDraft(b.dataset.id, true),
    'family-add': b => familyModal(familyPlan(b.dataset.plan)),
    'family-pick': b => run(b, () => saveFamily(S.famPlan, S.famPlan.members.map(m => m.id).concat(b.dataset.id), 'Added to the family plan.'), modalFail),
    'family-off': b => {
      const plan = familyPlan(b.dataset.plan), m = plan.members.find(x => x.id === b.dataset.id);
      modal('Remove from the plan?', `<p>${E(m.full_name)} pays the normal fees again from the next bill.</p>`, 'Remove', k => run(k, () => saveFamily(plan, plan.members.map(x => x.id).filter(x => x !== m.id), 'Removed from the family plan.'), modalFail), 'Keep');
    },
    'pay-card': b => run(b, async () => { const d = await api('/invoices/' + b.dataset.id); showInvoice(d); payModal(d); }),
    pdf: b => run(b, () => download(b.dataset.path)),
    service: b => serviceModal(b.dataset.id, b.dataset.name),
    'save-settings': saveSettings,
    'logo-off': b => run(b, async () => { await api('/logo', 'DELETE'); toast('Logo removed.'); S.set.has_logo = false; $('#st-logo').innerHTML = '<span class="bil-muted">No logo yet</span>'; b.remove(); }),
    leave: () => {
      if (!S.ed.dirty) return leaveEditor();
      modal('Leave without saving?', '<p>Your changes to this draft are not saved yet.</p>', 'Leave', () => { closeModal(); leaveEditor(); }, 'Stay');
    },
    remove: b => { S.ed.lines.splice(+b.dataset.i, 1); changed(true); },
    custom: () => { S.ed.lines.push(fromService(null)); changed(true); const x = $$('#ed-lines [data-k=description]').pop(); if (x) x.focus(); },
    'all-sessions': () => { const on = new Set(S.ed.lines.map(l => l.session_ref)); S.ed.p.sessions.filter(s => s.completed && !s.invoice_id && !on.has(s.ref)).forEach(addSession); changed(true); },
    'save-draft': b => run(b, async () => { if (await tracked()) toast('Draft saved.'); }),
    review: b => run(b, async () => { const d = await tracked(); if (d) showInvoice(d); }),
    edit: () => editDraft(S.inv),
    issue,
    delete: () => { const d = S.inv; modal('Delete this draft?', '<p>It has no invoice number yet, so nothing else changes.</p>', 'Delete draft', b => run(b, async () => { await api('/invoices/' + d.head.id, 'DELETE'); closeModal(); toast('Draft deleted.'); showList('invoices'); }, modalFail), 'Keep it'); },
    pay: () => payModal(S.inv),
    email: b => emailModal(S.inv, b.dataset.doc, b.dataset.pay),
    reverse: b => reverseModal(S.inv, b.dataset.pay),
    cancel: () => cancelModal(S.inv),
    correct: b => run(b, async () => { const d = await api(`/invoices/${S.inv.head.id}/correct`, 'POST'); d.head.status === 'draft' ? editDraft(d) : showInvoice(d); }),
    close: closeModal,
    ok: b => { if (onOk) onOk(b); },
  };
  function leaveEditor() { const id = S.ed.id; id ? openInvoice(id) : openPatient(S.ed.p.patient.id); }
  async function tracked() { try { return await saveDraft(); } catch (e) { if (S.ed && !S.ed.id) S.ed.retry = true; throw e; } }
  function onClick(e) {
    if (e.target.id === 'bil-modal') return;   // a tap beside the dialog must not throw away what was typed
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled && ACTIONS[b.dataset.act]) ACTIONS[b.dataset.act](b);
  }
  function addSession(s) {
    const price = s.covered || S.ed.price === 'fees' ? visitFee(s) : S.services.find(x => x.id === S.ed.price);
    const line = fromService(price, { kind: 'service', date: s.date, session_ref: s.ref });
    if (!price) line.description = s.title;
    if (s.covered && price) { line.off = line.rate; line.description += ' (yearly family plan)'; }
    const at = S.ed.lines.findIndex(l => !l.session_ref || l.date > s.date);
    S.ed.lines.splice(at < 0 ? S.ed.lines.length : at, 0, line);
  }
  function changed(redraw) { S.ed.dirty = true; if (redraw) { sessionsHtml(); linesHtml(); } preview(); }
  function onInput(e) {
    const t = e.target;
    if (t.id === 'bil-q') {
      S.q = t.value; clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        const asked = S.q;
        try { const l = await fetchInvoices(); if (asked === S.q && $('#bil-list')) $('#bil-list').innerHTML = listHtml(l); } catch (err) { toast(err.message, 'error'); }
      }, 300);
    } else if (t.id === 'bil-pq') pickList(t.value);
    else if (S.ed && t.dataset.k && t.tagName !== 'SELECT') { S.ed.lines[+t.dataset.l][t.dataset.k] = t.value; changed(); }
    else if (S.ed && t.id.startsWith('ed-') && t.tagName !== 'SELECT') {
      const v = t.value, ed = S.ed;
      if (t.id === 'ed-dv') ed.discount.value = v; else if (t.id === 'ed-dr') ed.discount.reason = v; else if (t.id === 'ed-name') ed.name = v; else if (t.id === 'ed-address') ed.address = v; else if (t.id === 'ed-gstin') ed.gstin = v; else if (t.id === 'ed-notes') ed.notes = v;
      changed();
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.id === 'bil-state') { S.state = t.value; showList('invoices'); }
    else if (t.name === 'st-mode') $('#st-gst').hidden = t.value === 'unregistered';
    else if (t.id === 'st-file') { const f = t.files[0]; t.value = ''; if (f) run(null, async () => { await raw('/logo', 'PUT', await shrink(f)); S.set.has_logo = true; await showLogo(); toast('Logo saved.'); }); }
    else if (!S.ed) return;
    else if (t.dataset.ref) { const s = S.ed.p.sessions.find(x => x.ref === t.dataset.ref); if (t.checked) addSession(s); else S.ed.lines = S.ed.lines.filter(l => l.session_ref !== s.ref); changed(true); }
    else if (t.id === 'ed-price') S.ed.price = t.value;
    else if (t.id === 'ed-add') { const s = S.services.find(x => x.id === t.value); t.value = ''; if (s) { S.ed.lines.push(fromService(s)); changed(true); } }
    else if (t.id === 'ed-dt') { S.ed.discount.type = t.value; changed(); }
    else if (t.id === 'ed-supply') { S.ed.supply = t.value; changed(); }
    else if (t.dataset.k === 'tax_treatment') { S.ed.lines[+t.dataset.l].tax_treatment = t.value; changed(true); }
  }
  window.addEventListener('beforeunload', e => { if (S.ed && S.ed.dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------------ ways in from the rest of the app
  /** Opens Billing on one patient: from the patient panel ('patient') or straight after a session ('invoice'). */
  function forPatient(id, what) {
    guard(); shell();
    S.view = 'opening'; S.ed = null; ticket++;
    opening = true;
    try { if (window.DSShell) window.DSShell.go('billing'); else window.show('billing', null); } finally { opening = false; }
    what === 'invoice' ? startDraft(id) : openPatient(id);
  }
  let opening = false;
  const origShow = window.show;
  if (typeof origShow === 'function') {
    window.show = function (id) {
      const r = origShow.apply(this, arguments);
      if (id === 'billing' && !opening) open();
      return r;
    };
  }
  window.Billing = { open, forPatient, toPaise: paise, rupees: rs };
})();
