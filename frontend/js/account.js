/**
 * account.js — "Team" and "Devices & security" screens.
 *
 * Devices & security: every device signed in to this account, sign out one of them, sign out all
 * other devices or everywhere, and change the password (which signs out the other devices).
 * Team (everyone sees it; owner/admin can change it): members and roles, add a colleague by email,
 * change a role, remove someone (their devices are signed out at once). Invites for you to join
 * another clinic show at the top.
 * Sensitive changes ask for the password again when the server answers reauth_required.
 */
(function () {
  'use strict';

  var ROLE_LABEL = { owner: 'Owner', admin: 'Admin', doctor: 'Doctor', staff: 'Front desk' };
  var ROLE_HELP = {
    admin: 'Everything, including the team and clinic profile',
    doctor: 'Patients, appointments and clinical notes',
    staff: 'Patients and appointments, no clinical notes'
  };

  function api() { return typeof API !== 'undefined' ? API : window.API; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function me() { return window.currentUser || {}; }
  function canManage() { var r = me().clinic_role; return r === 'owner' || r === 'admin'; }
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso), mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 2) return 'Active now';
    if (mins < 60) return mins + ' min ago';
    if (mins < 24 * 60) return Math.round(mins / 60) + ' h ago';
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /* ---------- modal shell ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.ac-bg{position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:9998;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px}' +
    '.ac-box{background:#fff;border-radius:14px;max-width:560px;width:100%;padding:20px 20px 24px;box-shadow:0 20px 50px rgba(0,0,0,.25);font-size:14px;color:#14212e}' +
    '.ac-box h2{margin:0 0 4px;font-size:19px;color:var(--ds-p-800)}.ac-box h3{margin:20px 0 8px;font-size:15px;color:var(--ds-p-800)}' +
    '.ac-sub{color:#5b6b78;font-size:13px;margin:0 0 12px}.ac-row{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #eef2f6}' +
    '.ac-row .grow{flex:1;min-width:0}.ac-row b{display:block;overflow:hidden;text-overflow:ellipsis}.ac-row small{color:#5b6b78}' +
    '.ac-tag{font-size:11px;background:#e0f2fe;color:#0369a1;border-radius:10px;padding:2px 8px;margin-left:6px}' +
    '.ac-btn{border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:13px}' +
    '.ac-btn.primary{background:var(--ds-p-800);color:#fff;border-color:var(--ds-p-800)}.ac-btn.danger{color:#b91c1c;border-color:#fecaca}' +
    '.ac-btn:disabled{opacity:.55;cursor:default}.ac-x{float:right;border:0;background:none;font-size:22px;cursor:pointer;color:#5b6b78}' +
    '.ac-in{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:9px 10px;font-size:14px;margin:4px 0 8px}' +
    '.ac-msg{border-radius:8px;padding:9px 11px;margin:10px 0;font-size:13px}.ac-msg.err{background:#fef2f2;color:#991b1b}.ac-msg.ok{background:#f0fdf4;color:#166534}' +
    '.ac-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.ac-inline{display:flex;gap:8px;align-items:center}.ac-inline .ac-in{margin:0}' +
    '.ac-links{display:flex;gap:10px;justify-content:flex-end;font-size:11px;color:rgba(255,255,255,.8)}.ac-links span{cursor:pointer;text-decoration:underline}';
  document.head.appendChild(css);

  var box = null;
  function open(html) {
    close();
    box = document.createElement('div');
    box.className = 'ac-bg';
    box.innerHTML = '<div class="ac-box" role="dialog" aria-modal="true"><button class="ac-x" aria-label="Close" data-close="1">×</button>' + html + '</div>';
    box.addEventListener('click', function (e) { if (e.target === box || e.target.dataset.close) close(); });
    document.body.appendChild(box);
    return box.querySelector('.ac-box');
  }
  function close() { if (box) { box.remove(); box = null; } }
  function message(el, type, text) {
    var m = el.querySelector('.ac-msg');
    if (!m) { m = document.createElement('div'); el.insertBefore(m, el.children[2] || null); }
    m.className = 'ac-msg ' + type; m.textContent = text;
  }

  /** Runs `action`; if the server wants the password again, asks for it and retries once. */
  async function withReauth(action) {
    try { return await action(); } catch (err) {
      if (!err || err.code !== 'reauth_required') throw err;
      var ok = await askPassword();
      if (!ok) { var e = new Error('Cancelled'); e.code = 'cancelled'; throw e; }
      return action();
    }
  }

  function askPassword() {
    return new Promise(function (resolve) {
      var holder = document.createElement('div');
      holder.className = 'ac-bg'; holder.style.zIndex = 9999;
      holder.innerHTML = '<div class="ac-box"><h2>Confirm it’s you</h2><p class="ac-sub">For your security, enter your password to continue.</p>' +
        '<input class="ac-in" type="password" autocomplete="current-password" placeholder="Password">' +
        '<div class="ac-actions"><button class="ac-btn" data-no="1">Cancel</button><button class="ac-btn primary" data-yes="1">Continue</button></div></div>';
      document.body.appendChild(holder);
      var input = holder.querySelector('input'), inner = holder.querySelector('.ac-box');
      input.focus();
      function done(v) { holder.remove(); resolve(v); }
      async function submit() {
        if (!input.value) return;
        try { await api().reauth(input.value); done(true); } catch (err) {
          message(inner, 'err', err.code === 'password_wrong' ? 'That password is wrong. Try again.' : (err.message || 'Please try again.'));
        }
      }
      holder.querySelector('[data-no]').onclick = function () { done(false); };
      holder.querySelector('[data-yes]').onclick = submit;
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    });
  }

  /* ---------- Devices & security ---------- */
  async function openSecurity() {
    var el = open('<h2>Devices &amp; security</h2><p class="ac-sub">Where you’re signed in. Sign out any device you don’t recognise.</p><div data-list>Loading…</div>' +
      '<div class="ac-actions"><button class="ac-btn" data-others="1">Sign out all other devices</button><button class="ac-btn danger" data-all="1">Sign out everywhere</button></div>' +
      '<h3>Change password</h3><p class="ac-sub">Changing it signs out your other devices.</p>' +
      '<input class="ac-in" type="password" data-cur autocomplete="current-password" placeholder="Current password">' +
      '<input class="ac-in" type="password" data-new autocomplete="new-password" placeholder="New password (8+ characters, upper and lower case, a number and a symbol)">' +
      '<input class="ac-in" type="password" data-new2 autocomplete="new-password" placeholder="Repeat new password">' +
      '<div class="ac-actions"><button class="ac-btn primary" data-chpw="1">Change password</button></div>');
    async function load() {
      var list = el.querySelector('[data-list]');
      try {
        var rows = await api().listSessions();
        list.innerHTML = rows.map(function (s) {
          return '<div class="ac-row"><div class="grow"><b>' + esc(s.device) + (s.current ? '<span class="ac-tag">This device</span>' : '') +
            '</b><small>' + esc(when(s.last_active_at)) + ' · signed in ' + esc(new Date(s.created_at).toLocaleDateString()) + (s.ip ? ' · ' + esc(s.ip) : '') + '</small></div>' +
            (s.current ? '' : '<button class="ac-btn" data-revoke="' + esc(s.id) + '">Sign out</button>') + '</div>';
        }).join('') || '<p class="ac-sub">No other devices.</p>';
      } catch (err) { list.textContent = err.message || 'Could not load your devices.'; }
    }
    el.addEventListener('click', async function (e) {
      var b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.revoke) { b.disabled = true; await api().revokeSession(b.dataset.revoke); message(el, 'ok', 'That device is signed out.'); load(); }
        if (b.dataset.others) { var r = await api().logoutAllDevices(true); message(el, 'ok', r.message); load(); }
        if (b.dataset.all) {
          if (!confirmInline(b, 'Sign out everywhere, including here?')) return;
          await api().logoutAllDevices(false);
          close();
          if (window.AuthModule) window.AuthModule.doLogout('session_revoked');
        }
        if (b.dataset.chpw) {
          var cur = el.querySelector('[data-cur]').value, nw = el.querySelector('[data-new]').value, nw2 = el.querySelector('[data-new2]').value;
          if (!cur || !nw) return message(el, 'err', 'Fill in your current and new password.');
          if (nw !== nw2) return message(el, 'err', 'The new passwords don’t match.');
          b.disabled = true;
          await api().changePassword(cur, nw);
          el.querySelectorAll('input').forEach(function (i) { i.value = ''; });
          message(el, 'ok', 'Password changed. Your other devices were signed out.');
          load();
        }
      } catch (err) {
        message(el, 'err', err.code === 'password_wrong' ? 'Your current password is wrong.' : (err.message || 'Something went wrong. Please try again.'));
      } finally { if (b.dataset.chpw || b.dataset.revoke) b.disabled = false; }
    });
    load();
  }

  // Two-tap confirm without browser dialogs (they block the Android WebView)
  function confirmInline(btn, text) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = '1'; btn.dataset.label = btn.textContent; btn.textContent = text + ' Tap again';
    setTimeout(function () { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = btn.dataset.label; } }, 4000);
    return false;
  }

  /* ---------- Team ---------- */
  async function openTeam() {
    var manage = canManage();
    var el = open('<h2>Team</h2><p class="ac-sub">Everyone here works in the same clinic and sees the same patients. ' +
      'Each person signs in with their own email.</p><div data-mine></div><div data-list>Loading…</div>' +
      (manage ? '<h3>Add a colleague</h3><p class="ac-sub">They join your clinic the next time they sign in or sign up with this email.</p>' +
        '<div class="ac-inline"><input class="ac-in" type="email" data-email placeholder="colleague@example.com">' +
        '<select class="ac-in" data-role style="max-width:150px">' + ['doctor', 'staff', 'admin'].map(function (r) {
          return '<option value="' + r + '">' + ROLE_LABEL[r] + '</option>'; }).join('') + '</select>' +
        '<button class="ac-btn primary" data-invite="1">Add</button></div><small class="ac-sub" data-rolehelp>' + ROLE_HELP.doctor + '</small>' : ''));
    var roleSel = el.querySelector('[data-role]');
    if (roleSel) roleSel.onchange = function () { el.querySelector('[data-rolehelp]').textContent = ROLE_HELP[roleSel.value]; };

    async function load() {
      var list = el.querySelector('[data-list]');
      try {
        var res = await api().getStaff();
        var meRes = await api().me();
        var mine = (meRes.pending_invites || []).map(function (i) {
          return '<div class="ac-msg ok">You’re invited to join <b>' + esc(i.clinic_name || 'another clinic') + '</b> as ' +
            esc(ROLE_LABEL[i.role] || i.role) + '. <button class="ac-btn primary" data-join="' + esc(i.clinic_id) + '">Join</button></div>';
        }).join('');
        el.querySelector('[data-mine]').innerHTML = mine;
        list.innerHTML = res.members.map(function (m) {
          var editable = manage && !m.you && m.role !== 'owner' && (m.role !== 'admin' || me().clinic_role === 'owner');
          return '<div class="ac-row"><div class="grow"><b>' + esc(m.full_name || m.email) + (m.you ? '<span class="ac-tag">You</span>' : '') +
            '</b><small>' + esc(m.email) + '</small></div>' +
            (editable ? '<select class="ac-in" style="max-width:130px;margin:0" data-setrole="' + esc(m.user_id) + '">' +
              ['admin', 'doctor', 'staff'].map(function (r) { return '<option value="' + r + '"' + (r === m.role ? ' selected' : '') + '>' + ROLE_LABEL[r] + '</option>'; }).join('') +
              '</select><button class="ac-btn danger" data-remove="' + esc(m.user_id) + '">Remove</button>'
              : '<small>' + esc(ROLE_LABEL[m.role] || m.role) + '</small>') + '</div>';
        }).join('') + (res.invites || []).map(function (i) {
          return '<div class="ac-row"><div class="grow"><b>' + esc(i.email) + '<span class="ac-tag">Invited</span></b><small>' +
            esc(ROLE_LABEL[i.role] || i.role) + ' · waiting for them to sign in</small></div>' +
            (manage ? '<button class="ac-btn" data-cancel="' + esc(i.email) + '">Cancel</button>' : '') + '</div>';
        }).join('');
      } catch (err) { list.textContent = err.message || 'Could not load the team.'; }
    }

    el.addEventListener('change', async function (e) {
      var s = e.target.closest('[data-setrole]'); if (!s) return;
      try { await withReauth(function () { return api().changeStaffRole(s.dataset.setrole, s.value); }); message(el, 'ok', 'Role updated. It applies on their next action.'); }
      catch (err) { if (err.code !== 'cancelled') message(el, 'err', err.message); load(); }
    });
    el.addEventListener('click', async function (e) {
      var b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.invite) {
          var email = el.querySelector('[data-email]').value.trim();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return message(el, 'err', 'Enter a valid email.');
          await withReauth(function () { return api().inviteStaff(email, roleSel.value); });
          el.querySelector('[data-email]').value = '';
          message(el, 'ok', email + ' can now sign in or sign up to join your clinic.');
          load();
        }
        if (b.dataset.cancel) { await api().cancelInvite(b.dataset.cancel); load(); }
        if (b.dataset.remove) {
          if (!confirmInline(b, 'Remove?')) return;
          await withReauth(function () { return api().removeStaff(b.dataset.remove); });
          message(el, 'ok', 'Removed. Their devices were signed out.');
          load();
        }
        if (b.dataset.join) {
          var res = await api().acceptInvite(b.dataset.join);
          close();
          // A different clinic: start clean so nothing from the old one stays on screen
          if (window.wipeLocalData) window.wipeLocalData();
          if (window.DrSakhiSession) window.DrSakhiSession.set(res);
          window.location.reload();
        }
      } catch (err) { if (err.code !== 'cancelled') message(el, 'err', err.message || 'Something went wrong.'); }
    });
    load();
  }

  /* ---------- entry points: header links (desktop) ---------- */
  function addHeaderLinks() {
    var box = document.getElementById('user-profile');
    if (!box || document.getElementById('ac-links')) return;
    var links = document.createElement('div');
    links.id = 'ac-links'; links.className = 'ac-links';
    links.innerHTML = '<span data-team="1">Team</span><span data-sec="1">Devices &amp; security</span>';
    links.addEventListener('click', function (e) {
      if (e.target.dataset.team) openTeam();
      if (e.target.dataset.sec) openSecurity();
    });
    box.appendChild(links);
  }
  document.addEventListener('DOMContentLoaded', addHeaderLinks);
  if (document.readyState !== 'loading') addHeaderLinks();

  window.AccountScreens = { openTeam: openTeam, openSecurity: openSecurity, withReauth: withReauth };
})();
