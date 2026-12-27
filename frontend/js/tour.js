/* Move Better guided tour, first-visit tips and Help centre.
 *
 * - The tour starts by itself once for a user who has never started it (after clinic setup is done),
 *   resumes where it stopped if the app was closed mid-tour, and never repeats once skipped or finished.
 *   It can be restarted any time from Help & guides.
 * - There are two tours: one for those who run the clinic (owner, administrator, doctors who watch over others) and one for staff.
 *   Each is remembered on its own ("tour3-clinic", "tour3-staff"), so somebody who works in two clinics sees the right one in each.
 *   People who took the tour of an earlier version are offered the new one, once.
 * - The tour walks through the app itself: it opens the menu and the pages, and a tap on the highlighted button is the same as Next.
 * - State lives on the user's own profile (PATCH /api/auth/me {onboarding}) so it follows them to
 *   every device, with a local copy for speed. It holds UI state only, never patient data.
 * - Every highlighted element is a real control in the app. A step names the permission it needs (`can`), so nobody is shown
 *   something they may not open.
 */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var I = function (n, s, c) { return window.DS ? DS.icon(n, s || 18, c) : ''; };
  var E = function (t) { return window.DS ? DS.esc(t) : String(t); };

  /* ---------------- persisted state ---------------- */
  var st = { status: 'not_started', step: 0, tips_seen: [] }, uid = '', loaded = false, saveTimer = null;
  function user() { return window.currentUser || {}; }
  function can(k) { return window.Access.can(k); }
  function clinical() { return can('assessments.view') && can('plans.view'); }
  function localKey() { return 'ds_tour_' + uid; }
  function readLocal() { try { return JSON.parse(localStorage.getItem(localKey()) || 'null'); } catch (e) { return null; } }
  function writeLocal() { try { localStorage.setItem(localKey(), JSON.stringify(st)); } catch (e) { /* private mode */ } }
  function save(now) {
    st.updated_at = new Date().toISOString();
    writeLocal();
    clearTimeout(saveTimer);
    var send = function () {
      if (typeof API === 'undefined' || !API._fetch) return;
      API._fetch('/auth/me', 'PATCH', { onboarding: { status: st.status, step: st.step, tour: st.tour || '', tips_seen: st.tips_seen.slice(0, 30), updated_at: st.updated_at } })
        .catch(function () { /* kept locally; sent again on the next change */ });
    };
    if (now) send(); else saveTimer = setTimeout(send, 800);
  }
  async function load() {
    uid = user().id || user().uid || '';
    if (!uid) return false;
    var local = readLocal();
    if (local) st = Object.assign(st, local);
    try {
      var me = await API.me();
      var server = me && me.onboarding;
      if (server && server.status) {
        // the newer of the two wins (another device may have finished the tour)
        if (!local || !local.updated_at || (server.updated_at || '') >= local.updated_at) st = Object.assign({ tips_seen: [] }, server);
        else save(true);
      } else if (local && local.status && local.status !== 'not_started') save(true);
    } catch (e) { /* offline: local copy decides */ }
    st.tips_seen = Array.isArray(st.tips_seen) ? st.tips_seen : [];
    loaded = true;
    return true;
  }

  /* ---------------- tour steps (real screens, real controls) ---------------- */
  function go(id) { if (window.DSShell) DSShell.go(id); else if (typeof window.show === 'function') window.show(id, null); }
  function wide() { return window.innerWidth >= 1024; }
  function runsClinic() { return window.Access.isOwner() || ['clinic.edit', 'staff.manage', 'access.manage', 'monitoring.view'].some(can); }
  function kind() { return runsClinic() ? 'clinic' : 'staff'; }
  function doneKey() { return 'tour3-' + kind(); }

  /* A step: `screen` = the page of the app, `menu` = a row of the More menu, `page` = a full page that is opened for it.
   * `target` = what is highlighted, `can` = the permission it needs, `staff` = not for the owner. */
  function STEPS() {
    var parts = (user().full_name || '').trim().split(/\s+/).filter(Boolean), boss = runsClinic();
    var name = !parts.length ? '' : /^dr\.?$/i.test(parts[0]) ? 'Dr. ' + (parts[parts.length - 1] || '') : parts[0];
    var MON = 'Monitoring', ACC = 'Access';
    var all = [
      { id: 'welcome', center: true, art: 'welcome', title: 'Welcome' + (name ? ', ' + name : ''),
        body: boss ? 'A short walk through your clinic\'s app, on the real pages. Start at the beginning, or tap the part you want to see.'
          : 'A short walk through the pages you work with. Start at the beginning, or tap the part you want to see.' },

      { part: 'Your day', ic: 'house', id: 'dash', screen: 'dashboard', target: '[data-tour=dash-hero]', icon: 'house', title: boss ? 'Your clinic today' : 'Your day',
        body: 'Today in one look, with buttons for what you do most.' },
      { id: 'dash-board', can: 'appointments.view', screen: 'dashboard', target: '[data-tour=dash-board]', icon: 'calendar-days', title: 'Appointments',
        body: 'Choose Today, Tomorrow, This Week or a date.' + (can('appointments.status') ? ' When a session is over, mark it here as Completed or Missed. Patient progress and reports count from this.' : ' Tap View to open the patient.') },
      { id: 'bell', screen: 'dashboard', target: '#a-bell', icon: 'bell', title: 'Notifications',
        body: 'The number shows what is new: questions, answers, concerns about a patient' + (can('recovery.submit') ? ', and sessions that still need your recovery update.' : ' and patient feedback.') },

      { part: 'Patients', ic: 'user-plus', id: 'register', can: 'patients.register', screen: 'register', target: '[data-tour=nav-register]', icon: 'user-plus', title: 'Register a patient',
        body: 'Fill in the personal details and save. Then book the first appointment, now or later from the dashboard.' },
      { id: 'assess', can: 'assessments.view', screen: 'assessment', target: '[data-tour=as-picker]', icon: 'clipboard-list', title: 'Assessment',
        body: 'Search the patient. Then scan the paper sheet, fill the form or speak. A completed assessment opens the way to the treatment plan.' },
      { id: 'plan', can: 'plans.view', screen: 'treatment-plan', target: '[data-tour=plan-pick]', icon: 'clipboard-check', title: 'Treatment plan',
        body: can('plans.generate') ? 'Choose a patient and add your own instructions. The Treatment Assistant asks for what is missing, then prepares strategy, phases, exercises and home programme.'
          : 'Choose a patient to read the approved plan: strategy, phases, exercises, home programme and safety.' },
      { id: 'approve', can: 'plans.approve', screen: 'treatment-plan', target: '[data-tour=plan-pick]', icon: 'calendar-days', title: 'Approve and book',
        body: 'Change what you want, then approve the plan with the fee. After that you choose the staff member and book all sessions in one go. The PDFs for the patient are at the bottom.' },
      { id: 'write', can: 'recovery.submit', page: 'Notices', arg: 'write', target: '.nt-page .pg-tabs', icon: 'pencil', title: 'Recovery updates',
        body: 'After each session write a short update: how the patient is, pain from 0 to 10 and your comment. The sessions still waiting for one are under To write. ' + (can('monitoring.review') ? '' : 'You can also ask a doctor a question here.') },

      { part: 'Billing', ic: 'receipt-indian-rupee', id: 'billing', can: 'billing.view', screen: 'billing', target: '[data-tour=nav-billing]', icon: 'receipt-indian-rupee', title: 'Billing',
        body: 'Make an invoice from finished sessions, send it by email and record payments.' + (can('billing.prices') ? ' Prices, GST and how patients pay are under Settings here.' : '') },

      { part: 'Monitoring', ic: 'chart-no-axes-combined', id: 'mon-menu', can: 'monitoring.view', screen: 'dashboard', menu: 'menu-monitoring', icon: 'chart-no-axes-combined', title: 'Staff & Patient Monitoring',
        body: 'Everything else is under More. This page shows how your patients and your staff are doing.' },
      { id: 'mon-overview', can: 'monitoring.view', page: MON, arg: 'overview', target: '.mo-page .mo-cards', icon: 'chart-no-axes-combined', title: 'The clinic in numbers',
        body: 'Patients under treatment, plans, sessions and who needs attention. Tap a number to see what is behind it.' },
      { id: 'mon-staff', can: 'monitoring.staff', page: MON, arg: 'staff', target: '.mo-page .pg-tabs [data-id=staff]', icon: 'users', title: 'Staff activity and performance',
        body: 'For each person: patients, sessions completed, updates still to write and feedback. Open somebody to see the details. Nobody is ranked.' },
      { id: 'mon-recovery', can: 'monitoring.recovery', page: MON, arg: 'recovery', target: '.mo-page .pg-tabs [data-id=recovery]', icon: 'heart-pulse', title: 'Patient recovery and progress',
        body: 'The updates your staff wrote after the sessions. Under Attention you find patients who get worse, missed sessions or have no update.' },

      { part: 'Your team', ic: 'shield-check', id: 'team', can: 'staff.manage', screen: 'dashboard', menu: 'menu-clinic', icon: 'users', title: 'Your team is in the Clinic Profile',
        body: 'On its last page, Team, you add people with the email they will sign in with and their designation. When you remove somebody, they lose access at once.' },
      { id: 'acc-menu', can: 'access.manage', screen: 'dashboard', menu: 'menu-access', icon: 'shield-check', title: 'Staff Access & Permissions',
        body: 'You decide for each person what they can open and do.' },
      { id: 'acc-page', can: 'access.manage', page: ACC, target: '.pg .sa-list', icon: 'shield-check', title: 'One switch for everything',
        body: 'Open a person and switch things on or off. It works at once, without signing in again. History shows who changed what.' },

      { part: boss ? 'Your clinic' : 'Your profile', ic: boss ? 'building-2' : 'user', id: 'clinic', can: 'clinic.edit', screen: 'dashboard', menu: 'menu-clinic', icon: 'building-2', title: 'Clinic Profile',
        body: 'Your logo, clinic name and letterhead. The app, your PDFs and emails take their look from them. Hours, services and equipment are here too.' },
      { id: 'design', can: 'documents.design', screen: 'dashboard', menu: 'menu-design', icon: 'layout-template', title: 'PDF and Invoice Design',
        body: 'Choose how treatment plans, invoices and receipts look: sections, colours, texts and your signature, with a live preview.' },
      { id: 'profile-menu', staff: true, screen: 'dashboard', menu: 'menu-profile', icon: 'user', title: 'Staff Profile',
        body: 'Everything about you is under More. Your own profile is here.' },
      { id: 'profile-page', staff: true, page: 'StaffProfile', target: '.pg .sp-top', icon: 'user', title: 'Keep your profile complete',
        body: 'Add a photo, your phone number, date of birth and address. The bar shows what is still missing. The clinic gives you your designation.' },
      { id: 'switch', screen: 'dashboard', menu: 'menu-switch', icon: 'arrow-left-right', title: 'Switch Clinic',
        body: 'Do you work in more than one clinic with the same email? Choose the other one here and sign in again. Each clinic keeps its own data.' },
      { id: 'done', screen: 'dashboard', target: '#a-help', icon: 'circle-check', title: 'You\'re all set',
        body: 'Tap this button any time for short guides, answers to common questions, or to take this tour again.', finish: true }
    ];
    // Every step belongs to the part named last; a part starts at its first step that is left
    var part = '', ic = '', last = '';
    all.forEach(function (s) { if (s.part) { part = s.part; ic = s.ic; } s.part = part; s.ic = ic; });
    all = all.filter(function (s) { return (!s.can || can(s.can)) && (!s.staff || !window.Access.isOwner()); });
    all.forEach(function (s) { s.starts = !!s.part && s.part !== last; last = s.part; });
    return all;
  }

  /* ---------------- tour UI ---------------- */
  var root = null, steps = [], idx = 0, lastFocus = null, rafId = 0;
  function build() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'ds-tour'; root.className = 'ds-tour';
    root.innerHTML = '<div class="ds-tour-scrim"></div><div class="ds-tour-spot" aria-hidden="true"></div>' +
      '<div class="ds-tour-card" role="dialog" aria-modal="true" aria-labelledby="ds-tour-t" tabindex="-1"></div>';
    document.body.appendChild(root);
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) {   // a tap on the highlighted button does what Next does
        var box = $('.ds-tour-spot', root).getBoundingClientRect(), s = steps[idx];
        if (!e.target.closest('.ds-tour-card') && !s.center && !root.classList.contains('centered') && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) next();
        return;
      }
      var a = b.getAttribute('data-act');
      if (a === 'next') next(); else if (a === 'back') back(); else if (a === 'skip') skip(); else if (a === 'finish') finish();
      else if (a === 'goto') showStep(+b.getAttribute('data-i'));
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); skip(); }
      else if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'Tab') {   // keep focus inside the card
        var f = root.querySelectorAll('.ds-tour-card button'); if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true });
    return root;
  }
  function targetEl(s) {
    var sel = typeof s.target === 'function' ? s.target() : s.target;
    var el = sel ? $(sel) : null;
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return (r.width || r.height) && getComputedStyle(el).visibility !== 'hidden' ? el : null;
  }
  function place() {
    if (!root) return;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(function () {
      if (!root) return;      // closed in the meantime
      var s = steps[idx], card = $('.ds-tour-card', root), spot = $('.ds-tour-spot', root);
      var el = s && !s.center ? targetEl(s) : null;
      root.classList.toggle('centered', !el);
      if (!el) { spot.style.opacity = '0'; card.style.left = card.style.top = ''; return; }
      var r = el.getBoundingClientRect(), pad = 6;
      var top = Math.max(4, r.top - pad), left = Math.max(4, r.left - pad);
      var w = Math.min(window.innerWidth - left - 4, r.width + pad * 2), h = Math.min(window.innerHeight - top - 4, r.height + pad * 2, window.innerHeight * .44);   // the top of something tall is enough
      var free = window.innerHeight - top - card.offsetHeight - 26;                 // and the card still fits below it
      if (h > window.innerHeight * .3 && h > free && free > 90) h = free;
      spot.style.opacity = '1';
      spot.style.transform = 'translate(' + left + 'px,' + top + 'px)';
      spot.style.width = w + 'px'; spot.style.height = h + 'px';
      var cw = card.offsetWidth, ch = card.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, gap = 12;
      var cy, cx;
      if (vw < 640) {   // phones: dock above or below the highlight
        cx = 12;
        cy = (top + h / 2 > vh / 2) ? Math.max(12, top - ch - gap) : Math.min(vh - ch - 12, top + h + gap);
      } else {
        var below = top + h + gap, above = top - ch - gap, right = left + w + gap;
        if (below + ch < vh - 8) { cy = below; cx = left; }
        else if (above > 8) { cy = above; cx = left; }
        else if (right + cw < vw - 8) { cx = right; cy = Math.max(12, Math.min(vh - ch - 12, top)); }
        else { cx = (vw - cw) / 2; cy = Math.max(12, (vh - ch) / 2); }
        cx = Math.max(12, Math.min(vw - cw - 12, cx));
      }
      card.style.left = cx + 'px'; card.style.top = cy + 'px';
    });
  }
  function render() {
    var s = steps[idx], card = $('.ds-tour-card', root), n = steps.length;
    var pct = Math.round(((idx + 1) / n) * 100);
    var head = s.center
      ? '<div class="ds-tour-art">' + (window.DS ? DS.art(s.art) : '') + '</div>'
      : '<div class="ds-tour-ic">' + I(s.icon, 20) + '</div>';
    card.innerHTML =
      '<div class="ds-tour-top"><span class="ds-tour-count">' + (s.center ? 'Getting started' : E(s.part) + ' · ' + idx + ' of ' + (n - 1)) + '</span>' +
      '<button type="button" class="ds-tour-x" data-act="skip" aria-label="Skip the tour">' + I('x', 18) + '</button></div>' +
      '<div class="ds-tour-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="Tour progress"><i style="width:' + pct + '%"></i></div>' +
      head + '<h3 id="ds-tour-t">' + E(s.title) + '</h3><p>' + E(s.body) + '</p>' +
      (s.center ? '<div class="ds-tour-list">' + steps.map(function (x, i) { return x.starts ? '<button type="button" data-act="goto" data-i="' + i + '">' + I(x.ic, 16) + E(x.part) + '</button>' : ''; }).join('') + '</div>' : '') +
      '<div class="ds-tour-dots" aria-hidden="true">' + steps.map(function (_, i) { return '<span class="' + (i === idx ? 'on' : i < idx ? 'done' : '') + '"></span>'; }).join('') + '</div>' +
      '<div class="ds-tour-acts">' +
      (idx === 0 ? '<button type="button" class="ds-btn ds-btn-ghost" data-act="skip">Skip for now</button><button type="button" class="ds-btn ds-btn-primary" data-act="next">Start the tour ' + I('chevron-right', 16) + '</button>'
        : '<button type="button" class="ds-btn ds-btn-ghost" data-act="back">' + I('chevron-left', 16) + ' Back</button>' +
          (s.finish ? '<button type="button" class="ds-btn ds-btn-primary" data-act="finish">Finish ' + I('check', 16) + '</button>'
            : '<button type="button" class="ds-btn ds-btn-ghost ds-tour-skip" data-act="skip">Skip</button><button type="button" class="ds-btn ds-btn-primary" data-act="next">Next ' + I('chevron-right', 16) + '</button>')) +
      '</div>';
    card.classList.remove('ds-tour-in'); void card.offsetWidth; card.classList.add('ds-tour-in');
    place();
    setTimeout(function () { var f = card.querySelector('[data-act=next],[data-act=finish]'); (f || card).focus({ preventScroll: true }); }, 30);
  }
  var opened = null, turn = 0;      // the page the tour opened, and a number to notice that somebody already went on
  /** Brings the app to where this step is. */
  async function goTo(s) {
    var want = s.page ? s.page + ':' + (s.arg || '') : '';
    if (opened && opened !== want) { window.Page.closeAll(); opened = null; }
    if (s.screen) {
      var cur = $('#app-section .section.active');
      if (!cur || cur.id !== s.screen) go(s.screen);
    }
    if (window.DSShell) { if (s.menu) DSShell.openMenu(); else DSShell.closeMenu(); }
    if (want && opened !== want) { opened = want; Promise.resolve(window[s.page].open(s.arg)).catch(function () { /* the page says it itself */ }); }
  }
  async function showStep(i) {
    idx = Math.max(0, Math.min(steps.length - 1, i));
    var s = steps[idx], mine = ++turn, sel = s.menu ? '#a-sheet [data-tour=' + s.menu + ']' : s.target, tries = 0;
    s.target = sel;
    st.status = 'in_progress'; st.step = idx; st.tour = kind(); save();
    await goTo(s);
    // Until the page is there (a page that has to load its data gets a few seconds), then highlight it
    await new Promise(function (r) { setTimeout(r, s.center ? 0 : s.menu || s.page ? 320 : 200); });
    while (!s.center && !targetEl(s) && tries++ < 40 && mine === turn && root) await new Promise(function (r) { setTimeout(r, 100); });
    if (mine !== turn || !root) return;
    var el = !s.center && targetEl(s);
    if (el) {
      var r = el.getBoundingClientRect();
      el.style.scrollMarginTop = '84px';      // below the header
      if (s.menu || s.page || r.top < 70 || r.bottom > window.innerHeight - 90) el.scrollIntoView({ block: r.height > window.innerHeight * .4 ? 'start' : 'center', behavior: 'auto' });
    }
    render();
    setTimeout(place, 350);
  }
  function open(fromStep) {
    if (!$('#app-section') || getComputedStyle($('#app-section')).display === 'none') return;
    steps = STEPS();
    lastFocus = document.activeElement;
    build();
    document.body.classList.add('ds-touring');
    root.classList.add('on');
    showStep(fromStep || 0);
  }
  function close() {
    if (!root) return;
    turn++;
    if (opened) { opened = null; window.Page.closeAll(); }
    if (window.DSShell) DSShell.closeMenu();
    root.classList.remove('on');
    document.body.classList.remove('ds-touring');
    setTimeout(function () { if (root && !root.classList.contains('on')) { root.remove(); root = null; } }, 250);
    if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* gone */ }
  }
  function next() { if (idx < steps.length - 1) showStep(idx + 1); else finish(); }
  function back() { if (idx > 0) showStep(idx - 1); }
  function tick(k) { if (st.tips_seen.indexOf(k) < 0) st.tips_seen.push(k); }
  function skip() {
    st.status = 'skipped'; st.step = idx; tick(doneKey()); save(true); close();
    if (window.DS) DS.toast('Tour skipped. Restart it any time from Help &amp; guides.', 'info');
  }
  function finish() {
    st.status = 'completed'; st.step = steps.length - 1;
    // the tour already explained these screens, so their first-visit tips are not needed
    ['dashboard', 'register', 'assessment', 'treatment-plan', doneKey()].forEach(tick);
    save(true); close();
    go('dashboard');
    celebrate();
  }
  function celebrate() {
    if (!window.DS) return;
    DS.toast('Tour complete. You can see it again any time under Help &amp; guides.', 'success');
  }

  /* ---------------- the welcome and the first sign-in trigger ---------------- */
  var checking = false, joined = null, welcomed = null;
  /** Before the app is shown (auth.js): what this person has seen, and whether they are new in this clinic. */
  async function prepare() {
    loaded = false; joined = welcomed = null; st = { status: 'not_started', step: 0, tips_seen: [] };
    if (api._suppress || !(await load())) return;
    joined = await window.StaffProfile.joined(st.tips_seen);
  }
  /** Puts the welcome on the screen. True when there is one. `turn` puts the app under it, before the welcome goes away. */
  function greet(turn) {
    if (!loaded || api._suppress || $('#cp-root')) return false;
    var page = null, incomplete = joined && !joined.complete;
    var hello = window.Brand.welcome(st.tips_seen, joined, window.Clinics.justChosen(), function () { turn(); if (incomplete) page = window.StaffProfile.open(); });
    if (!hello) return false;
    welcomed = hello.then(async function (seen) {
      // the look of the last three clinics is enough to remember
      var looks = st.tips_seen.filter(function (k) { return k.indexOf('welcome-') === 0 && seen.indexOf(k) < 0; }).slice(-2);
      st.tips_seen = st.tips_seen.filter(function (k) { return k.indexOf('welcome-') !== 0 && seen.indexOf(k) < 0; }).slice(-26).concat(looks, seen); save();
      await page;                                                      // the staff profile, until they close it
    });
    return true;
  }
  function appReady() {
    var app = $('#app-section');
    return app && getComputedStyle(app).display !== 'none' && !$('#cp-root') && !$('.bw') && !$('.ac-bg') && !$('.pg') && !$('.pg-ask') && !$('#view-overlay.open') && !$('#sched-overlay.open');
  }
  function signedIn() { var app = $('#app-section'); return !!app && getComputedStyle(app).display !== 'none'; }
  async function maybeStart() {
    if (checking || api._suppress) return;
    checking = true;
    try {
      if (!loaded && !(await load())) return;
      await welcomed;
      // Wait for clinic setup (and any open dialog) to close, however long a new clinic takes to fill it in.
      // Stops waiting only if the user signs out.
      while (!appReady() && signedIn()) await new Promise(function (r) { setTimeout(r, 600); });
      if (!appReady() || api._suppress) return;
      var news = await window.ProfileNotice.show(st.tips_seen);         // new details to fill in, for clinics and staff from before
      if (news.length) { news.forEach(tick); save(); }
      while (!appReady() && signedIn()) await new Promise(function (r) { setTimeout(r, 500); });
      if (!appReady() || api._suppress) return;
      if (st.status === 'in_progress') open(st.tour === kind() ? Math.min(st.step || 0, STEPS().length - 1) : 0);
      else if (st.tips_seen.indexOf(doneKey()) > -1) tipFor(currentScreen());
      else if (st.status === 'not_started' || !st.status) open(0);
      else await offer();
    } finally { checking = false; }
  }

  /** For somebody who knows the tour of an earlier version, or of their other work: the new one, if they like. */
  async function offer() {
    var other = st.tips_seen.some(function (k) { return k.indexOf('tour3-') === 0; });      // knows the tour of their other work
    var whatsNew = STEPS().filter(function (s) { return ['bell', 'write', 'mon-menu', 'acc-menu', 'clinic', 'design', 'profile-menu', 'switch'].indexOf(s.id) > -1; }).slice(0, 7);
    tick(doneKey()); save();
    if (await window.Page.ask({ title: other ? 'A tour for your work here' : 'See what is new', ok: 'Take the tour', cancel: 'Not now',
      html: '<p>' + (other ? 'In this clinic you can open other pages than in your last tour:' : 'The app has new pages since your last tour:') + '</p><ul class="ds-news">' + whatsNew.map(function (s) { return '<li>' + I(s.icon, 18) + '<span>' + E(s.title) + '</span></li>'; }).join('') + '</ul><p>The tour takes about two minutes. You can also start it later from Help &amp; guides.</p>' })) open(0);
    else tipFor(currentScreen());
  }

  /* ---------------- first-visit tips (contextual help) ---------------- */
  var TIPS = {
    register: { icon: 'user-plus', t: 'Registering a patient', p: 'Name, age, gender and phone are required; the age fills in from the date of birth. Tap Save patient, then book the appointment now or later from New patients on the dashboard.' },
    assessment: { icon: 'clipboard-list', t: 'Recording an assessment', p: 'Search the patient, then scan your paper sheet, fill the form or use voice notes. Drafts can be finished later; a completed assessment unlocks the treatment plan.', clinical: true },
    'treatment-plan': { icon: 'clipboard-check', t: 'Treatment plans', p: 'Choose a patient with a completed assessment. Nothing is final until you approve it, and earlier plans stay in Plan History.', clinical: true },
    admin: { icon: 'shield-check', t: 'Administration', p: 'Clinic profile with your team, staff access and device security live here. What you can change depends on your access.' }
  };
  function currentScreen() { var s = $('#app-section .section.active'); return s ? s.id : ''; }
  function tipFor(screen) {
    var t = TIPS[screen];
    if (!loaded || !t || (t.clinical && !clinical()) || st.tips_seen.indexOf(screen) > -1 || (st.status !== 'completed' && st.status !== 'skipped')) return;
    var sec = document.getElementById(screen); if (!sec || sec.querySelector('.ds-coach')) return;
    var el = document.createElement('div');
    el.className = 'ds-coach'; el.setAttribute('role', 'note');
    el.innerHTML = '<span class="ds-coach-ic">' + I(t.icon, 18) + '</span><div><b>' + E(t.t) + '</b><p>' + E(t.p) + '</p>' +
      '<div class="ds-coach-acts"><button type="button" class="ds-btn ds-btn-primary" data-x="1">Got it</button><button type="button" class="ds-btn ds-btn-soft" data-guide="1">Open guide</button></div></div>' +
      '<button type="button" class="ds-coach-x" aria-label="Dismiss tip" data-x="1">' + I('x', 16) + '</button>';
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.guide) Help.open(screen);
      el.remove();
      if (st.tips_seen.indexOf(screen) < 0) { st.tips_seen.push(screen); save(); }
    });
    var anchor = screen === 'treatment-plan' ? sec.querySelector('.txp-top') : sec.querySelector('.ds-page-head');
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(el, anchor.nextSibling); else sec.insertBefore(el, sec.firstChild);
  }

  /* ---------------- Help centre ---------------- */
  var GUIDES = [
    { id: 'dashboard', icon: 'house', t: 'Dashboard', s: 'Understand today at a glance', steps: [
      'The greeting card shows today\'s appointment count and quick actions.',
      'The four cards count active patients, new patients, today\'s sessions and sessions this week. Tap the (i) for what each counts.',
      'Appointments: switch Today / Tomorrow / This Week / Pick Date. View opens the patient; Reschedule changes the date and time or cancels it.',
      'New patients lists saved patients without a time. Tap Schedule, pick the date, time and session (Assessment, Session 1, Session 2...), or Start assessment if they are here now.',
      'The trash button (bottom right) holds cancelled items for {trash} so you can restore them. The owner (or someone they allow) can change this time in Clinic Profile.'] },
    { id: 'register', icon: 'user-plus', t: 'Registering and managing patients', s: 'Add, find, view and edit patients', steps: [
      'Open Register, enter the name, age, gender and phone (required), the problem in a few words and any other details.',
      'Tap Save patient, then Book appointment. If there is no time yet, find them later under New patients on the dashboard.',
      'To open a patient, tap View on any appointment. You\'ll see details, medical history, assessments, past sessions and the recovery journey.',
      'Tap Edit profile in the patient panel to change details or medical history, then Save changes.'] },
    { id: 'assessment', icon: 'clipboard-list', t: 'Recording an assessment', s: 'Scan paper, fill the form or use voice notes', clinical: true, steps: [
      'Open Assess and search the patient by name or phone. Each patient has one assessment; if it is already saved, it opens and you can update it.',
      'Tap Scan paper assessment and hold the phone over the sheet. Each page is captured by itself when it is clear, or tap the round button. You can also upload a PDF or photo.',
      'Tap Continue. The text from the paper appears in a box, where you can change it. The original pages are kept.',
      'Or choose Fill the form: it has every section of the paper evaluation form, from diagnosis and medical history to the problem list, plus Reports and Doctor\'s notes. Leave what you did not check empty; tap a chosen answer again to take it back.',
      'Or choose Voice notes, tap the microphone and speak. Your words appear in the box; record again to add more. Tap Proceed to see a few details you may want to add, then Continue, or Add more.',
      'Medical history is saved in the patient\'s record, so it is already filled next time. The treatment plan is made on the Plan page.',
      'Save as draft to finish later, or Save assessment to complete it.',
      'Once completed, Start treatment plan opens the Treatment Plan page for that patient.'] },
    { id: 'treatment-plan', icon: 'clipboard-check', t: 'Treatment plans', s: 'Instructions, assistant, approve', clinical: true, steps: [
      'Open Plan and search the patient by name or phone. Their registration and assessment appear.',
      'Write or speak Additional Treatment Instructions, e.g. "avoid squats", and tap Submit. They come first in the plan.',
      'The Treatment Assistant asks for what is missing. Answer, or tap Proceed.',
      'Check Strategy, Phases, Exercises, Home programme and Safety. Everything can be changed.',
      'Tap Approve Treatment Plan and set the fee per session. Later changes need a new approval; Plan History keeps every plan.'] },
    { id: 'sessions', icon: 'calendar-days', t: 'Booking all sessions', s: 'Staff member, dates and times', clinical: true, steps: [
      'After approval, choose who treats the patient. You see how much each person is booked.',
      'Tap Schedule, pick the times of the first week, then Repeat weekly. Red times are taken.',
      'Set a session to Pending if the patient has not confirmed the time yet.',
      'Tap a session in the Appointment Summary to change its date, time, status or staff member, or to cancel it.',
      'The dashboard shows the same appointments.'] },
    { id: 'pdf', icon: 'file-down', t: 'PDFs for the patient', s: 'On your clinic letterhead', clinical: true, steps: [
      'Generate Appointment Plan PDF lists every session with date, day, time and status. Make it again after a change.',
      'Treatment plan PDF opens a preview. Change the wording if needed, then tap Generate PDF.',
      'The letterhead uses your Clinic Profile and the logo under Billing → Settings. On the Android app PDFs are saved to Downloads.'] },
    { id: 'recovery', icon: 'heart-pulse', can: 'recovery.view', t: 'Recovery updates and progress', s: 'After every session', steps: [
      'When a session is over, mark it on the dashboard as Completed or Missed.',
      'Tap the bell, then To write. Choose how the patient is, the pain from 0 to 10, and write a comment.',
      'Open a patient and tap Recovery to see all updates, the pain over time, the timeline and the notes.',
      'Questions and notes, under the bell, is where doctors and staff write to each other about a patient.',
      'Ask for feedback makes a link that the patient can open without signing in.'] },
    { id: 'monitoring', icon: 'chart-no-axes-combined', can: 'monitoring.view', t: 'Staff & Patient Monitoring', s: 'How patients and staff are doing', steps: [
      'More → Staff & Patient Monitoring. Choose the period, a staff member or More filters.',
      'Overview has the numbers of the clinic. Tap one to see what is behind it.',
      'Staff shows patients, sessions, updates and feedback for each person. Nobody is ranked.',
      'Attention lists patients who get worse, missed sessions or have no update. Mark them as reviewed when you looked at them.'] },
    { id: 'profile', icon: 'user', staff: true, t: 'Your Staff Profile', s: 'Photo, phone and details', steps: [
      'More → Staff Profile. Tap Edit to change something, then Save.',
      'Phone number, date of birth and address are needed. The bar shows what is still missing.',
      'Your designation and what you can open are given by the clinic.'] },
    { id: 'clinics', icon: 'arrow-left-right', t: 'Working in more than one clinic', s: 'One email, several clinics', steps: [
      'Each clinic adds you with the same email and gives you your designation there.',
      'The first time, you choose the clinic after signing in. The app remembers it.',
      'More → Switch Clinic shows all your clinics. Choose one and sign in again to open it.',
      'You see only the patients and settings of the clinic that is open.'] },
    { id: 'billing', icon: 'receipt-indian-rupee', can: 'billing.view', t: 'Billing, invoices and payments', s: 'From a finished session to a paid invoice', steps: [
      'First time: Billing → Settings for GST status, invoice numbers and how patients pay. Billing → Prices for what you charge. Only the owner (or someone they allow) can change these.',
      'Tap Create invoice, choose the patient and tick their sessions. A session can be on one invoice only.',
      'Tap Review invoice and check every line. Generate invoice gives it a number; after that its lines can\'t change.',
      'Send invoice email attaches the PDF and shows whether it was delivered. Download PDF works without email.',
      'Record each payment as you receive it. Part payments are fine; every payment has its own receipt.',
      'A mistake? The owner (or someone they allow) cancels the invoice, which makes a credit note, then makes a corrected one.'] },
    { id: 'admin', icon: 'building-2', t: 'Clinic profile and settings', s: 'Clinic details, team, security', steps: [
      'More → Clinic Profile: logo, name, letterhead, hours, services, rooms, equipment and how long cancelled appointments are kept. Plans only use equipment you have.',
      'More → PDF and Invoice Design: how your treatment plans, invoices and receipts look, with a live preview. Your signature is there too.',
      'More → Clinic Profile → Team: add people with the email they will sign in with, and choose their designation. They tap Create account, choose “My clinic added me” and use that email (or just sign in if they have an account), and join your clinic by themselves.',
      'More → Staff Access & Permissions: switch on or off what one person can open and do. It works at once.',
      'More → Devices & security: see signed-in devices, sign them out, change your password.'] }
  ];
  var FAQ = [
    ['Is a generated plan used automatically?', 'No. It is a draft until you approve it. Only the approved plan is used for appointments and PDFs.'],
    ['Why can\'t I start a treatment plan?', 'The assessment must be completed, not a draft. Finish the assessment and try again.'],
    ['How do I restore a cancelled appointment?', 'Open the trash button on the Dashboard. Cancelled items stay there for {trash}. Tap Restore: the old time comes back if it is still free, otherwise pick a new time or restore without a time.'],
    ['Can I change how long cancelled appointments are kept?', 'Yes. The owner (or someone they allow) opens More → Clinic Profile → Edit and picks a time under "Delete cancelled appointments after". It applies to appointments cancelled from then on.'],
    ['Who can see my patients?', 'Only people in your clinic\'s team. Each clinic\'s data is kept separate, and you can sign out any device from Devices & security.'],
    ['What can front-desk staff do?', 'Register patients, manage appointments, make invoices and record payments. Assessments and treatment plans are for owners, admins and doctors.'],
    ['Can I use voice instead of typing?', 'Yes. In Assess choose Voice notes, record or upload audio, and your words appear in a box. Proceed shows a few details you may want to add; you can add them or just continue.'],
    ['Can I edit an invoice after generating it?', 'No, so your records stay correct for tax. The owner (or someone they allow) can cancel it, which makes a credit note, and then make a corrected invoice.'],
    ['Can I change how invoices and treatment plans look?', 'Yes. The owner (or someone they allow) opens More → PDF and Invoice Design, picks a ready-made design or changes sections, colours, fonts and texts, and presses Save Changes. New PDFs are printed with it. Reset to Standard goes back at any time.'],
    ['What happens when a staff member is removed?', 'They lose access to your clinic at once, on every device. What they wrote stays with your patients. Their own account and other clinics they work in are not touched.'],
    ['How do I see the tour again?', 'Open Help & guides and tap Restart the tour.']
  ];
  var helpRoot = null;
  function helpHtml(focus) {
    var g = GUIDES.filter(function (x) { return (!x.clinical || clinical()) && (!x.can || can(x.can)) && (!x.staff || !window.Access.isOwner()); });
    var flow = [['user-plus', 'Register'], ['calendar-days', 'Schedule'], ['clipboard-list', 'Assess'], ['clipboard-check', 'Plan'], ['circle-check', 'Approve'], ['activity', 'Sessions'], ['file-down', 'PDF']]
      .filter(function (x, i) { return clinical() || i < 2; });
    return '<div class="ds-help-panel" role="dialog" aria-modal="true" aria-labelledby="ds-help-t">' +
      '<div class="ds-help-head"><div><h2 id="ds-help-t">Help &amp; guides</h2><p>Short guides for every part of the app</p></div>' +
      '<button type="button" class="ds-help-x" data-h="close" aria-label="Close help">' + I('x', 20) + '</button></div>' +
      '<div class="ds-help-body">' +
      '<label class="ds-help-search">' + I('search', 18) + '<input type="search" id="ds-help-q" placeholder="Search guides and questions" aria-label="Search help"></label>' +
      '<button type="button" class="ds-help-tour" data-h="tour"><span class="ds-help-tour-art">' + (window.DS ? DS.art('welcome') : '') + '</span>' +
      '<span><b>' + (st.status === 'completed' ? 'Restart the tour' : st.status === 'in_progress' ? 'Continue the tour' : 'Take the tour') + '</b><small>A guided walk through the app, about 2 minutes</small></span>' + I('circle-play', 26) + '</button>' +
      '<h3 class="ds-help-h">How a patient moves through the clinic</h3>' +
      '<ol class="ds-flow">' + flow.map(function (f) { return '<li>' + I(f[0], 18) + '<span>' + f[1] + '</span></li>'; }).join('') + '</ol>' +
      '<h3 class="ds-help-h">Quick guides</h3><div class="ds-guides">' +
      g.map(function (x) {
        return '<details class="ds-guide" data-k="' + x.id + '"' + (x.id === focus ? ' open' : '') + '><summary><span class="ds-guide-ic">' + I(x.icon, 18) + '</span><span><b>' + E(x.t) + '</b><small>' + E(x.s) + '</small></span>' + I('chevron-right', 18, 'ds-guide-chev') + '</summary>' +
          '<ol>' + x.steps.map(function (s) { return '<li>' + E(s.replace('{trash}', trashTime())) + '</li>'; }).join('') + '</ol></details>';
      }).join('') + '</div>' +
      '<h3 class="ds-help-h">Frequently asked questions</h3><div class="ds-faq">' +
      FAQ.map(function (q) { return '<details class="ds-guide ds-q"><summary><span><b>' + E(q[0]) + '</b></span>' + I('chevron-right', 18, 'ds-guide-chev') + '</summary><p>' + E(q[1].replace('{trash}', trashTime())) + '</p></details>'; }).join('') +
      '</div><p class="ds-help-none" hidden>No guides match. Try another word.</p>' +
      '<p class="ds-help-foot">Signed in as ' + E(user().full_name || user().email || '') + ((user().access || {}).title ? ' · ' + E(user().access.title) : '') + '</p>' +
      '</div></div>';
  }
  var Help = {
    open: function (focus) {
      if (helpRoot) Help.close(true);
      focus = focus || ({ dashboard: 'dashboard', register: 'register', assessment: 'assessment', 'treatment-plan': 'treatment-plan', billing: 'billing', admin: 'admin' })[currentScreen()] || '';
      if (window.DSShell) DSShell.closeMenu();
      helpRoot = document.createElement('div');
      helpRoot.className = 'ds-help'; helpRoot.id = 'ds-help';
      helpRoot.innerHTML = '<div class="ds-help-scrim" data-h="close"></div>' + helpHtml(focus);
      document.body.appendChild(helpRoot);
      lastFocus = document.activeElement;
      requestAnimationFrame(function () { helpRoot.classList.add('on'); });
      helpRoot.addEventListener('click', function (e) {
        var b = e.target.closest('[data-h]'); if (!b) return;
        if (b.dataset.h === 'close') Help.close();
        else if (b.dataset.h === 'tour') { Help.close(); setTimeout(function () { Tour.restart(); }, 200); }
      });
      helpRoot.addEventListener('keydown', function (e) { if (e.key === 'Escape') Help.close(); });
      var q = helpRoot.querySelector('#ds-help-q');
      q.addEventListener('input', function () {
        var v = q.value.trim().toLowerCase(), any = false;
        helpRoot.querySelectorAll('.ds-guide').forEach(function (d) {
          var hit = !v || d.textContent.toLowerCase().indexOf(v) > -1;
          d.hidden = !hit; if (hit) any = true;
          if (v && hit) d.open = true;
        });
        helpRoot.querySelector('.ds-help-none').hidden = any;
      });
      var opened = helpRoot.querySelector('.ds-guide[open]');
      setTimeout(function () {
        if (opened) opened.scrollIntoView({ block: 'nearest' });
        var x = helpRoot && helpRoot.querySelector('.ds-help-x'); if (x) x.focus({ preventScroll: true });
      }, 60);
    },
    close: function (instant) {
      if (!helpRoot) return;
      var r = helpRoot; helpRoot = null;
      r.classList.remove('on');
      setTimeout(function () { r.remove(); }, instant ? 0 : 260);
      if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* gone */ }
    }
  };

  /* ---------------- public API + wiring ---------------- */
  var Tour = {
    prepare: prepare, greet: greet,
    start: function () { open(0); },
    restart: async function () { if (!loaded) await load(); var at = st.status === 'in_progress' && st.tour === kind() ? st.step : 0; open(Math.min(at, STEPS().length - 1)); },
    get state() { return JSON.parse(JSON.stringify(st)); },
    _suppress: false
  };
  var api = Tour;
  window.DSTour = Tour;
  window.DSHelp = Help;

  // Start (or resume) after every sign-in; reset when someone signs out
  var wasVisible = false;
  function watch() {
    var app = $('#app-section'); if (!app) return;
    var vis = getComputedStyle(app).display !== 'none';
    if (vis && !wasVisible) setTimeout(maybeStart, 600);
    if (!vis && wasVisible) { close(); Help.close(true); }
    wasVisible = vis;
  }
  function wireTips() {
    if (typeof window.show !== 'function' || window.show.__dsTips) return;
    var orig = window.show;
    window.show = function (id) { var r = orig.apply(this, arguments); if (!root) setTimeout(function () { tipFor(id); }, 300); return r; };
    window.show.__dsTips = true;
  }
  function boot() {
    var app = $('#app-section'); if (!app) return;
    new MutationObserver(watch).observe(app, { attributes: true, attributeFilter: ['style'] });
    watch(); wireTips();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
