/* What the signed-in person may open and do, and More > Staff Access & Permissions.
 *
 * The server decides for every request (backend/app/permissions.py). Here it only keeps the screen tidy:
 *   data-can="billing.create"          the element is shown only to people who have it (several = all of them)
 *   Access.can('billing.create')       the same in code
 * A change by the clinic owner arrives without signing in again: every answer of the server carries the number of the last
 * change (X-Access-Version). When it is a new one, the app asks for the new access and redraws its menus. */
(function () {
  'use strict';
  const { E, I } = window.Page;
  const SECTION = { register: 'patients.register', assessment: 'assessments.view', 'treatment-plan': 'plans.view', billing: 'billing.view' };
  const DESIGNATION = m => m.designation_label || m.role;
  let asking = null, style = null;

  const mine = () => (window.currentUser && window.currentUser.access) || null;
  /** Until the server has said it (an old saved sign-in), nothing is hidden: the server still refuses what is not allowed. */
  const can = (...keys) => { const no = (mine() || {}).denied || []; return !keys.some(k => no.includes(k)); };
  const isOwner = () => !!window.currentUser && window.currentUser.clinic_role === 'owner';

  function apply() {
    const a = mine();
    if (!style) { style = document.createElement('style'); style.id = 'access-css'; document.head.appendChild(style); }
    // A style rule instead of a walk over the page: it also counts for everything that is drawn later
    const no = (a && a.denied) || [];
    style.textContent = no.length ? no.map(k => `[data-can~="${k}"]`).join(',') + '{display:none!important}' : '';
    const s = document.querySelector('#app-section .section.active');
    if (s && SECTION[s.id] && !can(SECTION[s.id]) && window.DSShell) window.DSShell.go('dashboard');
    document.dispatchEvent(new CustomEvent('access-changed'));
  }
  /** Asks the server what is allowed now. */
  function refresh() {
    if (asking || !window.currentUser) return asking || Promise.resolve();
    const uid = window.currentUser.id;
    asking = API.me().then(me => {
      const u = window.currentUser; if (!u || u.id !== uid) return;
      const old = JSON.stringify(mine() || {}), title = (mine() || {}).title;
      u.access = me.access; u.clinic_role = me.clinic_role; u.full_name = me.full_name || u.full_name;
      try { localStorage.setItem('mb_user', JSON.stringify(u)); } catch (_) {}
      if (old === JSON.stringify(me.access)) return;
      apply();
      window.showToast(title && title !== me.access.title ? `You are now ${E(me.access.title)} in this clinic.` : 'The clinic changed what you can open and do.', 'info');
      if (typeof loadDashboard === 'function') loadDashboard();
    }).catch(() => {}).finally(() => { asking = null; });
    return asking;
  }
  /** Called by API for every answer of the server. */
  function seen(version) {
    const a = mine(); last = Date.now();
    if (version !== null && a && Number(version) !== a.version) refresh();
  }

  /** Opening a page that is not allowed says so instead of showing an empty one. */
  function hookShow() {
    const orig = window.show;
    if (typeof orig !== 'function' || orig.access) return;
    window.show = function (id) {
      if (SECTION[id] && !can(SECTION[id])) { window.showToast('You don\'t have access to this page. The clinic owner can switch it on for you.', 'warning'); return; }
      return orig.apply(this, arguments);
    };
    window.show.access = true;
  }

  // ------------------------------------------------------------------ More > Staff Access & Permissions
  const api = (path, method, body) => API._fetch('/access' + path, method || 'GET', body || null);
  const STATUS = { full: ['Full access', 'ok'], default: ['Usual access', 'info'], custom: ['Own access', 'warn'], none: ['No access', 'off'] };
  let cat = null, rows = [], page = null, tab = 'staff', query = '';

  async function open() {
    tab = 'staff'; query = '';
    page = window.Page.open({ title: 'Staff Access & Permissions', sub: 'What each person can open and do', act: {
      load, tab: b => { tab = b.dataset.id; load(); },
      person: b => openPerson(b.dataset.id),
      find: b => { query = b.value; list(); },
      team: () => window.ClinicProfile.openTeam(open),
    } });
    await load();
  }

  async function load() {
    const p = page; p.tabs([['staff', 'Staff'], ['history', 'History']], tab);
    p.wait();
    try {
      if (!cat) cat = await api('/catalogue');
      if (tab === 'history') { const h = await api('/history'); if (p.open && tab === 'history') p.body.innerHTML = historyHtml(h, true); return; }
      rows = await api('/staff'); if (!p.open) return;
    } catch (err) { if (p.open) p.fail(err, 'load'); return; }
    p.body.innerHTML = `<div class="sa-head"><label class="pg-search">${I('search', 17)}<input type="search" data-input="find" placeholder="Search by name, email or designation" aria-label="Search staff" value="${E(query)}"></label>
      <button type="button" class="ds-btn ds-btn-soft" data-act="team" data-can="staff.manage">${I('user-plus', 16)}<span>Add or remove staff</span></button></div>
      <p class="pg-note">${I('info', 16)}<span>A designation gives a person its usual access. You can change every single switch for one person, and nobody else changes with it. A change works at once, without signing in again.</span></p><div class="sa-list"></div>`;
    list();
  }

  function list() {
    const box = page.$('.sa-list'); if (!box) return;
    const q = query.trim().toLowerCase(), found = rows.filter(m => !q || [m.full_name, m.email, DESIGNATION(m)].join(' ').toLowerCase().includes(q));
    box.innerHTML = found.map(m => {
      const [label, tone] = STATUS[m.status] || STATUS.default;
      return `<button type="button" class="sa-row" data-act="person" data-id="${E(m.user_id)}">${window.Page.face(m, 46)}
        <span class="sa-who"><b>${E(m.full_name || m.email)}${m.you ? '<em>You</em>' : ''}</b><small>${E(DESIGNATION(m))}</small>
        <small class="sa-last">${m.updated_at ? `Changed ${E(window.Page.when(m.updated_at))}${m.updated_by ? ` by ${E(m.updated_by)}` : ''}` : 'Not changed yet'}</small></span>
        <span class="sa-state"><span class="ds-pill ${tone}">${label}</span><small>${m.enabled} of ${m.total} on</small></span>${I('chevron-right', 18)}</button>`;
    }).join('') || `<p class="pg-none">Nobody matches "${E(query)}".</p>`;
    if (!q && rows.length === 1) box.insertAdjacentHTML('beforeend', window.DS.empty({ icon: 'users', title: 'You are the only one here', text: 'Add your staff with their email and designation. They appear here as soon as they sign in.' }));
    window.Page.faces(box);
  }

  function historyHtml(h, names) {
    return h.length ? `<ol class="sa-hist">${h.map(r => `<li><span class="sa-hi">${I(r.note ? 'user' : 'shield-check', 16)}</span><div>
      <b>${names ? E(r.name) : E(r.note || `${r.changes.length} ${r.changes.length === 1 ? 'change' : 'changes'}`)}</b>
      ${names && r.note ? `<span>${E(r.note)}</span>` : ''}
      <ul>${r.changes.map(c => `<li class="${c.new ? 'on' : 'off'}">${I(c.new ? 'circle-check' : 'circle-x', 15)}<span>${E(c.label)}</span><small>${c.old ? 'on' : 'off'} → ${c.new ? 'on' : 'off'}</small></li>`).join('')}</ul>
      ${r.reason ? `<span class="sa-why">Reason: ${E(r.reason)}</span>` : ''}
      <small>${E(window.Page.when(r.at))} by ${E(r.by_name)}</small></div></li>`).join('')}</ol>`
      : window.DS.empty({ icon: 'history', title: 'No changes yet', text: 'Every change of access is kept here: who changed what, for whom and when.' });
  }

  async function openPerson(uid) {
    let m = null, on = new Set(), groups = new Set(), first = true;
    const item = {}; cat.groups.forEach(g => g.items.forEach(i => { item[i.key] = i; }));
    const dirty = () => m ? Object.keys(item).filter(k => on.has(k) !== m.on.includes(k)) : [];
    const locked = k => !m.can_change || m.locked.includes(k);
    const p = window.Page.open({ title: 'Access', cls: 'sa-page',
      leave: async () => !dirty().length || !!(await window.Page.ask({ title: 'Leave without saving?', html: `<p>You changed ${dirty().length} ${dirty().length === 1 ? 'switch' : 'switches'} and did not save yet.</p>`, ok: 'Leave without saving', cancel: 'Stay here', danger: true })),
      onClose: () => { if (page && page.open) load(); },
      act: {
        read, save, all: () => many(true), none: () => many(false),
        undo: () => { on = new Set(m.on); draw(); },
        reset: async () => {
          if (!await window.Page.ask({ title: 'Back to the usual access?', html: `<p>${E(m.full_name)} gets the usual access of <b>${E(DESIGNATION(m))}</b>. Your own changes for this person are taken back.</p>`, ok: 'Reset to role defaults' })) return;
          m = await window.AccountScreens.withReauth(() => api(`/staff/${uid}/reset`, 'POST', { version: m.version })); saved();
        },
        flip: b => flip(b.dataset.id),
        past: async () => {
          const h = await api('/history?user_id=' + encodeURIComponent(uid));
          window.Page.ask({ title: `Changes for ${m.full_name}`, wide: true, html: historyHtml(h, false), ok: '', cancel: 'Close' });
        },
        role: async () => { if (await window.Team.designation({ user_id: uid, full_name: m.full_name, designation: m.designation }, cat, m.on)) { await read(); } },
      } });
    p.el.addEventListener('toggle', e => { const g = e.target.dataset.group; if (g) e.target.open ? groups.add(g) : groups.delete(g); }, true);
    await read();

    async function read() {
      p.wait();
      try { m = await api('/staff/' + uid); } catch (err) { if (p.open) p.fail(err, 'read'); return; }
      if (!p.open) return;
      on = new Set(m.on); if (first) cat.groups.slice(0, 1).forEach(g => groups.add(g.key)); first = false;
      p.title(m.full_name || m.email, DESIGNATION(m)); draw();
    }
    function saved() { on = new Set(m.on); draw(); window.showToast(`Saved. ${E(m.full_name)}'s access is changed from now on.`, 'success'); }

    /** On: also what it needs. Off: also what can't work without it. */
    function flip(k) {
      if (locked(k)) return;
      const also = [], turn = !on.has(k), todo = [k];
      while (todo.length) {
        const x = todo.pop(); if (on.has(x) === turn) continue;
        if (turn && locked(x)) { window.showToast(`This needs "${E(item[x].label)}", which only the clinic owner can switch on.`, 'warning'); return; }
        also.push(x);
        turn ? todo.push(...item[x].requires) : todo.push(...Object.keys(item).filter(y => on.has(y) && item[y].requires.includes(x)));
      }
      also.forEach(x => turn ? on.add(x) : on.delete(x));
      const more = also.filter(x => x !== k).map(x => item[x].label);
      if (more.length) window.showToast(`Also switched ${turn ? 'on, because it is needed' : 'off, because it can\'t work alone'}: ${E(more.join(', '))}.`, 'info');
      draw(k);
    }
    function many(turn) { Object.keys(item).forEach(k => { if (!locked(k)) turn ? on.add(k) : on.delete(k); }); draw(); }

    async function save() {
      const ch = dirty(), risky = ch.filter(k => on.has(k) && item[k].sensitive), gone = !on.size;
      if (!ch.length) return;
      const li = ks => `<ul class="sa-ask">${ks.map(k => `<li class="${on.has(k) ? 'on' : 'off'}">${I(on.has(k) ? 'circle-check' : 'circle-x', 15)}${E(item[k].label)}</li>`).join('')}</ul>`;
      const v = await window.Page.ask({ title: `Save ${ch.length} ${ch.length === 1 ? 'change' : 'changes'} for ${m.full_name}?`, wide: true, ok: 'Save changes',
        html: `${risky.length ? `<div class="pg-note warn">${I('triangle-alert', 17)}<span>Please check: ${risky.length === 1 ? 'this one gives' : 'these give'} access to private or important things.</span></div>${li(risky)}` : ''}
          ${gone ? `<div class="pg-note warn">${I('triangle-alert', 17)}<span>Everything is off. ${E(m.full_name)} can still sign in, but opens nothing.</span></div>` : ''}
          ${ch.length > risky.length ? li(ch.filter(k => !risky.includes(k))) : ''}
          <label class="pg-f"><span>Reason <i>optional, kept in the history</i></span><input type="text" name="reason" maxlength="200" placeholder="For example: also works at the front desk"></label>` });
      if (!v) return;
      try { m = await window.AccountScreens.withReauth(() => api('/staff/' + uid, 'PUT', { on: [...on], version: m.version, reason: v.reason })); }
      catch (err) {
        if (err.code !== 'stale_version') throw err;
        await window.Page.ask({ title: 'Someone else changed this just now', html: '<p>The newest switches are loaded. Please look at them and make your change again.</p>', ok: 'OK', cancel: '' });
        await read(); return;
      }
      saved();
    }

    function draw(focus) {
      const top = p.scroll.scrollTop, ch = dirty(), usual = new Set(m.defaults), other = Object.keys(item).filter(k => on.has(k) !== usual.has(k)).length;
      const can = m.can_change;
      p.body.innerHTML = `<div class="sa-card">${window.Page.face(m, 58)}<div class="sa-who"><b>${E(m.full_name || m.email)}</b><small>${E(m.email)}</small>
          <span class="sa-desig"><span class="ds-pill info">${E(DESIGNATION(m))}</span>${can ? `<button type="button" class="pg-link" data-act="role" data-can="staff.manage">Change designation</button>` : ''}</span></div>
          <div class="sa-num"><b>${on.size}</b><small>of ${m.total} on</small></div></div>
        ${m.owner ? `<p class="pg-note">${I('shield-check', 16)}<span>The clinic owner always has full access. It can't be changed.</span></p>` : ''}
        ${!can && !m.owner ? `<p class="pg-note">${I('lock', 16)}<span>${m.you ? 'Nobody can change their own access.' : 'Only the clinic owner can change this person\'s access.'}</span></p>` : ''}
        ${can ? `<p class="pg-note ${other ? 'warn' : ''}">${I(other ? 'pencil' : 'circle-check', 16)}<span>${other ? `${other} ${other === 1 ? 'switch differs' : 'switches differ'} from the usual access of ${E(DESIGNATION(m))}. They are marked.` : `This is the usual access of ${E(DESIGNATION(m))}.`}</span></p>
        <div class="sa-bulk"><button type="button" class="ds-btn ds-btn-soft" data-act="all">Enable all</button><button type="button" class="ds-btn ds-btn-soft" data-act="none">Disable all</button>
          <button type="button" class="ds-btn ds-btn-soft" data-act="reset" ${m.custom || other ? '' : 'disabled'}>${I('rotate-ccw', 15)}<span>Reset to role defaults</span></button>
          <button type="button" class="ds-btn ds-btn-soft" data-act="past" data-can="access.history">${I('history', 15)}<span>History</span></button></div>` : ''}
        ${cat.groups.map(g => {
          const n = g.items.filter(i => on.has(i.key)).length;
          return `<details class="sa-group" data-group="${g.key}" ${groups.has(g.key) ? 'open' : ''}><summary><span class="sa-gi">${I(g.icon, 18)}</span><b>${E(g.title)}</b><span class="sa-count ${n === g.items.length ? 'full' : n ? 'some' : ''}">${n} of ${g.items.length}</span>${I('chevron-down', 18)}</summary>
          <div>${g.items.map(i => `<button type="button" role="switch" class="sa-sw ${on.has(i.key) ? 'on' : ''}" aria-checked="${on.has(i.key)}" data-act="flip" data-id="${i.key}" ${locked(i.key) ? 'disabled' : ''}>
            <span class="sa-dot">${I(on.has(i.key) ? 'check' : 'minus', 14)}</span><span class="sa-t"><b>${E(i.label)}${i.sensitive ? `<i title="Private or important">${I('lock', 13)}</i>` : ''}</b>${i.help ? `<small>${E(i.help)}</small>` : ''}
            ${on.has(i.key) !== usual.has(i.key) ? `<em>${usual.has(i.key) ? 'Usually on' : 'Usually off'} for ${E(DESIGNATION(m))}</em>` : ''}</span><span class="sa-switch" aria-hidden="true"></span></button>`).join('')}</div></details>`;
        }).join('')}`;
      p.foot(can && ch.length ? `<span>${ch.length} ${ch.length === 1 ? 'change' : 'changes'} not saved</span><button type="button" class="ds-btn ds-btn-soft" data-act="undo">Undo</button><button type="button" class="ds-btn ds-btn-primary" data-act="save">Save changes</button>` : '');
      p.scroll.scrollTop = top; window.Page.faces(p.body);
      if (focus) { const b = p.$(`[data-act=flip][data-id="${focus}"]`); if (b) b.focus({ preventScroll: true }); }
    }
  }

  document.addEventListener('DOMContentLoaded', hookShow);
  if (document.readyState !== 'loading') hookShow();
  // A quiet look while the app is on the screen, so a change also reaches someone who is only reading. It brings new messages too.
  // Somebody who was removed from the clinic is signed out by it, also when they only look at the screen or tap on something.
  setInterval(() => { if (!document.hidden && window.currentUser) tick(20000); }, 30000);
  document.addEventListener('pointerdown', () => { if (window.currentUser) tick(4000); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.currentUser) tick(1000); });
  let last = 0;
  /** Not when the server answered something less than `pause` milliseconds ago. */
  function tick(pause) {
    if (Date.now() - last < pause) return;
    last = Date.now();
    if (window.Notices) window.Notices.look(); else refresh();
  }

  window.Access = { can, isOwner, apply, refresh, seen, open, openPerson: async uid => { if (!cat) cat = await api('/catalogue'); return openPerson(uid); },
    catalogue: async () => cat || (cat = await api('/catalogue')), onSignedIn: apply };
})();
