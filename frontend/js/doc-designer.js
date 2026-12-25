/* PDF and Invoice Design (More > PDF and Invoice Design): how the clinic's treatment plans, appointment plans, invoices and
 * receipts look.
 *
 * The preview is the real PDF, made by the server from sample records (POST /api/documents/{kind}/preview) and drawn with
 * pdf.js, so it is always what will be printed. The lists of sections, options and placeholders come from the server too: a new
 * section or a new kind of document shows up here without a change in this file.
 * Owner and admins change designs. Everyone else sees the preview and their own signature.
 */
(function () {
  'use strict';
  const $ = (s, r) => (r || root || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || root || document).querySelectorAll(s));
  const E = t => DS.esc(t == null ? '' : String(t));
  const I = (n, s) => DS.icon(n, s || 18);
  const J = v => E(JSON.stringify(v === undefined ? null : v));
  const toast = (m, type) => DS.toast(E(m), type || 'success');
  const api = (path, method, body) => API._fetch('/documents' + path, method || 'GET', body === undefined ? null : body);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const copy = v => JSON.parse(JSON.stringify(v));

  const DOC_ICONS = { treatment: 'clipboard-list', appointment: 'calendar-days', invoice: 'receipt-indian-rupee', receipt: 'indian-rupee' };
  const PLURAL = { treatment: 'treatment plans', appointment: 'appointment plans', invoice: 'invoices', receipt: 'receipts' };
  const SHORT = { treatment: 'Treatment plan', appointment: 'Appointments', invoice: 'Invoice', receipt: 'Receipt' };
  const PLACES = [['row', 'On its own line'], ['beside', 'Next to the section above'], ['under', 'Below, in the same column']];
  const BORDERS = [['', 'Standard'], ['none', 'No border'], ['solid', 'Line around'], ['dashed', 'Dashes around'], ['dotted', 'Dots around'], ['top', 'Line above'], ['bottom', 'Line below'], ['left', 'Line on the left']];
  const SHOW = { doctor: 'Doctor and qualification', address: 'Address', phone: 'Phone', email: 'Email', website: 'Website', gstin: 'GSTIN', registration: 'Registration number' };
  const PARTS = { page: 'Page', look: 'Fonts, colours, header and footer', table: 'Tables', watermark: 'Watermark', language: 'Language', dates: 'Dates', times: 'Times' };

  let root = null, S = null, timer = null, thumbs = new Map(), queue = Promise.resolve(), leaving = false;

  // ------------------------------------------------------------------ what is open
  const doc = () => S.docs[S.kind];
  const spec = () => S.o.kinds.find(k => k.id === S.kind);
  const specOf = id => spec().sections.find(s => s.id === id);
  const chosen = () => { const d = doc(); return d && d.sel ? d.design.sections.find(s => s.id === d.sel) || null : null; };
  const isCustom = s => /^custom-/.test(s.id);
  const nameOf = s => (isCustom(s) ? s.title || s.text.trim().slice(0, 40) || 'Your own text' : (specOf(s.id) || { name: s.id }).name);
  const dirty = d => !!d && JSON.stringify(d.design) !== d.saved;
  const brandDirty = () => !!S.brand && !same(S.brand, S.o.branding);
  const inUse = d => S.o.active[S.kind] === d.tpl.id;
  const colour = name => {
    const look = (doc() && S.view === 'doc' ? doc().design.look : {}), of = k => look[k] || S.brand[k] || S.o.theme[k];
    return { brand: of('primary'), accent: of('accent'), sky: of('secondary'), tint: `color-mix(in srgb, ${of('primary')} 9%, #fff)` }[name] || name;
  };

  function target(ref) {
    const [where, path] = ref.split(':'), keys = path.split('.'), last = keys.pop();
    let o = where === 'd' ? doc().design : where === 's' ? chosen() : S.brand;
    keys.forEach(k => { o = o[k]; });
    return [o, last];
  }
  const get = ref => { const [o, k] = target(ref); return o[k]; };

  /** Every change goes through here: it can be undone, marks the design as not saved, and draws the preview again. */
  function set(ref, value, soft) {
    const [o, k] = target(ref);
    if (same(o[k], value)) return;
    if (ref[0] !== 'b') remember(ref);
    o[k] = value;
    changed(soft);
  }
  function remember(what) {
    const d = doc(), now = Date.now();
    if (!d.last || d.last.what !== what || now - d.last.at > 900) { d.undo.push(JSON.stringify(d.design)); if (d.undo.length > 60) d.undo.shift(); }
    d.redo = []; d.last = { what, at: now };
  }
  function changed(soft) {
    paintBar();
    if (!soft) { paintLeft(); paintRight(); }
    refresh();
  }
  function step(from, to) {
    const d = doc();
    if (!d[from].length) return;
    d[to].push(JSON.stringify(d.design));
    d.design = JSON.parse(d[from].pop()); d.last = null;
    if (d.sel && !chosen()) d.sel = null;
    changed();
  }

  // ------------------------------------------------------------------ controls
  const row = (label, control, hint, cls) => `<div class="dd-f ${cls || ''}"><span class="dd-l">${label}</span>${control}${hint ? `<small>${hint}</small>` : ''}</div>`;
  function pick(ref, label, options, hint) {
    const v = get(ref);
    return `<label class="dd-f"><span class="dd-l">${label}</span><select data-ref="${ref}">${options.map(([id, name]) => `<option value="${J(id)}"${same(id, v) ? ' selected' : ''}>${E(name)}</option>`).join('')}</select>${hint ? `<small>${hint}</small>` : ''}</label>`;
  }
  const list = map => Object.entries(map);
  /** A slider. `auto` = the value it stands at while nothing is chosen. */
  function range(ref, label, min, max, stepBy, unit, auto) {
    const v = get(ref), none = v == null;
    return `<div class="dd-f"><label class="dd-l" for="dd-${ref}">${label}</label><div class="dd-range"><input type="range" id="dd-${ref}" data-ref="${ref}" data-unit="${unit}" min="${min}" max="${max}" step="${stepBy}" value="${none ? auto : v}">
      <output>${none ? 'Auto' : v + unit}</output>${auto === undefined ? '' : `<button type="button" class="dd-mini" data-act="set" data-to="${ref}" data-v="null" aria-label="Automatic: ${label}" title="Automatic" ${none ? 'disabled' : ''}>${I('rotate-ccw', 15)}</button>`}</div></div>`;
  }
  const toggle = (ref, label, hint, on) => `<label class="dd-tog"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" role="switch" data-ref="${ref}" ${(on === undefined ? get(ref) : on) ? 'checked' : ''}><i></i></label>`;
  function choose(ref, label, options) {
    const v = get(ref);
    return row(label, `<div class="dd-seg" role="group" aria-label="${label}">${options.map(([id, name]) => `<button type="button" data-act="set" data-to="${ref}" data-v="${J(id)}" class="${same(id, v) ? 'on' : ''}" aria-pressed="${same(id, v)}">${name}</button>`).join('')}</div>`);
  }
  function colours(ref, label, names) {
    const v = get(ref), own = /^#/.test(v), dot = (id, name) => `<button type="button" class="dd-dot ${v === id ? 'on' : ''}" data-act="set" data-to="${ref}" data-v="${J(id)}" style="--c:${colour(id)}" aria-label="${name}" title="${name}" aria-pressed="${v === id}"></button>`;
    return row(label, `<div class="dd-dots"><button type="button" class="dd-auto ${v ? '' : 'on'}" data-act="set" data-to="${ref}" data-v="&quot;&quot;" aria-pressed="${!v}">Auto</button>
      ${names ? dot('brand', 'Main colour') + dot('accent', 'Accent colour') + dot('sky', 'Second colour') + dot('tint', 'Light main colour') : ''}
      <label class="dd-dot dd-any ${own ? 'on' : ''}" style="--c:${own ? E(v) : 'transparent'}" title="Any colour">${own ? '' : I('plus', 14)}<input type="color" data-ref="${ref}" value="${own ? E(v) : names || ref[0] === 'd' || ref[0] === 'b' ? hex(ref) : '#103F63'}" aria-label="${label}: any colour"></label></div>`);
  }
  const hex = ref => { const k = ref.split('.').pop().replace(/^.*:/, ''), c = S.brand[k] || S.o.theme[k] || S.o.theme.primary; return /^#[0-9a-f]{6}$/i.test(c) ? c : '#103F63'; };
  function words(ref, label, o) {
    const v = get(ref), attrs = `data-ref="${ref}" maxlength="${o.max}" placeholder="${E(o.placeholder || '')}" aria-label="${label}"`;
    return `<div class="dd-f"><span class="dd-l dd-lr">${label}${o.fields ? `<button type="button" class="dd-link" data-act="fields" data-to="${ref}">${I('braces', 14)} Insert field</button>` : ''}</span>${o.area ? `<textarea rows="${o.area}" ${attrs}>${E(v)}</textarea>` : `<input type="text" value="${E(v)}" ${attrs}>`}${o.hint ? `<small>${o.hint}</small>` : ''}</div>`;
  }
  const group = (id, icon, title, html) => `<details class="dd-group" data-group="${id}" ${S.open[id] ? 'open' : ''}><summary>${I(icon, 17)}<span>${title}</span>${I('chevron-down', 16)}</summary><div class="dd-gb">${html}</div></details>`;
  const btn = (act, label, icon, cls, extra) => `<button type="button" class="ds-btn ${cls || ''}" data-act="${act}" ${extra || ''}>${icon ? I(icon, 16) : ''}<span>${label}</span></button>`;
  const note = (text, icon) => `<div class="dd-note">${I(icon || 'info', 17)}<div>${text}</div></div>`;
  const fontList = first => [['', first], ...list(S.o.choices.fonts)];

  // ------------------------------------------------------------------ the frame
  function shell() {
    root.innerHTML = `
      <header class="dd-top"><button type="button" class="dd-x" data-act="close" aria-label="Close">${I('arrow-left', 20)}</button><div class="dd-tt"><b>PDF and Invoice Design</b><small></small></div><div id="dd-main-acts"></div></header>
      <nav class="dd-nav" aria-label="Documents"></nav>
      <div class="dd-bar" hidden></div>
      <div class="dd-body"><aside class="dd-left" aria-label="Sections"></aside>
        <section class="dd-mid" aria-label="Preview"><div class="dd-tools"></div><div class="dd-say" role="status" hidden></div><div class="dd-pages" tabindex="0" aria-label="Preview of the document"></div><button type="button" class="dd-chip" data-act="edit-chosen" hidden></button></section>
        <aside class="dd-right" aria-label="Settings"></aside><div class="dd-page-view" hidden></div></div>
      <nav class="dd-tabs" aria-label="Parts of the designer"></nav>
      <div class="dd-over" hidden></div><div class="dd-dlg" hidden></div>`;
    $('.dd-pages').innerHTML = `<div class="dd-wait"><div class="cp-spin"></div>Loading your designs…</div>`;
  }

  function paint() {
    const v = S.view, page = v === 'templates' || v === 'history' || v === 'files';
    root.dataset.view = v; root.classList.toggle('readonly', !S.o.can_edit);
    root.dataset.sheet = S.sheet || '';
    $('.dd-nav').innerHTML = S.o.kinds.map(k => `<button type="button" data-act="kind" data-id="${k.id}" class="${(v === 'doc' || v === 'templates' || v === 'history') && S.kind === k.id ? 'on' : ''}">${I(DOC_ICONS[k.id] || 'file-text', 16)}<span>${E(SHORT[k.id] || k.name)}</span></button>`).join('') +
      '<i></i>' + (S.o.can_edit ? `<button type="button" data-act="brand" class="${v === 'brand' ? 'on' : ''}">${I('palette', 16)}<span>Branding</span></button>` : '') +
      `<button type="button" data-act="files" class="${v === 'files' ? 'on' : ''}">${I('signature', 16)}<span>${S.o.can_edit ? 'Signature and pictures' : 'My signature'}</span></button>`;
    const on = $('.dd-nav .on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'center' });
    $('.dd-page-view').hidden = !page;
    ['.dd-left', '.dd-mid', '.dd-right'].forEach(s => { $(s).hidden = page; });
    $('.dd-tabs').hidden = page || !S.o.can_edit;
    paintBar(); paintTools(); paintLeft(); paintRight(); paintTabs();
    if (v === 'templates') paintGallery(); if (v === 'history') paintHistory(); if (v === 'files') paintFiles();
  }

  function paintTabs() {
    const tab = (id, label, icon) => `<button type="button" data-act="sheet" data-id="${id}" class="${(S.sheet || '') === id ? 'on' : ''}">${I(icon, 20)}<span>${label}</span></button>`;
    $('.dd-tabs').innerHTML = S.view === 'brand' ? tab('', 'Preview', 'eye') + tab('right', 'Branding', 'palette') : tab('left', 'Sections', 'list-checks') + tab('', 'Preview', 'eye') + tab('right', chosen() ? 'Section' : 'Page and style', 'settings-2');
  }

  function paintBar() {
    const d = doc(), bar = $('.dd-bar'), acts = $('#dd-main-acts'), v = S.view;
    $('.dd-tt small').textContent = v === 'brand' ? 'Shared by all documents' : v === 'files' ? 'Signature, stamp and pictures' : d ? d.tpl.name : '';
    if (v === 'brand') {
      bar.hidden = true;
      acts.innerHTML = btn('brand-apply', 'Apply to all documents', 'layout-template', 'dd-wide') + btn('brand-save', 'Save branding', 'save', 'ds-btn-primary', brandDirty() ? '' : 'disabled');
      return;
    }
    if (v !== 'doc' || !d) { bar.hidden = true; acts.innerHTML = ''; return; }
    const mod = dirty(d), used = inUse(d);
    bar.hidden = false;
    acts.innerHTML = btn('view-pdf', 'Preview PDF', 'eye', 'dd-wide') + (S.o.can_edit ? btn('save', 'Save Changes', 'save', 'ds-btn-primary', mod ? '' : 'disabled') : '');
    const quick = (act, label, icon, off) => `<button type="button" class="dd-ib" data-act="${act}" aria-label="${label}" title="${label}" ${off ? 'disabled' : ''}>${I(icon, 18)}</button>`;
    bar.innerHTML = `<button type="button" class="dd-tpl" data-act="${S.o.can_edit ? 'templates' : 'view-pdf'}">${I('layout-template', 17)}<span><b>${E(d.tpl.name)}</b><small>${S.o.can_edit ? 'Change template' : 'The design your clinic uses'}</small></span>${S.o.can_edit ? I('chevron-right', 16) : ''}</button>
      <span class="ds-pill ${mod ? 'warn' : used ? 'ok' : 'info'}">${mod ? 'Not saved' : used ? 'In use' : 'Not in use'}</span><span class="dd-grow"></span>` +
      (S.o.can_edit ? quick('undo', 'Undo', 'undo-2', !d.undo.length) + quick('redo', 'Redo', 'redo-2', !d.redo.length) +
        (used || mod ? '' : btn('use', 'Set as Default', 'check', 'ds-btn-soft dd-wide')) + quick('more', 'More actions', 'ellipsis') : quick('download', 'Download sample PDF', 'file-down'));
  }

  function paintTools() {
    const t = $('.dd-tools'), d = doc(), pages = S.shown ? S.shown.pages : 0;
    if (!d) { t.innerHTML = ''; return; }
    const b = (act, label, icon, off) => `<button type="button" class="dd-ib" data-act="${act}" aria-label="${label}" title="${label}" ${off ? 'disabled' : ''}>${I(icon, 17)}</button>`;
    t.innerHTML = `<div class="dd-tg">${b('zoom-out', 'Smaller', 'minus', S.zoom <= 0.5)}<button type="button" class="dd-zoom" data-act="zoom-fit" title="Fit to the width">${Math.round(S.zoom * 100)}%</button>${b('zoom-in', 'Larger', 'plus', S.zoom >= 3)}</div>
      <div class="dd-tg">${b('page-prev', 'Previous page', 'chevron-left', S.page <= 1)}<span class="dd-pn">Page ${pages ? S.page : '-'} of ${pages || '-'}</span>${b('page-next', 'Next page', 'chevron-right', S.page >= pages)}</div>` +
      (S.view === 'brand' ? `<select class="dd-which" aria-label="Document in the preview">${S.o.kinds.map(k => `<option value="${k.id}" ${k.id === S.kind ? 'selected' : ''}>${E(k.name)}</option>`).join('')}</select>` :
        S.o.can_edit ? `<div class="dd-seg dd-turn" role="group" aria-label="Paper">${[[false, 'Portrait'], [true, 'Landscape']].map(([v, n]) => `<button type="button" data-act="set" data-to="d:page.landscape" data-v="${v}" class="${d.design.page.landscape === v ? 'on' : ''}" aria-pressed="${d.design.page.landscape === v}">${n}</button>`).join('')}</div>` : '');
  }

  // ------------------------------------------------------------------ left: the sections
  function paintLeft() {
    const el = $('.dd-left'), d = doc();
    if (S.view !== 'doc' || !d || !S.o.can_edit) { el.innerHTML = ''; return; }
    const top = el.scrollTop;
    el.innerHTML = `<div class="dd-h"><h3>Sections</h3><small>Drag to change the order. Tap a section to change how it looks.</small></div><ol class="dd-list">${d.design.sections.map((s, n) => {
      const why = (specOf(s.id) || {}).why;
      return `<li class="${s.on ? '' : 'off'} ${d.sel === s.id ? 'on' : ''}" data-id="${E(s.id)}"><button type="button" class="dd-grip" aria-label="Move ${E(nameOf(s))}. Use the arrow keys." title="Drag to move">${I('grip-vertical', 16)}</button>
        <button type="button" class="dd-name" data-act="select" data-id="${E(s.id)}"><span>${E(nameOf(s))}</span>${s.style.place === 'beside' || s.style.place === 'under' ? `<small>${s.style.place === 'beside' ? 'beside the one above' : 'same column'}</small>` : ''}</button>
        <span class="dd-ud"><button type="button" data-act="move" data-id="${E(s.id)}" data-by="-1" aria-label="Move ${E(nameOf(s))} up" ${n ? '' : 'disabled'}>${I('chevron-up', 14)}</button><button type="button" data-act="move" data-id="${E(s.id)}" data-by="1" aria-label="Move ${E(nameOf(s))} down" ${n < d.design.sections.length - 1 ? '' : 'disabled'}>${I('chevron-down', 14)}</button></span>
        ${why ? `<button type="button" class="dd-eye lock" data-act="why" data-id="${E(s.id)}" aria-label="Always printed: ${E(why)}" title="${E(why)}">${I('lock', 15)}</button>` : `<button type="button" class="dd-eye" data-act="show" data-id="${E(s.id)}" role="switch" aria-checked="${s.on}" aria-label="Print ${E(nameOf(s))}" title="${s.on ? 'Hide' : 'Show'}">${I(s.on ? 'eye' : 'eye-off', 17)}</button>`}</li>`;
    }).join('')}</ol>${btn('add', 'Add your own text', 'plus', 'ds-btn-soft dd-full')}
      <button type="button" class="dd-all ${d.sel ? '' : 'on'}" data-act="select" data-id="">${I('settings-2', 17)}<span>Page and style<small>Paper, header, fonts, colours, tables, watermark, language</small></span>${I('chevron-right', 16)}</button>`;
    el.scrollTop = top;
  }

  function moveTo(id, to) {
    const all = doc().design.sections, from = all.findIndex(s => s.id === id);
    if (from < 0 || to < 0 || to >= all.length || to === from) return;
    remember('order'); doc().last = null;
    all.splice(to, 0, all.splice(from, 1)[0]); S.follow = doc().sel === id;
    // the first section, and one that lost its neighbour, can't stand beside anything
    if (all[0].style.place === 'beside' || all[0].style.place === 'under') all[0].style.place = 'row';
    changed();
  }

  function dragStart(e, grip) {
    if (e.button) return;
    const li = grip.closest('li'), ol = li.parentNode, box = $('.dd-left');
    e.preventDefault(); grip.setPointerCapture(e.pointerId); li.classList.add('drag');
    const y0 = e.clientY; let y = y0, run = true, moved = false;
    const place = () => {
      const over = Array.from(ol.children).find(x => { const r = x.getBoundingClientRect(); return x !== li && y >= r.top && y < r.bottom; });
      if (over) { const r = over.getBoundingClientRect(), before = y < r.top + r.height / 2; if (before ? over.previousSibling !== li : over.nextSibling !== li) ol.insertBefore(li, before ? over : over.nextSibling); }
    };
    const glide = () => {      // near an edge the list rolls on
      if (!run) return;
      const r = box.getBoundingClientRect(), by = !moved ? 0 : y < r.top + 50 ? -9 : y > r.bottom - 50 ? 9 : 0;
      if (by) { box.scrollTop += by; place(); }
      requestAnimationFrame(glide);
    };
    const move = ev => { y = ev.clientY; moved = moved || Math.abs(y - y0) > 6; place(); };
    const end = ev => {
      run = false; ['pointermove', 'pointerup', 'pointercancel'].forEach(n => grip.removeEventListener(n, n === 'pointermove' ? move : end));
      li.classList.remove('drag');
      if (ev.type === 'pointercancel') return paintLeft();
      moveTo(li.dataset.id, Array.from(ol.children).indexOf(li));
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
    glide();
  }

  // ------------------------------------------------------------------ right: settings
  function paintRight() {
    const el = $('.dd-right'), focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
    const was = focus && (focus.dataset.ref || focus.dataset.to), whichV = focus && focus.dataset.v, top = el.scrollTop, before = el.dataset.of;
    const of = S.view === 'brand' ? 'brand' : S.view === 'doc' && doc() && S.o.can_edit ? S.kind + ':' + (doc().sel || '') : '';
    el.innerHTML = !of ? '' : of === 'brand' ? brandPanel() : chosen() ? sectionPanel(chosen()) : documentPanel();
    el.dataset.of = of; el.scrollTop = before === of ? top : 0;
    if (was) { const again = $$(`[data-ref="${was}"], [data-to="${was}"]`, el).find(x => (x.dataset.v || null) === (whichV || null)); if (again) again.focus({ preventScroll: true }); }
    paintTabs(); paintTools();
  }

  function sectionPanel(s) {
    const what = specOf(s.id), own = isCustom(s), all = doc().design.sections, n = all.indexOf(s), h = S.o.has;
    const needs = [];
    const link = (act, label) => `<button type="button" class="dd-link" data-act="${act}">${label}</button>`;
    if (s.id === 'pay_qr' && !h.upi) needs.push(`This is a sample UPI code. Add your UPI ID in Billing settings, and patients can pay by scanning it. ${link('go-billing', 'Open Billing')}`);
    if (s.id === 'review' && !h.review) needs.push(`Add your Google review link in Billing settings to print it. ${link('go-billing', 'Open Billing')}`);
    if ('stamp' in s.opts && s.opts.stamp && !h.stamp) needs.push(`No clinic stamp is saved yet. ${link('files', 'Add it')}`);
    if ('signature' in s.opts && s.opts.signature && !h.signature) needs.push(`This is a sample signature. Yours is printed when you save one. ${link('files', 'Add it')}`);
    if ('pictures' in s.opts && s.opts.pictures) needs.push(`Pictures and video codes are printed for the exercises in your list. ${link('files', 'Open the list')}`);
    const opts = what ? what.options.map(o => (o.choices.length ? pick(`s:opts.${o.id}`, E(o.label), o.choices) : toggle(`s:opts.${o.id}`, E(o.label)))).join('') : '';
    const content = (what && what.headed ? words('s:title', 'Heading', { max: 120, placeholder: what.title, fields: true, hint: 'Empty = the standard heading, in the language of the document.' }) : '') +
      (own ? words('s:title', 'Heading', { max: 120, placeholder: 'No heading', fields: true }) + words('s:text', 'Text', { max: 3000, area: 6, placeholder: 'Write what you want to print here', fields: true }) +
        pick('s:when', 'Print it', [['', 'Always'], ...spec().fields.map(f => [f.id, `Only when there is: ${f.label}`])]) : '') +
      (what && what.text ? words('s:text', 'Text', { max: 3000, area: 4, fields: true }) : '') + opts +
      toggle('s:new_page', 'Start on a new page');
    return `<div class="dd-h dd-hs"><div><small>Section</small><h3>${E(nameOf(s))}</h3></div><button type="button" class="dd-ib" data-act="select" data-id="" aria-label="Close this section">${I('x', 18)}</button></div>
      ${what && what.why ? note(E(what.why) + '. It is always printed.', 'lock') : toggle('s:on', 'Print this section')}${needs.map(t => note(t)).join('')}
      ${group('content', 'pencil', 'Content', content)}
      ${group('text', 'type', 'Text', pick('s:style.font', 'Font', fontList('Same as the document')) + range('s:style.size', 'Text size', 70, 200, 5, '%', 100) + range('s:style.heading_size', 'Heading size', 70, 250, 5, '%', 100) +
        choose('s:style.bold', 'Weight', [[null, 'Auto'], [false, 'Normal'], [true, 'Bold']]) + range('s:style.line', 'Line spacing', 80, 220, 5, '%', 100) +
        choose('s:style.align', 'Alignment', [['', 'Auto'], ['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]) + colours('s:style.color', 'Text colour', true) + colours('s:style.heading_color', 'Heading colour', true))}
      ${group('box', 'layout-dashboard', 'Box and border', colours('s:style.background', 'Background', true) + pick('s:style.border', 'Border', BORDERS) + colours('s:style.border_color', 'Border colour', true) +
        range('s:style.border_width', 'Border width', 0.1, 2, 0.1, ' mm', 0.3) + range('s:style.radius', 'Round corners', 0, 8, 0.5, ' mm', 0) + range('s:style.pad', 'Padding inside', 0, 15, 0.5, ' mm', 0))}
      ${group('position', 'compass', 'Size and position', pick('s:style.place', 'Position', n ? [...(s.style.place ? [] : [['', 'Standard']]), ...PLACES] : [['', 'Standard'], ['row', 'On its own line']]) + range('s:style.width', 'Width', 20, 100, 1, '%', 100) +
        choose('s:style.side', 'Stands', [['', 'Auto'], ['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]) + range('s:style.height', 'Height, at least', 0, 200, 1, ' mm', 0) + range('s:style.before', 'Space above', 0, 60, 0.5, ' mm', 4) +
        range('s:style.after', 'Space below', 0, 60, 0.5, ' mm', 0) + range('s:style.inset', 'Margin left and right', 0, 40, 0.5, ' mm', 0))}
      <div class="dd-acts">${own ? btn('remove', 'Delete this text', 'trash-2', 'dd-red') : btn('reset-section', 'Standard for this section', 'rotate-ccw')}</div>`;
  }

  function documentPanel() {
    const c = S.o.choices, L = doc().design, w = L.watermark;
    return `<div class="dd-h"><h3>Page and style</h3><small>For the whole ${E(spec().name.toLowerCase())}. Tap a part of the preview to change only that part.</small></div>
      ${group('page', 'file-text', 'Page', pick('d:page.size', 'Paper', [['A4', 'A4'], ['A5', 'A5 (half of A4)'], ['Letter', 'Letter']]) + choose('d:page.landscape', 'Direction', [[false, 'Portrait'], [true, 'Landscape']]) + range('d:page.side', 'Left and right margin', 6, 40, 1, ' mm') +
        range('d:page.top', 'Top margin', 5, 80, 1, ' mm') + range('d:page.bottom', 'Bottom margin', 8, 60, 1, ' mm', 16) + toggle('d:page.numbers', 'Page numbers') + toggle('d:page.keep', 'Keep sections together', 'A section that would be split moves to the next page.') +
        pick('d:page.quality', 'File quality', [['standard', 'Standard'], ['print', 'Print shop (large file)'], ['email', 'Email (small file)']]))}
      ${group('header', 'layout-template', 'Header and footer', pick('d:look.header', 'Header', [[null, 'As in Branding'], ...list(c.headers).filter(([k]) => k !== 'letterpad' || S.o.has.letterpad)], S.o.has.letterpad ? 'Your letterpad fits upright A4 and A5 paper.' : 'Add a photo of your letterpad in the clinic details to print on it.') + toggle('d:look.header_first', 'Header on the first page only') +
        range('d:look.logo_size', 'Logo size', 40, 180, 5, '%') + choose('d:look.logo_side', 'Logo position', [['', 'Auto'], ['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]) + pick('d:look.footer', 'Footer', [[null, 'As in Branding'], ...list(c.footers)]) + words('d:look.footer_text', 'Text in the footer', { max: 300, placeholder: 'For example: Thank you for trusting us', fields: true }))}
      ${group('fonts', 'type', 'Fonts and text', pick('d:look.heading_font', 'Heading font', fontList('As in Branding')) + pick('d:look.body_font', 'Text font', fontList('As in Branding')) + range('d:look.size', 'Text size', 70, 150, 5, '%') + range('d:look.heading_size', 'Heading size', 70, 200, 5, '%') +
        range('d:look.line', 'Line spacing', 80, 200, 5, '%') + pick('d:look.headings', 'Headings', list(c.headings)))}
      ${group('colours', 'palette', 'Colours', colours('d:look.primary', 'Main colour') + colours('d:look.secondary', 'Second colour') + colours('d:look.accent', 'Accent colour') + colours('d:look.text', 'Text colour') + '<small class="dd-tip">Auto = as in Branding. Letters are made darker or lighter by themselves when they would be hard to read.</small>')}
      ${group('table', 'clipboard-list', 'Tables', pick('d:table.rows', 'Lines', list(c.rows)) + colours('d:table.head_color', 'Header background', true) + colours('d:table.head_text', 'Header text', true) + colours('d:table.line_color', 'Line colour', true) + range('d:table.space', 'Space in the rows', 0.3, 6, 0.1, ' mm') + range('d:table.size', 'Text size', 70, 150, 5, '%'))}
      ${group('watermark', 'sparkles', 'Watermark', choose('d:watermark.kind', 'Behind the page', [['', 'Nothing'], ['text', 'Text'], ['logo', 'Logo']]) + (w.kind === 'text' ? words('d:watermark.text', 'Text', { max: 40, placeholder: S.o.clinic.clinic, fields: true }) : '') +
        (w.kind ? range('d:watermark.strength', 'How strong', 3, 30, 1, '%') + range('d:watermark.size', 'Size', 40, 200, 5, '%') : ''))}
      ${group('language', 'message-square-text', 'Language, dates and times', pick('d:language', 'Language', list(c.languages), 'Headings and fixed words are translated. What the doctor wrote stays as it was written.') + pick('d:dates', 'Dates', list(c.dates)) + pick('d:times', 'Times', list(c.times)))}`;
  }

  function brandPanel() {
    const c = S.o.choices, k = S.o.clinic, line = (label, v) => `<div class="dd-kv"><span>${label}</span><b>${v ? E(v) : '<em>not filled in</em>'}</b></div>`;
    return `<div class="dd-h"><h3>Branding</h3><small>Shared by all your documents.</small></div>
      ${group('b-clinic', 'building-2', 'Clinic details', line('Name', k.clinic) + line('Doctor', [k.doctor, k.qualification].filter(Boolean).join(', ')) + line('Address', k.address) + line('Phone', k.phone) + line('Email', k.email) + line('Website', k.website) + line('GSTIN', k.gstin) + line('Registration number', k.registration) +
        `<div class="dd-acts">${btn('go-clinic', 'Change clinic details', 'pencil')}${btn('go-billing', 'GSTIN, UPI, bank, invoice prefix', 'receipt-indian-rupee')}</div>`)}
      ${group('b-logo', 'images', 'Logo and tagline', words('b:tagline', 'Tagline', { max: 120, placeholder: 'For example: Move freely, live fully' }) + `<div class="dd-f"><span class="dd-l">Other logo for documents</span><div class="dd-pic"><div class="dd-img" data-pic="alt_logo">${S.o.has.alt_logo ? '' : I('images', 22)}</div><div>${file('alt_logo', S.o.has.alt_logo ? 'Change picture' : 'Upload picture')}${S.o.has.alt_logo ? btn('pic-del', 'Remove', 'trash-2', '', 'data-id="alt_logo"') : ''}<small>For example a wide or one-colour version. Your main logo is in the clinic details.</small></div></div></div>` +
        (S.o.has.alt_logo ? toggle('b:use_alt_logo', 'Print this logo on documents') : ''))}
      ${group('b-colours', 'palette', 'Colours', colours('b:primary', 'Main colour') + colours('b:secondary', 'Second colour') + colours('b:accent', 'Accent colour') + '<small class="dd-tip">Auto = the colours of your logo.</small>')}
      ${group('b-fonts', 'type', 'Fonts', pick('b:heading_font', 'Heading font', fontList('Standard')) + pick('b:body_font', 'Text font', fontList('Standard')))}
      ${group('b-header', 'layout-template', 'Header and footer', pick('b:header', 'Header', list(c.headers).filter(([id]) => id !== 'letterpad' || S.o.has.letterpad)) + pick('b:footer', 'Footer', list(c.footers)) + '<span class="dd-l">On the letterhead</span>' +
        list(SHOW).map(([id, label]) => toggle('b:show.' + id, label, '', S.brand.show[id] !== false)).join('') + '<small class="dd-tip">On your own letterpad, these are part of the paper already.</small>')}
      <div class="dd-acts dd-small-only">${btn('brand-apply', 'Apply branding to all documents', 'layout-template')}</div>`;
  }
  const file = (id, label) => `<label class="ds-btn ds-btn-soft dd-file">${I('images', 16)}<span>${label}</span><input type="file" data-file="${id}" accept="image/png,image/jpeg"></label>`;

  // ------------------------------------------------------------------ preview
  function refresh(now) { clearTimeout(timer); if (S && (S.view === 'doc' || S.view === 'brand') && doc()) { busy(true); timer = setTimeout(draw, now ? 0 : 420); } }
  function busy(on) { const m = $('.dd-mid'); if (m) m.classList.toggle('busy', on); }
  function say(html) { const e = $('.dd-say'); if (e) { e.hidden = !html; e.innerHTML = html || ''; } }

  async function draw() {
    if (!S || !doc()) return;
    if (S.drawing) { S.again = true; return; }      // one at a time: the last change is drawn when this one is ready
    const me = S, kind = S.kind; S.drawing = true; S.again = false;
    const body = { design: doc().design }; if (S.view === 'brand') body.branding = S.brand;
    try {
      const r = await api(`/${kind}/preview`, 'POST', body);
      if (S !== me) return;
      if (kind === S.kind) {
        const h = body.design.look.header, wanted = h === null ? S.brand.header : h;
        say(S.o.has.letterpad && (wanted === '' || wanted === 'letterpad') && r.header !== 'letterpad' ? note('Your letterpad fits upright A4 or A5 paper. On this paper the standard letterhead is printed.') : '');
        S.shown = r; await show(r);
      }
    } catch (e) {
      if (S === me) { say(`<div class="dd-note err">${I('triangle-alert', 17)}<div>${E(e.message || 'The preview could not be made.')}</div><button type="button" class="dd-link" data-act="again">Try again</button></div>`); if (!S.shown) $('.dd-pages').innerHTML = ''; }
    } finally {
      if (S === me) { S.drawing = false; if (S.again) draw(); else busy(false); }
    }
  }

  async function open64(b64) {
    const lib = await AssessmentScan.loadPdf(), raw = atob(b64), data = new Uint8Array(raw.length);
    for (let n = 0; n < raw.length; n++) data[n] = raw.charCodeAt(n);
    return lib.getDocument({ data, isEvalSupported: false }).promise;
  }
  async function canvasOf(pdf, n, width) {
    const page = await pdf.getPage(n), base = page.getViewport({ scale: 1 }), dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const v = page.getViewport({ scale: Math.min(width * dpr, 2600) / base.width }), c = document.createElement('canvas');
    c.width = Math.round(v.width); c.height = Math.round(v.height); c.style.aspectRatio = `${v.width} / ${v.height}`;
    await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: v }).promise;
    return c;
  }
  const fitWidth = host => Math.max(220, Math.min(host.clientWidth - 28, 900));

  async function show(r) {
    const host = $('.dd-pages'), me = S;
    let pdf;
    try { pdf = r.doc || (r.doc = await open64(r.pdf)); }
    catch (e) { host.innerHTML = `<div class="dd-wait">${I('file-text', 30)}The preview can't be shown on this connection.${btn('download', 'Download sample PDF', 'file-down', 'ds-btn-soft')}</div>`; return; }
    if (S !== me || S.shown !== r) return;
    const width = Math.round(fitWidth(host) * S.zoom), out = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const c = await canvasOf(pdf, n, width);
      if (S !== me || S.shown !== r) return;
      const p = document.createElement('div'); p.className = 'dd-page'; p.dataset.n = n; p.style.width = width + 'px'; p.append(c);
      if (S.view === 'doc' && S.o.can_edit) r.boxes.filter(b => b.page === n).forEach(b => {
        const s = doc().design.sections.find(x => x.id === b.id), t = document.createElement('button');
        t.type = 'button'; t.className = 'dd-box'; t.dataset.act = 'select'; t.dataset.id = b.id; t.tabIndex = -1; t.title = s ? nameOf(s) : ''; t.setAttribute('aria-label', t.title);
        t.style.cssText = `left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%`; p.append(t);
      });
      out.push(p);
    }
    const top = host.scrollTop, left = host.scrollLeft;
    host.replaceChildren(...out); host.scrollTop = top; host.scrollLeft = left;
    S.page = Math.min(Math.max(1, S.page), pdf.numPages);
    mark(S.follow); S.follow = false; paintTools(); paged();
  }
  function mark(scroll) {
    const id = S.view === 'doc' && doc() ? doc().sel : null, boxes = $$('.dd-box');
    boxes.forEach(b => b.classList.toggle('on', b.dataset.id === id));
    const chip = $('.dd-chip'), s = chosen(); chip.hidden = !(id && s && !S.sheet && S.o.can_edit); if (s) chip.innerHTML = `${I('pencil', 15)}<span>Change ${E(nameOf(s))}</span>`;
    const box = boxes.find(b => b.dataset.id === id), host = $('.dd-pages');
    if (scroll && box) { const a = box.getBoundingClientRect(), h = host.getBoundingClientRect(); if (a.top < h.top || a.bottom > h.bottom) host.scrollTo({ top: host.scrollTop + a.top - h.top - Math.max(20, (h.height - a.height) / 2), behavior: DS.reduceMotion ? 'auto' : 'smooth' }); }
  }
  function paged() {      // which page is on the screen
    if (!S || !S.shown) return;
    const host = $('.dd-pages'), mid = host.getBoundingClientRect().top + host.clientHeight / 2;
    const at = $$('.dd-page').filter(p => p.getBoundingClientRect().top <= mid).pop(), n = at ? +at.dataset.n : 1;
    if (n !== S.page) { S.page = n; paintTools(); }
  }
  function toPage(n) { const p = $(`.dd-page[data-n="${n}"]`), host = $('.dd-pages'); if (p) { host.scrollTo({ top: p.offsetTop - 10, behavior: 'auto' }); S.page = n; paintTools(); } }
  function zoom(v) { S.zoom = Math.min(3, Math.max(0.5, Math.round(v * 100) / 100)); paintTools(); if (S.shown) show(S.shown); }

  // ------------------------------------------------------------------ the full preview, and the file
  function save64(b64, name) {
    if (window.AndroidBridge && typeof window.AndroidBridge.savePdf === 'function') {
      const ok = String(window.AndroidBridge.savePdf(b64, name) || '').startsWith('saved');
      return toast(ok ? 'PDF saved to Downloads.' : 'Could not save the PDF on this phone.', ok ? 'success' : 'error');
    }
    const raw = atob(b64), data = Uint8Array.from(raw, c => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' })), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('Sample PDF downloaded.');
  }
  const fileName = () => `sample-${S.kind}.pdf`;

  /** `sides` = [{title, load() -> preview}] : one document, or two to compare. */
  async function viewer(title, sides, extra) {
    const o = $('.dd-over'); S.viewer = null;
    o.innerHTML = `<header class="dd-top"><button type="button" class="dd-x" data-act="over-close" aria-label="Close the preview">${I('x', 20)}</button><div class="dd-tt"><b>${E(title)}</b><small>Made with sample records</small></div>${sides.length === 1 ? btn('viewer-download', 'Download sample PDF', 'file-down', 'ds-btn-primary') : ''}</header>${extra || ''}
      <div class="dd-sides n${sides.length}">${sides.map(s => `<div class="dd-side">${sides.length > 1 ? `<h4>${E(s.title)}</h4>` : ''}<div class="dd-pages"><div class="dd-wait"><div class="cp-spin"></div>Making the PDF…</div></div></div>`).join('')}</div>`;
    o.hidden = false; $('[data-act="over-close"]', o).focus();
    const hosts = $$('.dd-pages', o);
    await Promise.all(sides.map(async (s, n) => {
      const host = hosts[n];
      try {
        const r = await s.load(); if (!host.isConnected) return;
        S.viewer = r;
        const pdf = await open64(r.pdf), out = [], width = fitWidth(host);
        for (let k = 1; k <= pdf.numPages; k++) { const c = await canvasOf(pdf, k, width), p = document.createElement('div'); p.className = 'dd-page'; p.style.width = width + 'px'; p.append(c); out.push(p); }
        host.replaceChildren(...out);
      } catch (e) { host.innerHTML = `<div class="dd-wait">${I('triangle-alert', 28)}${E(e.message || 'The preview could not be made.')}</div>`; }
    }));
  }
  const over = () => { const o = $('.dd-over'); o.hidden = true; o.innerHTML = ''; };

  // ------------------------------------------------------------------ dialogs
  let ok = null, backTo = null;
  function dialog(title, html, label, fn, o) {
    o = o || {}; const m = $('.dd-dlg'); if (m.hidden) backTo = document.activeElement;
    m.innerHTML = `<div class="dd-card" role="dialog" aria-modal="true" aria-labelledby="dd-dt"><div class="dd-dh"><h3 id="dd-dt">${title}</h3><button type="button" class="dd-ib" data-act="dlg-close" aria-label="Close">${I('x', 18)}</button></div><div class="dd-db">${html}</div><p class="dd-err" role="alert" hidden></p>
      ${label || o.other ? `<div class="dd-df">${o.other || btn('dlg-close', o.no || 'Cancel')}${label ? btn('dlg-ok', label, '', o.red ? 'ds-btn-danger' : 'ds-btn-primary') : ''}</div>` : ''}</div>`;
    m.hidden = false; ok = fn || null; m.onclose = o.closed || null;
    const f = $('input:not([type=checkbox]):not([type=file]), textarea, .dd-df .ds-btn-primary', m); if (f) f.focus({ preventScroll: true });
  }
  function shut() { const m = $('.dd-dlg'); m.hidden = true; m.innerHTML = ''; ok = null; if (backTo && backTo.isConnected) backTo.focus({ preventScroll: true }); }
  function wrong(text) { const e = $('.dd-dlg .dd-err'); if (e) { e.hidden = false; e.textContent = text; } else toast(text, 'error'); }

  /** Runs what a button does: once at a time, with its errors shown where the person looks. */
  async function run(button, fn) {
    if (button && button.disabled) return;
    if (button) { button.disabled = true; button.classList.add('dd-busy'); }
    try { await fn(); }
    catch (e) { if (e.message !== 'stay') { if (!$('.dd-dlg').hidden) wrong(e.message); else toast(e.message || 'Something went wrong. Please try again.', 'error'); } }
    finally { if (button && button.isConnected) { button.disabled = false; button.classList.remove('dd-busy'); } if (S) paintBar(); }
  }

  function fieldsDialog(ref) {
    const groups = [...new Set(spec().fields.map(f => f.group))];
    const rows = q => groups.map(g => { const hit = spec().fields.filter(f => f.group === g && `${f.label} ${f.id} ${g}`.toLowerCase().includes(q)); return hit.length ? `<h4>${E(g)}</h4>` + hit.map(f => `<button type="button" class="dd-field" data-act="insert" data-to="${ref}" data-id="${f.id}"><span>${E(f.label)}</span><code>{{${f.id}}}</code></button>`).join('') : ''; }).join('') || '<p class="dd-tip">Nothing found. Try another word.</p>';
    const at = $(`.dd-right [data-ref="${ref}"]`); S.caret = at ? at.selectionStart : null;
    dialog('Insert a field', `<p class="dd-tip">A field is filled in by itself: the patient's name, a date, an amount. Where a record has nothing to fill in, nothing is printed.</p><input type="search" id="dd-fq" placeholder="Search fields" aria-label="Search fields"><div class="dd-fields">${rows('')}</div>`);
    $('#dd-fq').addEventListener('input', e => { $('.dd-fields').innerHTML = rows(e.target.value.trim().toLowerCase()); });
  }

  // ------------------------------------------------------------------ opening, saving, using
  async function template(kind, id) { return api(`/${kind}/templates/${id}`); }
  async function load(kind, id) {
    const t = await template(kind, id), design = t.design; delete t.design;
    S.docs[kind] = { tpl: t, design, saved: JSON.stringify(design), sel: null, undo: [], redo: [], last: null };
  }
  async function reload() { S.o = await api(''); }

  async function toKind(kind) {
    if (S.view !== 'doc' || S.kind !== kind) { S.kind = kind; S.view = 'doc'; S.shown = null; S.page = 1; S.zoom = 1; $('.dd-pages').innerHTML = `<div class="dd-wait"><div class="cp-spin"></div>Making the preview…</div>`; say(''); }
    if (!S.docs[kind]) await load(kind, S.o.active[kind]);
    if (S.kind === kind) { paint(); refresh(true); }
  }

  /** Before something would throw away changes: save, let go or stay. */
  function ifSaved(then) {
    if (!dirty(doc())) return then();
    dialog('Save your changes?', `<p>You changed <b>${E(doc().tpl.name)}</b> and haven't saved it yet.</p>`, 'Save Changes', () => saveChanges(then),
      { other: btn('dlg-close', 'Stay here') + btn('drop', "Don't save", '', 'dd-red') });
    S.drop = then;
  }

  async function saveChanges(then) {
    const d = doc(), kind = S.kind;
    if (!d.tpl.own) return saveAs(true, then);
    try {
      const t = await api(`/${kind}/templates/${d.tpl.id}`, 'PUT', { version: d.tpl.version, design: d.design });
      keep(d, t);
    } catch (e) {
      if (e.status !== 409) throw e;
      dialog('Someone else changed this design', '<p>Another person saved this design while you were working on it. Save yours under a new name, or load theirs (your changes are then gone).</p>', 'Save as New Template', () => saveAs(false, then), { other: btn('load-theirs', 'Load theirs') });
      throw new Error('stay');
    }
    S.o.templates[kind] = S.o.templates[kind].map(t => (t.id === d.tpl.id ? { ...t, ...d.tpl } : t));
    if ($('.dd-dlg').hidden === false) shut();
    toast(inUse(d) ? `Saved. New ${PLURAL[kind]} are printed with it.` : 'Saved. Choose "Set as Default" to print with it.');
    paint(); if (then) then();
  }
  function keep(d, t) { d.design = t.design; delete t.design; d.tpl = { ...d.tpl, ...t, own: true }; d.saved = JSON.stringify(d.design); }

  function saveAs(first, then) {
    const d = doc(), kind = S.kind, taken = S.o.templates[kind].map(t => t.name);
    let name = first ? 'My design' : `${d.tpl.name} copy`, n = 2; const base = name; while (taken.includes(name)) name = `${base} ${n++}`;
    dialog(first ? 'Save as your own design' : 'Save as New Template', `<p>${first ? `<b>${E(d.tpl.name)}</b> stays as it is. Your changes are saved as a design of your own.` : 'The design on the screen is saved under a new name.'}</p><label class="dd-f"><span class="dd-l">Name</span><input type="text" id="dd-new" maxlength="60" value="${E(name)}"></label>
      <label class="dd-tog"><span>Use it for all new ${PLURAL[kind]}</span><input type="checkbox" role="switch" id="dd-use" ${first ? 'checked' : ''}><i></i></label>`, 'Save', async () => {
      const value = $('#dd-new').value.trim(), use = $('#dd-use').checked;
      if (!value) return wrong('Give the design a name.');
      const t = await api(`/${kind}/templates`, 'POST', { name: value, design: d.design, base: d.tpl.own ? d.tpl.base || 'standard' : d.tpl.id, use });
      keep(d, t); await reload(); shut();
      toast(use ? `Saved. New ${PLURAL[kind]} are printed with it.` : 'Saved in your templates.');
      paint(); if (then) then();
    });
  }

  async function use(kind, id, name) {
    S.o.active = (await api(`/${kind}/active`, 'PUT', { template: id })).active;
    toast(`New ${PLURAL[kind]} are now printed with ${name}.`); paint();
  }

  // ------------------------------------------------------------------ templates
  function paintGallery() {
    const kind = S.kind, all = S.o.templates[kind], el = $('.dd-page-view');
    const cardOf = t => {
      const used = S.o.active[kind] === t.id;
      return `<article class="dd-t ${used ? 'used' : ''}" data-id="${t.id}"><button type="button" class="dd-thumb" data-act="t-preview" data-id="${t.id}" aria-label="Preview ${E(t.name)}"><span class="ds-skel"></span></button><div class="dd-ti"><b>${E(t.name)}</b>${used ? '<span class="ds-pill ok">In use</span>' : ''}<small>${t.own ? `Changed ${when(t.updated_at)}${t.updated_by ? ' by ' + E(t.updated_by) : ''}` : E(t.about)}</small></div>
        <div class="dd-ta">${used ? '' : btn('t-use', 'Use This Template', 'check', 'ds-btn-primary', `data-id="${t.id}"`)}${btn('t-open', 'Customize', 'pencil', 'ds-btn-soft', `data-id="${t.id}"`)}<button type="button" class="dd-ib" data-act="t-more" data-id="${t.id}" aria-label="More for ${E(t.name)}" title="More">${I('ellipsis', 18)}</button></div></article>`;
    };
    const own = all.filter(t => t.own), ready = all.filter(t => !t.own);
    el.innerHTML = `<div class="dd-pv"><button type="button" class="dd-link" data-act="to-doc">${I('arrow-left', 16)} Back to the design</button><h2>${E(spec().name)}: templates</h2>
      ${own.length ? `<h3>Your templates</h3><div class="dd-grid">${own.map(cardOf).join('')}</div>` : ''}<h3>Ready-made</h3><p class="dd-tip">In your clinic's own logo and colours. A ready-made template never changes: customizing it makes a design of your own.</p><div class="dd-grid">${ready.map(cardOf).join('')}</div></div>`;
    const see = new IntersectionObserver(rows => rows.forEach(x => { if (x.isIntersecting) { see.unobserve(x.target); thumb(kind, all.find(t => t.id === x.target.dataset.id), x.target); } }), { root: el, rootMargin: '120px' });
    $$('.dd-thumb', el).forEach(b => see.observe(b));
  }
  function thumb(kind, t, el) {
    const key = [kind, t.id, t.version, S.o.branding.version].join(':'), put = src => { if (el.isConnected) el.innerHTML = `<img src="${src}" alt="">`; };
    if (thumbs.has(key)) return put(thumbs.get(key));
    queue = queue.then(async () => {      // one after the other: opening the page must not load the server
      if (!el.isConnected) return;
      try { const r = await api(`/${kind}/preview`, 'POST', { template: t.id }), c = await canvasOf(await open64(r.pdf), 1, 260); thumbs.set(key, c.toDataURL('image/png')); put(thumbs.get(key)); }
      catch (e) { if (el.isConnected) el.innerHTML = I('file-text', 34); }
    });
  }
  const when = t => (t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const tpl = id => S.o.templates[S.kind].find(t => t.id === id);

  // ------------------------------------------------------------------ history
  async function paintHistory() {
    const el = $('.dd-page-view'), kind = S.kind, me = S;
    const head = `<div class="dd-pv"><button type="button" class="dd-link" data-act="to-doc">${I('arrow-left', 16)} Back to the design</button><h2>${E(spec().name)}: earlier versions</h2><p class="dd-tip">When you save a change, the design as it was before is kept here (the last 30). Restoring one changes the design only, never an invoice or a plan.</p>`;
    el.innerHTML = head + DS.skeleton(4, 'card') + '</div>';
    try {
      const rows = await api(`/${kind}/history`); if (S !== me || S.view !== 'history' || S.kind !== kind) return;
      el.innerHTML = head + (rows.length ? `<ul class="dd-hist">${rows.map(r => `<li><div><b>${E(r.name)}</b> <span class="ds-pill info">Version ${r.version}</span><small>${when(r.updated_at)}${r.updated_by ? ' by ' + E(r.updated_by) : ''}</small></div><div class="dd-ta">${btn('h-view', 'View', 'eye', '', `data-id="${E(r.id)}"`)}${btn('h-compare', 'Compare', 'copy', '', `data-id="${E(r.id)}"`)}${btn('h-restore', 'Restore', 'rotate-ccw', 'ds-btn-soft', `data-id="${E(r.id)}"`)}</div></li>`).join('')}</ul>` : `<div class="dd-none">${I('history', 30)}<p>Nothing here yet. The first time you change a saved design, the one before is kept here.</p></div>`) + '</div>';
    } catch (e) { if (S === me) el.innerHTML = head + note(E(e.message), 'triangle-alert') + '</div>'; }
  }
  const version = id => api(`/${S.kind}/history/${encodeURIComponent(id)}`);
  function differences(a, b) {
    const out = Object.keys(PARTS).filter(k => !same(a[k], b[k])).map(k => PARTS[k]), ids = d => d.sections.map(s => s.id);
    if (!same(ids(a), ids(b))) out.push('Order of the sections');
    b.sections.forEach(s => { const o = a.sections.find(x => x.id === s.id); if (!o) out.push(`${nameOf(s)} (added)`); else if (!same(o, s)) out.push(nameOf(s)); });
    a.sections.forEach(s => { if (!b.sections.some(x => x.id === s.id)) out.push(`${nameOf(s)} (removed)`); });
    return out;
  }

  // ------------------------------------------------------------------ signature, stamp, exercise pictures
  async function paintFiles() {
    const el = $('.dd-page-view'), h = S.o.has, edit = S.o.can_edit;
    const pic = (id, on, icon) => `<div class="dd-img big" data-pic="${id}">${on ? '' : I(icon, 28)}</div>`;
    el.innerHTML = `<div class="dd-pv narrow"><div class="card-white"><h3>My signature</h3><p class="dd-tip">Printed on the treatment plans you approve. Only you can see it here and change it.</p>
      <div class="dd-pic">${pic('signature', h.signature, 'signature')}<div class="dd-pa">${file('signature', h.signature ? 'Upload another photo' : 'Upload a photo')}${btn('sign-draw', 'Draw it here', 'pencil', '')}${h.signature ? btn('sign-del', 'Remove', 'trash-2', '') : ''}<small>Sign on white paper with a dark pen. The paper is taken away by itself.</small></div></div>
      ${S.o.is_owner && h.signature ? `<label class="dd-tog"><span>Print it on invoices and receipts too<small>You are the owner, so bills carry your signature.</small></span><input type="checkbox" role="switch" id="dd-bills" ${h.signature_on_bills ? 'checked' : ''}><i></i></label>` : ''}</div>
      ${edit ? `<div class="card-white"><h3>Clinic stamp</h3><p class="dd-tip">Printed beside the signature where a design has the stamp switched on.</p><div class="dd-pic">${pic('stamp', h.stamp, 'images')}<div class="dd-pa">${file('stamp', h.stamp ? 'Change picture' : 'Upload a photo')}${h.stamp ? btn('pic-del', 'Remove', 'trash-2', '', 'data-id="stamp"') : ''}<small>Stamp once on white paper and take a photo from above.</small></div></div></div>
      <div class="card-white"><div class="dd-hs"><h3>Exercise pictures and videos</h3>${btn('ex-new', 'Add', 'plus', 'ds-btn-soft')}</div><p class="dd-tip">Printed in every treatment plan next to the exercise with the same name. A video is printed as a QR code that patients scan.</p><div id="dd-ex">${DS.skeleton(2, 'card')}</div></div>` : ''}</div>`;
    pictures(el);
    if (edit) try { S.media = await api('/exercises'); exercises(); } catch (e) { const x = $('#dd-ex'); if (x) x.innerHTML = note(E(e.message), 'triangle-alert'); }
  }
  function exercises() {
    const x = $('#dd-ex'); if (!x) return;
    x.innerHTML = S.media.length ? `<ul class="dd-exs">${S.media.map(m => `<li><div class="dd-img" data-pic="${m.has_image ? `exercises/${E(m.id)}/picture` : ''}">${m.has_image ? '' : I('dumbbell', 20)}</div><div class="dd-grow"><b>${E(m.name)}</b><small>${[m.has_image && 'Picture', m.video && 'Video'].filter(Boolean).join(' and ') || 'Nothing yet'}</small></div><button type="button" class="dd-ib" data-act="ex-edit" data-id="${E(m.id)}" aria-label="Change ${E(m.name)}">${I('pencil', 17)}</button><button type="button" class="dd-ib" data-act="ex-del" data-id="${E(m.id)}" aria-label="Remove ${E(m.name)}">${I('trash-2', 17)}</button></li>`).join('')}</ul>` : `<div class="dd-none">${I('dumbbell', 28)}<p>No pictures yet. Add the exercises you give most often.</p></div>`;
    pictures(x);
  }
  async function raw(path, method, body) {
    const token = await API.getAccessToken(), headers = {}; if (token) headers.Authorization = 'Bearer ' + token;
    const r = await fetch(`${API_BASE_URL}/documents${path}`, { method: method || 'GET', headers, body, credentials: 'same-origin' }).catch(() => { throw new Error('Something went wrong. Please check your connection and try again.'); });
    if (!r.ok) throw new Error(API._message(await r.json().catch(() => null), r.status));
    return r;
  }
  function pictures(el) {
    $$('[data-pic]', el).forEach(async box => {
      const id = box.dataset.pic, there = id.includes('/') ? id : S.o.has[id] && (id === 'signature' ? id : `pictures/${id}`);
      if (!there) return;
      try { const url = URL.createObjectURL(await (await raw('/' + there)).blob()), i = new Image(); i.alt = ''; i.onload = () => URL.revokeObjectURL(url); i.src = url; box.replaceChildren(i); } catch (e) { box.innerHTML = I('images', 20); }
    });
  }
  async function upload(id, f) {
    const small = await ClinicProfile.smaller(f, 1400);
    if (id === 'exercise') {
      const r = await (await raw('/exercises/prepare', 'POST', small)).json();
      S.ex.image = r.image; S.ex.remove = false; $('#dd-exi').innerHTML = `<img src="${r.image}" alt="">`; return;
    }
    await raw(id === 'signature' ? `/signature?bills=${S.o.has.signature ? S.o.has.signature_on_bills : S.o.is_owner}` : `/pictures/${id}`, 'PUT', small);
    if (id === 'alt_logo') { S.brand.use_alt_logo = true; S.open['b-logo'] = true; }
    await reload(); toast(id === 'signature' ? 'Your signature is saved.' : 'Picture saved.'); paint(); if (id === 'alt_logo') { pictures($('.dd-right')); refresh(true); }
  }
  function drawSignature() {
    dialog('Draw your signature', '<canvas id="dd-ink" width="1000" height="420" aria-label="Sign here with your finger, a pen or the mouse"></canvas><button type="button" class="dd-link" data-act="ink-clear">Start again</button>', 'Save signature', async () => {
      if (!c.dataset.drawn) return wrong('Sign in the white box first.');
      await upload('signature', await new Promise(r => c.toBlob(r, 'image/png'))); shut();
    });
    const c = $('#dd-ink'), g = c.getContext('2d'); let p = null;
    const clear = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#16255C'; g.lineWidth = 7; g.lineCap = g.lineJoin = 'round'; delete c.dataset.drawn; };
    const at = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
    clear(); c.clear = clear;
    c.onpointerdown = e => { e.preventDefault(); c.setPointerCapture(e.pointerId); p = at(e); };
    c.onpointermove = e => { if (!p) return; (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).forEach(x => { const q = at(x); g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); p = q; }); c.dataset.drawn = 1; };
    c.onpointerup = c.onpointercancel = () => { p = null; };
  }
  function exercise(m) {
    S.ex = { image: '', remove: false };
    dialog(m ? 'Change exercise' : 'Add an exercise', `<label class="dd-f"><span class="dd-l">Name, as in the treatment plan</span><input type="text" id="dd-exn" maxlength="100" value="${E(m ? m.name : '')}" ${m ? 'readonly' : ''} placeholder="For example: Heel slide"></label>
      <div class="dd-f"><span class="dd-l">Picture</span><div class="dd-pic"><div class="dd-img" id="dd-exi" data-pic="${m && m.has_image ? `exercises/${E(m.id)}/picture` : ''}">${m && m.has_image ? '' : I('dumbbell', 22)}</div>${file('exercise', m && m.has_image ? 'Change picture' : 'Upload picture')}</div></div>
      <label class="dd-f"><span class="dd-l">Link of the video</span><input type="url" id="dd-exv" maxlength="300" value="${E(m ? m.video : '')}" placeholder="https://"></label>`, 'Save', async () => {
      const name = $('#dd-exn').value.trim(), video = $('#dd-exv').value.trim();
      if (name.length < 2) return wrong('Write the name of the exercise.');
      if (!video && !S.ex.image && !(m && m.has_image)) return wrong('Add a picture or the link of a video.');
      S.media = await api('/exercises', 'PUT', { name, video, image: S.ex.image }); shut(); exercises(); toast('Saved. New plans are printed with it.');
    });
    pictures($('.dd-dlg'));
  }

  // ------------------------------------------------------------------ what the buttons do
  const sure = (title, text, label, fn, red) => dialog(title, `<p>${text}</p>`, label, async () => { await fn(); if ($('.dd-dlg') && !$('.dd-dlg').hidden) shut(); }, { red });
  const withDesign = body => () => api(`/${S.kind}/preview`, 'POST', body);
  const leave = (view, then) => {      // from Branding to somewhere else
    if (S.view !== 'brand' || !brandDirty()) return then();
    dialog('Save the branding?', "<p>You changed the branding and haven't saved it yet.</p>", 'Save branding', async () => { await saveBrand(); shut(); then(); }, { other: btn('dlg-close', 'Stay here') + btn('drop', "Don't save", '', 'dd-red') });
    S.drop = () => { S.brand = copy(S.o.branding); then(); };
  };
  async function saveBrand() {
    if (!brandDirty()) return;
    try { S.o.branding = await api('/branding', 'PUT', S.brand); }
    catch (e) { if (e.status === 409) { await reload(); S.brand = copy(S.o.branding); paint(); refresh(true); } throw e; }
    S.brand = copy(S.o.branding); toast('Branding saved. All documents that follow it are printed with it.'); paint();
  }

  const ACT = {
    close: () => close(),
    kind: b => leave('doc', () => run(null, () => { S.sheet = ''; return toKind(b.dataset.id); })),
    brand: () => { S.view = 'brand'; S.shown = null; S.sheet = ''; paint(); pictures($('.dd-right')); refresh(true); },
    files: () => leave('files', () => { S.view = 'files'; paint(); }),
    templates: () => { S.view = 'templates'; paint(); },
    'to-doc': () => run(null, () => toKind(S.kind)),
    sheet: b => { S.sheet = b.dataset.id; root.dataset.sheet = S.sheet; paintTabs(); mark(true); },
    set: b => set(b.dataset.to, JSON.parse(b.dataset.v)),
    select: b => {
      const d = doc(), id = b.dataset.id || null, inList = !!b.closest('.dd-left'); d.sel = id;
      if (inList && matchMedia('(max-width: 899px)').matches) S.sheet = 'right'; root.dataset.sheet = S.sheet || '';
      paintLeft(); paintRight(); mark(inList);
      if (!inList) { const li = $('.dd-list li.on'); if (li) li.scrollIntoView({ block: 'nearest' }); }
    },
    'edit-chosen': () => { S.sheet = 'right'; root.dataset.sheet = 'right'; paintTabs(); mark(true); },
    why: b => { const s = specOf(b.dataset.id); toast(`${s.name}: ${s.why}.`, 'info'); },
    show: b => { const s = doc().design.sections.find(x => x.id === b.dataset.id); remember('show' + s.id); s.on = !s.on; changed(); const again = $(`.dd-eye[data-id="${s.id}"]`); if (again) again.focus({ preventScroll: true }); },
    move: b => { const id = b.dataset.id, by = +b.dataset.by; moveTo(id, doc().design.sections.findIndex(s => s.id === id) + by); const again = $(`.dd-ud [data-id="${id}"][data-by="${by}"]`); if (again && !again.disabled) again.focus({ preventScroll: true }); },
    add: () => {
      const d = doc(), all = d.design.sections; if (all.filter(isCustom).length >= 10) return toast('A document can have up to 10 sections of your own text.', 'warning');
      remember('add'); d.last = null; const id = 'custom-' + Array.from(crypto.getRandomValues(new Uint8Array(4)), x => x.toString(16).padStart(2, '0')).join(''), like = copy(all[0]);
      Object.keys(like.style).forEach(k => { like.style[k] = typeof like.style[k] === 'string' ? '' : null; });
      const at = d.sel ? all.findIndex(s => s.id === d.sel) + 1 : all.findIndex(s => s.id === 'sign');
      all.splice(at > 0 ? at : all.length, 0, { ...like, id, on: true, title: '', text: '', when: '', new_page: false, opts: {} });
      d.sel = id; S.follow = S.open.content = true; if (matchMedia('(max-width: 899px)').matches) { S.sheet = 'right'; root.dataset.sheet = 'right'; }
      changed(); const t = $('.dd-right textarea'); if (t) t.focus();
    },
    remove: () => { const d = doc(); remember('remove'); d.last = null; d.design.sections = d.design.sections.filter(s => s.id !== d.sel); d.sel = null; changed(); toast('Deleted. Undo brings it back.', 'info'); },
    'reset-section': b => run(b, async () => { const s = chosen(), std = (await template(S.kind, 'standard')).design.sections.find(x => x.id === s.id); remember('reset'); doc().last = null; Object.assign(s, copy(std)); changed(); }),
    fields: b => fieldsDialog(b.dataset.to),
    insert: b => {
      const ref = b.dataset.to, v = get(ref) || '', at = S.caret == null ? v.length : S.caret, put = `{{${b.dataset.id}}}`;
      shut(); set(ref, v.slice(0, at) + put + v.slice(at)); const f = $(`.dd-right [data-ref="${ref}"]`); if (f) { f.focus(); f.setSelectionRange(at + put.length, at + put.length); }
    },
    undo: () => step('undo', 'redo'), redo: () => step('redo', 'undo'), again: () => refresh(true),
    'zoom-in': () => zoom(S.zoom + 0.25), 'zoom-out': () => zoom(S.zoom - 0.25), 'zoom-fit': () => zoom(1),
    'page-prev': () => toPage(S.page - 1), 'page-next': () => toPage(S.page + 1),
    'view-pdf': () => viewer(`${spec().name}: ${doc().tpl.name}`, [{ load: withDesign({ design: doc().design }) }]),
    download: b => run(b, async () => { shut(); save64((await api(`/${S.kind}/preview`, 'POST', { design: doc().design })).pdf, fileName()); }),
    'viewer-download': () => { if (S.viewer) save64(S.viewer.pdf, fileName()); },
    'over-close': over, 'dlg-close': shut, 'dlg-ok': b => ok && run(b, ok),
    drop: () => { const go = S.drop; shut(); const d = doc(); if (d && S.view === 'doc') { d.design = JSON.parse(d.saved); d.undo = []; d.redo = []; if (d.sel && !chosen()) d.sel = null; } if (go) go(); },
    save: b => run(b, () => saveChanges()), 'save-as': () => { shut(); saveAs(false); },
    'load-theirs': b => run(b, async () => { await load(S.kind, doc().tpl.id); await reload(); shut(); paint(); refresh(true); }),
    use: b => run(b, () => use(S.kind, doc().tpl.id, doc().tpl.name)),
    more: () => {
      const item = (act, label, icon, sub, cls) => `<button type="button" class="dd-mi ${cls || ''}" data-act="${act}">${I(icon, 18)}<span>${label}<small>${sub}</small></span></button>`, d = doc();
      dialog(E(d.tpl.name), item('m-view', 'Preview PDF', 'eye', 'All pages, large') + item('download', 'Download Sample PDF', 'file-down', 'With sample records, to print a test page') + item('save-as', 'Save as New Template', 'copy', 'Keep this design under a new name') +
        (inUse(d) ? '' : item('m-use', 'Set as Default', 'check', `Print all new ${PLURAL[S.kind]} with it`)) + item('m-history', 'Earlier versions', 'history', 'View, compare and restore') + item('m-reset', 'Reset to Standard', 'rotate-ccw', 'Print with the standard design again', 'dd-red'));
    },
    'm-view': () => { shut(); ACT['view-pdf'](); },
    'm-use': b => run(b, () => { if (dirty(doc())) throw new Error('Save your changes first.'); return use(S.kind, doc().tpl.id, doc().tpl.name).then(shut); }),
    'm-history': () => { shut(); S.view = 'history'; paint(); },
    'm-reset': () => sure('Reset to Standard?', `New ${PLURAL[S.kind]} are printed in the standard design again. Your own templates stay in the list and can be used again at any time. Patients, plans, invoices and payments are not touched.`, 'Reset to Standard', async () => { const kind = S.kind; await use(kind, 'standard', 'the standard design'); await load(kind, 'standard'); S.docs[kind].sel = null; paint(); refresh(true); }, true),
    't-use': b => run(b, async () => { const t = tpl(b.dataset.id); await use(S.kind, t.id, t.name); if (!dirty(doc())) await load(S.kind, t.id); }),
    't-open': b => ifSaved(() => run(b, async () => { await load(S.kind, b.dataset.id); S.shown = null; await toKind(S.kind); })),
    't-preview': b => { const t = tpl(b.dataset.id); viewer(`${spec().name}: ${t.name}`, [{ load: withDesign({ template: t.id }) }]); },
    't-more': b => {
      const t = tpl(b.dataset.id), item = (act, label, icon, cls) => `<button type="button" class="dd-mi ${cls || ''}" data-act="${act}" data-id="${t.id}">${I(icon, 18)}<span>${label}</span></button>`;
      dialog(E(t.name), item('t-peek', 'Preview', 'eye') + item('t-copy', 'Duplicate', 'copy') + (t.own ? item('t-name', 'Rename', 'pencil') + item('t-del', 'Delete', 'trash-2', 'dd-red') : ''));
    },
    't-peek': b => { shut(); ACT['t-preview'](b); },
    't-copy': b => run(b, async () => { const t = tpl(b.dataset.id); await api(`/${S.kind}/templates`, 'POST', { name: `${t.name} copy`.slice(0, 60), base: t.id }); await reload(); shut(); toast('Duplicated. It is in your templates.'); paint(); }),
    't-name': b => { const t = tpl(b.dataset.id); dialog('Rename', `<label class="dd-f"><span class="dd-l">Name</span><input type="text" id="dd-new" maxlength="60" value="${E(t.name)}"></label>`, 'Save', async () => {
      const name = $('#dd-new').value.trim(); if (!name) return wrong('Give the design a name.');
      const r = await api(`/${S.kind}/templates/${t.id}`, 'PUT', { version: t.version, name }), d = doc(); if (d && d.tpl.id === t.id) Object.assign(d.tpl, { name: r.name, version: r.version }); await reload(); shut(); paint();
    }); },
    't-del': b => { const t = tpl(b.dataset.id), used = S.o.active[S.kind] === t.id; sure(`Delete ${E(t.name)}?`, `${used ? `It is in use: new ${PLURAL[S.kind]} are printed in the standard design from then on. ` : ''}You can bring it back from Earlier versions.`, 'Delete', async () => {
      await api(`/${S.kind}/templates/${t.id}`, 'DELETE'); await reload(); if (doc() && doc().tpl.id === t.id) await load(S.kind, S.o.active[S.kind]); shut(); toast('Deleted.'); paint(); }, true); },
    'h-view': b => run(b, async () => { const v = await version(b.dataset.id); viewer(`${v.name}, ${when(v.updated_at)}`, [{ load: withDesign({ design: v.design }) }]); }),
    'h-compare': b => run(b, async () => { const v = await version(b.dataset.id), now = doc(), diff = differences(v.design, now.design); viewer('Compare', [{ title: `${v.name}, ${when(v.updated_at)}`, load: withDesign({ design: v.design }) }, { title: `On the screen now: ${now.tpl.name}`, load: withDesign({ design: now.design }) }], `<p class="dd-diff"><b>${diff.length ? 'What is different:' : 'Both are the same.'}</b> ${E(diff.join(', '))}</p>`); }),
    'h-restore': b => sure('Restore this version?', 'The design goes back to how it was then. The design of today stays in this list too.', 'Restore', async () => { const kind = S.kind, t = await api(`/${kind}/history/${encodeURIComponent(b.dataset.id)}/restore`, 'POST', {}); await reload(); await load(kind, t.id); shut(); toast(`${t.name} is back.${S.o.active[kind] === t.id ? '' : ' Choose "Set as Default" to print with it.'}`); S.shown = null; await toKind(kind); }),
    'brand-save': b => run(b, saveBrand),
    'brand-apply': () => sure('Apply branding to all documents?', 'The colours, fonts, header and footer of all your designs follow Branding again. Your sections, their order, texts and sizes stay as they are.', 'Apply Branding to All Documents', async () => { await saveBrand(); const r = await api('/branding/apply', 'POST', {}); await reload(); S.docs = {}; await load(S.kind, S.o.active[S.kind]); toast(r.changed ? `Done. ${r.changed} ${r.changed === 1 ? 'design follows' : 'designs follow'} your branding now.` : 'All documents follow your branding already.'); paint(); refresh(true); }),
    'go-clinic': () => close(() => ClinicProfile.openProfile()), 'go-billing': () => close(() => Billing.settings()),
    'pic-del': b => sure('Remove this picture?', 'It is no longer printed.', 'Remove', async () => { await raw('/pictures/' + b.dataset.id, 'DELETE'); if (b.dataset.id === 'alt_logo') S.brand.use_alt_logo = false; await reload(); paint(); refresh(true); }, true),
    'sign-draw': drawSignature, 'ink-clear': () => $('#dd-ink').clear(),
    'sign-del': () => sure('Remove your signature?', 'Plans you approve from now on have an empty line to sign on.', 'Remove', async () => { await raw('/signature', 'DELETE'); await reload(); paint(); }, true),
    'ex-new': () => exercise(), 'ex-edit': b => exercise(S.media.find(m => m.id === b.dataset.id)),
    'ex-del': b => sure('Remove this exercise?', 'Its picture and video are no longer printed. The exercise itself stays in the plans.', 'Remove', async () => { await api('/exercises/' + encodeURIComponent(b.dataset.id), 'DELETE'); S.media = S.media.filter(m => m.id !== b.dataset.id); exercises(); }, true)
  };

  function listen() {
    root.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled && ACT[b.dataset.act]) { e.preventDefault(); ACT[b.dataset.act](b); } else if (e.target.classList.contains('dd-dlg')) shut(); });
    root.addEventListener('input', e => {
      const f = e.target, ref = f.dataset.ref; if (!ref || f.tagName === 'SELECT' || f.type === 'checkbox') return;
      if (f.type === 'range') { const box = f.parentNode; box.querySelector('output').textContent = f.value + f.dataset.unit; const r = box.querySelector('button'); if (r) r.disabled = false; set(ref, +f.value, true); }
      else set(ref, f.value, true);
      if (ref === 's:title' || ref === 's:text') paintLeft();
    });
    root.addEventListener('change', e => {
      const f = e.target, ref = f.dataset.ref;
      if (f.dataset.file) { const file = f.files[0]; f.value = ''; if (file) run(null, async () => { const l = f.closest('label'); l.classList.add('dd-busy'); try { await upload(f.dataset.file, file); } finally { l.classList.remove('dd-busy'); } }); }
      else if (f.id === 'dd-bills') run(f, async () => { try { await api('/signature', 'PATCH', { bills: f.checked }); S.o.has.signature_on_bills = f.checked; } catch (x) { f.checked = !f.checked; throw x; } });
      else if (f.classList.contains('dd-which')) run(null, async () => { S.kind = f.value; if (!S.docs[S.kind]) await load(S.kind, S.o.active[S.kind]); S.page = 1; S.shown = null; paintTools(); refresh(true); });
      else if (ref && f.tagName === 'SELECT') set(ref, JSON.parse(f.value));
      else if (ref && f.type === 'checkbox') set(ref, f.checked);
      else if (ref && f.type === 'color') paintRight();
    });
    root.addEventListener('toggle', e => { if (e.target.dataset && e.target.dataset.group && S) S.open[e.target.dataset.group] = e.target.open; }, true);
    root.addEventListener('pointerdown', e => { const g = e.target.closest('.dd-grip'); if (g) dragStart(e, g); });
    root.keys = e => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox';
      if (e.target.classList.contains('dd-grip') && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const id = e.target.closest('li').dataset.id; e.preventDefault(); moveTo(id, doc().design.sections.findIndex(s => s.id === id) + (e.key === 'ArrowUp' ? -1 : 1)); const g = $(`li[data-id="${id}"] .dd-grip`); if (g) g.focus();
      } else if ((e.ctrlKey || e.metaKey) && !typing && /^[zy]$/i.test(e.key) && S.view === 'doc' && doc() && S.o.can_edit) { e.preventDefault(); e.key.toLowerCase() === 'y' || e.shiftKey ? ACT.redo() : ACT.undo(); }
      else if (e.key === 'Escape') { e.stopPropagation(); back(); }
      else if (e.key === 'Enter' && e.target.closest('.dd-dlg') && e.target.tagName === 'INPUT' && ok) { e.preventDefault(); const b = $('.dd-dlg [data-act="dlg-ok"]'); if (b) b.click(); }
      else if (e.key === 'Tab') {      // the keyboard stays inside the open layer
        const box = [$('.dd-dlg'), $('.dd-over')].find(x => !x.hidden) || root, all = $$('button, input, select, textarea, summary, [tabindex="0"]', box).filter(x => !x.disabled && x.tabIndex >= 0 && x.offsetParent);
        const first = all[0], last = all[all.length - 1]; if (!first) return;
        if (!box.contains(document.activeElement)) { e.preventDefault(); return first.focus(); }
        if (e.shiftKey ? document.activeElement === first : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      }
    };
    document.addEventListener('keydown', root.keys);      // on the document: a redrawn button has lost the keyboard
    $('.dd-pages').addEventListener('scroll', paged, { passive: true });
  }

  // ------------------------------------------------------------------ open and close
  /** Escape and the phone's Back button: close what is on top. False = nothing was left to close. */
  function back() {
    if (!$('.dd-dlg').hidden) return shut(), true;
    if (!$('.dd-over').hidden) return over(), true;
    if (S.sheet) return ACT.sheet({ dataset: { id: '' } }), true;
    if (S.o && (S.view === 'templates' || S.view === 'history')) return ACT['to-doc'](), true;
    close(); return false;
  }
  const anyDirty = () => !!S && !!S.o && (Object.values(S.docs).some(dirty) || brandDirty());

  async function open(kind) {
    if (root) return;
    root = document.createElement('div'); root.id = 'dd-root'; root.className = 'dd-root'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'PDF and Invoice Design');
    document.body.appendChild(root); document.body.classList.add('dd-open');
    S = { kind: kind || 'treatment', view: 'doc', docs: {}, sheet: '', zoom: 1, page: 1, shown: null, open: { content: true, page: true, 'b-clinic': true, 'b-logo': true } };
    history.pushState({ designer: 1 }, '');
    shell(); listen(); $('.dd-x').focus({ preventScroll: true });
    const me = S;
    try { const o = await api(''); if (S !== me) return; S.o = o; S.brand = copy(o.branding); await toKind(S.kind); }
    catch (e) { if (S === me) $('.dd-pages').innerHTML = `<div class="dd-wait">${I('triangle-alert', 30)}${E(e.message || 'Could not load your designs.')}<button type="button" class="ds-btn ds-btn-primary" id="dd-retry">Try again</button></div>`; const r = $('#dd-retry'); if (r) r.onclick = () => { gone(); open(kind); }; }
  }
  function gone() {
    clearTimeout(timer); if (root) { document.removeEventListener('keydown', root.keys); root.remove(); } root = null; S = null; document.body.classList.remove('dd-open');
    if (history.state && history.state.designer) { leaving = true; history.back(); }
  }
  function close(then) {
    const go = () => { gone(); if (then) then(); };
    if (!anyDirty()) return go();
    const names = S.o.kinds.filter(k => dirty(S.docs[k.id])).map(k => k.name).concat(brandDirty() ? ['Branding'] : []);
    dialog('Leave without saving?', `<p>Your changes are not saved yet: <b>${E(names.join(', '))}</b>.</p>`, 'Leave without saving', () => go(), { red: true, no: 'Stay here' });
  }
  window.addEventListener('popstate', () => {
    if (leaving) { leaving = false; return; }
    if (!root) return;
    history.pushState({ designer: 1 }, ''); back();
  });
  window.addEventListener('beforeunload', e => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } });
  let resized = null;
  window.addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(() => { if (S && S.shown) show(S.shown); }, 250); });

  window.DocDesigner = { open, get isOpen() { return !!root; } };
})();
