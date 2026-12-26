/* The clinic's own look. After sign-in the app shows only the clinic's name, logo and colours (made from its logo by
 * backend/app/brand.py). Dr. Sakhi, the app's own name and symbol, is on the sign in, sign up and sign out screens only.
 *
 * Colours are CSS variables on <html>; the logo is the variable --brand-logo, which every .ds-brand-tile draws.
 * The last look is kept on the device, so the app opens in it at once. Signing out removes it.
 *
 * A look is put on the screen only while the app opens (after a sign-in or a restart, js/auth.js). A new logo or name that is saved
 * while somebody works is kept and waits for the next opening, so nothing changes colour under their hands.
 */
(function () {
  'use strict';
  var KEY = 'mb_brand', APP_NAME = 'Dr. Sakhi', ROOT = document.documentElement;
  var OWN_MARK = 'img/logo-mark.svg?v=1';     // Move Better's mark, until the clinic uploads its logo
  var cur = null;                             // what the clinic saved last; what is on the screen can be older
  var late = false, set = [], pageIcon = '', pageTitle = '', pageColor = '', ribbon = '';

  function readCache() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function initials(name) { return window.ClinicProfile ? window.ClinicProfile.clinicInitials(name) : (String(name || '').trim()[0] || '').toUpperCase(); }

  /** A clinic without a logo gets its initials as a mark. */
  function initialsLogo(name) {
    var dark = getComputedStyle(ROOT).getPropertyValue('--ds-p-700').trim() || '#0F628A', t = initials(name) || '+';
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><text x="32" y="33" fill="' + dark +
      '" font-family="Plus Jakarta Sans,Inter,system-ui,sans-serif" font-weight="800" font-size="' + [0, 38, 30, 23][Math.min(3, t.length)] +
      '" text-anchor="middle" dominant-baseline="central">' + esc(t) + '</text></svg>');
  }
  function logoOf(b) { return b.logo || (b.own_mark ? OWN_MARK : initialsLogo(b.name)); }

  function paint(theme) {
    set.forEach(function (n) { ROOT.style.removeProperty(n); });
    set = Object.keys(theme || {}).map(function (n) { ROOT.style.setProperty('--' + n, theme[n]); return '--' + n; });
    if (!theme || !theme['ds-p-400']) return;
    if (!ribbon) ribbon = getComputedStyle(ROOT).getPropertyValue('--mb-ribbon');
    if (ribbon) { ROOT.style.setProperty('--mb-ribbon', ribbon.replace(/%2330B6DA/gi, '%23' + theme['ds-p-400'].slice(1))); set.push('--mb-ribbon'); }
  }

  function show(b) {
    paint(b.theme);
    var logo = logoOf(b), url = new URL(logo, document.baseURI).href;   // a variable used in a style sheet resolves from there
    ROOT.style.setProperty('--brand-logo', 'url("' + url.replace(/"/g, '%22') + '")');
    ROOT.style.setProperty('--brand-wide', String(Math.max(1, Math.min(2.4, b.wide || 1))));
    page(b.name || pageTitle, url, getComputedStyle(ROOT).getPropertyValue('--ds-p-800').trim());
    var name = document.querySelector('#a-nav .ds-nav-brand b'); if (name) name.textContent = b.name || '';
  }
  function page(title, icon, color) {
    var link = document.querySelector('link[rel=icon]'), meta = document.querySelector('meta[name=theme-color]');
    if (!pageIcon && link) { pageIcon = link.href; pageTitle = document.title; pageColor = meta ? meta.content : ''; }
    document.title = title;
    if (link) { link.removeAttribute('type'); link.href = icon; }
    if (meta && color) meta.content = color;
  }

  function wide(src) {
    return new Promise(function (ok) {
      var i = new Image(); i.onload = function () { ok(i.naturalWidth / (i.naturalHeight || 1)); }; i.onerror = function () { ok(1); }; i.src = src;
    });
  }

  async function call(method, path, body) {
    var token = await API.getAccessToken(), headers = { Accept: 'application/json' }, json = body && !(body instanceof Blob);
    if (token) headers.Authorization = 'Bearer ' + token;
    if (json) headers['Content-Type'] = 'application/json';
    var r;
    try { r = await fetch(API_BASE_URL + '/clinic/brand' + path, { method: method, headers: headers, credentials: 'same-origin', body: json ? JSON.stringify(body) : body }); }
    catch (e) { throw new Error('Something went wrong. Please check your connection and try again.'); }
    if (!r.ok) throw new Error(API._message(await r.json().catch(function () { return null; }), r.status));
    return r;
  }
  function toDataUrl(blob) { return new Promise(function (ok, no) { var f = new FileReader(); f.onload = function () { ok(f.result); }; f.onerror = no; f.readAsDataURL(blob); }); }

  function who() { var u = window.currentUser || {}; return (u.id || '') + ':' + (u.clinic_id || ''); }   // a look belongs to one clinic
  /** Keeps what the server says. The logo is only fetched when it changed. */
  async function keep(b) {
    var me = window.currentUser && who(), old = cur || readCache();
    if (b.logo_id) {
      b.logo = old && old.logo_id === b.logo_id && old.logo ? old.logo : await toDataUrl(await (await call('GET', '/logo')).blob());
      b.wide = await wide(b.logo);
    }
    b.name = b.name || window.currentUser && window.currentUser.clinic_name || "";
    if (!me || me !== (window.currentUser && who())) return b;   // signed out meanwhile
    b.uid = who(); cur = b;
    try { localStorage.setItem(KEY, JSON.stringify(b)); } catch (e) {}
    return b;
  }
  async function load() { return keep(await (await call('GET', '')).json()); }

  /** Fetches the look for the app that is about to open. Without a connection the kept look stays. */
  function prepare() {
    var had = readCache();
    cur = had && had.uid === who() ? had : null; late = false;
    return load().catch(function () {}).then(function () { if (late && cur) { late = false; show(cur); } });
  }
  /** The app opens now: this is the moment its look appears. */
  function reveal(user) {
    late = !cur;                      // the answer took too long: better its colours a moment later than none all day
    show(cur || { name: (user && user.clinic_name) || '', theme: {}, own_mark: false });
  }
  function onSignedOut() {
    cur = null; late = false; paint(null);
    ROOT.style.removeProperty('--brand-logo');
    if (pageIcon) page(pageTitle, pageIcon, pageColor);
  }

  /* ---------- "please sign in again" and the welcome ---------- */

  function layer(cls, html) {
    var el = document.createElement('div');
    el.className = 'bw ' + cls; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'bw-title');
    el.innerHTML = html;
    document.body.appendChild(el); document.body.classList.add('bw-open');
    var button = el.querySelector('button');
    el.addEventListener('keydown', function (e) { if (e.key === 'Tab') { e.preventDefault(); button.focus(); } });
    button.focus({ preventScroll: true });
    return el;
  }

  /** The new look is saved: a fresh sign-in puts it everywhere at once. */
  function signInAgain() {
    var el = layer('bw-again', '<div class="bw-box"><span class="bw-saved" aria-hidden="true">' + window.DS.icon('circle-check', 40) + '</span>' +
      '<h2 id="bw-title">Your clinic details are saved.</h2><p>Please sign in once more, and your clinic will be ready for you.</p>' +
      '<button type="button" class="ds-btn ds-btn-primary">Sign in again</button></div>');
    el.querySelector('button').addEventListener('click', function () { this.disabled = true; window.AuthModule.doLogout('clinic_updated'); });
  }

  function doctorName() {
    var n = ((window.currentUser || {}).full_name || '').trim();
    return /^\S+@/.test(n) ? '' : n;
  }

  /** The animated welcome, once for every new look of the clinic, and once for staff who just joined it (`joined`: see
   *  staff-profile.js), and after choosing or switching to a clinic (`chosen`). It covers the page before the app appears under it.
   *  Null when there is nothing to welcome to, otherwise a promise of what to remember. `next` prepares what comes after it. */
  function welcome(seen, joined, chosen, next) {
    var key = cur && cur.version ? 'welcome-' + cur.version : '', rays = '', petals = '', name = cur && cur.name || joined && joined.clinic;
    if (!name || !joined && !chosen && (!key || seen.indexOf(key) > -1)) return null;
    for (var i = 0; i < 12; i++) rays += '<i style="--r:' + i * 30 + 'deg;--d:' + (i % 3) * 90 + 'ms"></i>';
    for (i = 0; i < 18; i++) petals += '<i style="--x:' + ((i * 37) % 100) + '%;--d:' + ((i * 53) % 40) / 10 + 's;--s:' + (8 + (i * 7) % 10) + 'px;--t:' + (6 + (i * 5) % 5) + 's"></i>';
    return new Promise(function (ok) {
      var el = layer('bw-hello', '<div class="bw-petals" aria-hidden="true">' + petals + '</div><div class="bw-box">' +
        '<div class="bw-stage" aria-hidden="true"><div class="bw-rays">' + rays + '</div><span class="bw-ring"></span><span class="bw-ring two"></span>' +
          '<span class="bw-logo ds-brand-tile"><i class="ds-brand-mark"></i></span></div>' +
        '<p class="bw-hi">Welcome' + (doctorName() ? ', ' + esc(doctorName()) : '') + '</p><h2 id="bw-title">' + esc(name) + '</h2><span class="bw-line" aria-hidden="true"></span>' +
        (joined ? '<p class="bw-joined">You have successfully joined <b>' + esc(joined.clinic || name) + '</b> as <b>' + esc(joined.designation) + '</b>.</p>'
          : chosen ? '<p class="bw-joined">You are signed in as <b>' + esc(((window.currentUser || {}).access || {}).title || 'a member') + '</b>.</p><p class="bw-ready">You see only this clinic\'s patients, staff and settings.</p>'
          : '<p class="bw-ready">Your clinic is open, and everything here is yours.</p>') +
        '<p class="bw-thanks">Thank you, from the bottom of our heart. Every day you help someone stand, walk and live with less pain. It is an honour to stand beside you in that work.</p>' +
        (joined && !joined.complete ? '<p class="bw-ready">Please complete your staff profile to continue.</p>' : '') +
        '<button type="button" class="ds-btn bw-go">' + (joined && !joined.complete ? 'Complete my profile' : 'Open my clinic') + '</button></div>');
      el.querySelector('button').addEventListener('click', function () {
        this.disabled = true; if (next) next();
        el.classList.add('bye'); document.body.classList.remove('bw-open');
        setTimeout(function () { el.remove(); ok([key, joined && joined.key].filter(Boolean)); }, 320);
      });
    });
  }

  window.Brand = {
    prepare: prepare, reveal: reveal, onSignedOut: onSignedOut, load: load, call: call, toDataUrl: toDataUrl, signInAgain: signInAgain, welcome: welcome,
    logoFor: function (name) { return logoOf(cur && (cur.logo || cur.own_mark) ? cur : { name: name }); },
    logoOf: logoOf, get current() { return cur; }, APP_NAME: APP_NAME
  };

  // The app is opened again: its opening screen (index.html) already has the clinic's colours and logo
  var first = readCache();
  if (first) paint(first.theme);
  document.addEventListener('DOMContentLoaded', function () { if (first && document.documentElement.classList.contains('opening')) show(first); });
})();
