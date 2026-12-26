/* More > Staff Profile: what a member of the clinic keeps about themselves. The clinic and the designation are only shown.
 * It opens by itself once, after the welcome window, when somebody joins a clinic. Afterwards a small card on the dashboard reminds
 * them while something is missing; nothing is blocked. */
(function () {
  'use strict';
  const { E, I } = window.Page, api = (method, body) => API._fetch('/staff/me', method || 'GET', body || null);
  let me = null, page = null;

  const joinedKey = () => 'joined-' + String((window.currentUser || {}).clinic_id || '').slice(0, 32);
  /** For the welcome window: what to say to someone who is in this clinic for the first time. Null for the owner and later on. */
  async function joined(seen) {
    if (window.Access.isOwner() || seen.includes(joinedKey())) return null;
    if (!me) try { me = await api(); } catch (_) { return null; }
    if (me.earlier) return null;      // was here before staff profiles: see profile-notice.js
    return { key: joinedKey(), clinic: me.clinic.name, designation: me.designation_label, complete: me.complete };
  }

  async function onSignedIn() {
    const old = document.getElementById('sp-card'); if (old) old.remove();
    me = null;
    if (window.Access.isOwner()) return;
    try { me = await api(); } catch (_) { return; }
    remind();
  }

  function remind() {
    let el = document.getElementById('sp-card');
    if (!me || me.complete) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'sp-card'; el.className = 'sp-card';
      const hero = document.querySelector('#dashboard .ds-hero'); if (!hero) return;
      hero.insertAdjacentElement('afterend', el);
      el.addEventListener('click', e => { if (e.target.closest('button')) open(); });
    }
    el.innerHTML = `<span class="sp-ci">${I('user', 20)}</span><span><b>Complete your staff profile</b><small>Still missing: ${E(me.missing.join(', ').toLowerCase())}</small></span><button type="button" class="ds-btn ds-btn-soft">Continue</button>`;
  }

  /** Resolves when the page is closed again. */
  function open() {
    return new Promise(done => {
      let edit = false, start = '';
      const form = () => page.$('form');
      const values = () => Object.fromEntries([...form().querySelectorAll('[name]')].map(f => [f.name, f.value.trim()]));
      const p = page = window.Page.open({ title: 'Staff Profile', sub: '', onClose: () => { remind(); done(); },
        leave: async () => !edit || JSON.stringify(values()) === start || !!(await window.Page.ask({ title: 'Leave without saving?', html: '<p>What you typed is not saved yet.</p>', ok: 'Leave without saving', cancel: 'Stay here', danger: true })),
        act: {
          load, edit: () => { edit = true; draw(); }, stop: () => { edit = false; draw(); }, save,
          pick: () => p.$('#sp-file').click(), file: f => { if (f.files[0]) return upload(f.files[0]); },
          camera, unphoto: async () => { me = await API._fetch('/staff/me/photo', 'DELETE'); draw(true); },
          born: f => { const a = age(f.value); p.$('#sp-age').value = a === null ? '' : `${a} years`; },
        } });
      load();

      async function load() {
        p.wait();
        try { me = await api(); } catch (err) { if (p.open) p.fail(err, 'load'); return; }
        if (!p.open) return;
        edit = !me.complete; draw();
      }

      function draw(keep) {
        const typed = keep && edit && form() ? values() : null, v = typed || me, total = me.needed.length, left = me.missing.length, c = me.clinic;
        p.title('Staff Profile', c.name);
        const f = (name, label, attrs, hint) => `<label class="pg-f" data-f="${name}"><span>${label}</span><input name="${name}" value="${E(v[name] || '')}" ${attrs || 'type="text"'}>${hint ? `<small>${hint}</small>` : ''}<small class="pg-bad" hidden></small></label>`;
        const row = (label, value) => `<div><dt>${label}</dt><dd>${value ? E(value) : '<i>Not filled in</i>'}</dd></div>`;
        p.body.innerHTML = `<section class="pg-card2 sp-clinic"><span class="ds-brand-tile sp-logo"><i class="ds-brand-mark"></i></span><div><small>You work at</small><b>${E(c.name || 'Your clinic')}</b>
            ${c.address ? `<small>${I('map-pin', 14)} ${E(c.address)}</small>` : ''}${c.owner_name ? `<small>${I('stethoscope', 14)} ${E(c.owner_name)}, clinic owner</small>` : ''}</div><span class="ds-pill info">${E(me.designation_label)}</span></section>
          <section class="pg-card2 sp-top">${window.Page.face({ ...me }, 92)}<div class="sp-id"><b>${E(me.full_name)}</b><small>${E(me.email)}</small>
            <div class="sp-photo"><button type="button" class="pg-chip" data-act="camera">${I('camera', 15)}Take a photo</button><button type="button" class="pg-chip" data-act="pick">${I('images', 15)}Choose a photo</button>${me.photo ? `<button type="button" class="pg-chip" data-act="unphoto">${I('x', 15)}Remove</button>` : ''}</div>
            <input type="file" id="sp-file" accept="image/*" data-change="file" hidden></div>
            <div class="sp-done" role="status"><div class="sp-bar"><i style="width:${(total - left) / total * 100}%"></i></div><small>${left ? `${total - left} of ${total} needed details filled in. Still missing: ${E(me.missing.join(', ').toLowerCase())}.` : 'Your profile is complete.'}</small></div></section>
          ${edit ? `<form class="pg-card2 sp-form" novalidate>
            ${f('full_name', 'Full name', 'type="text" maxlength="120" autocomplete="name"')}
            <label class="pg-f"><span>Email</span><input type="email" value="${E(me.email)}" readonly><small>This is what you sign in with. It can't be changed here.</small></label>
            ${f('phone', 'Mobile number', 'type="tel" maxlength="20" autocomplete="tel" inputmode="tel"')}
            <label class="pg-f"><span>Designation</span><input type="text" value="${E(me.designation_label)}" readonly><small>Given by the clinic.</small></label>
            ${f('date_of_birth', 'Date of birth', `type="date" max="${new Date().toISOString().slice(0, 10)}" data-change="born"`)}
            <label class="pg-f"><span>Age</span><input type="text" id="sp-age" value="${v.date_of_birth ? age(v.date_of_birth) + ' years' : ''}" readonly placeholder="Fills in by itself"></label>
            <label class="pg-f" data-f="gender"><span>Gender <i>optional</i></span><select name="gender">${[['', 'Not said'], ['Female'], ['Male'], ['Other']].map(([id, t]) => `<option value="${id}" ${v.gender === id ? 'selected' : ''}>${t || id}</option>`).join('')}</select></label>
            ${f('address', 'Home address', 'type="text" maxlength="300" autocomplete="street-address"').replace('pg-f"', 'pg-f sp-wide"')}
            ${f('emergency_name', 'Emergency contact <i>optional</i>', 'type="text" maxlength="120" placeholder="Name"')}
            ${f('emergency_phone', 'Their number <i>optional</i>', 'type="tel" maxlength="20" inputmode="tel"')}
            <label class="pg-f sp-wide" data-f="details"><span>Something else we should know <i>optional</i></span><textarea name="details" maxlength="1000" placeholder="For example: languages, courses, working days">${E(v.details || '')}</textarea></label></form>`
          : `<dl class="pg-card2 sp-list">${row('Mobile number', me.phone)}${row('Date of birth', me.date_of_birth ? `${window.Page.day(me.date_of_birth)} (${me.age} years)` : '')}${row('Gender', me.gender)}${row('Home address', me.address)}
              ${row('Emergency contact', [me.emergency_name, me.emergency_phone].filter(Boolean).join(', '))}${row('More', me.details)}${row('Joined', me.joined_at ? window.Page.day(me.joined_at.slice(0, 10)) : '')}</dl>`}`;
        p.actions(edit ? '' : `<button type="button" class="ds-btn" data-act="edit">${I('pencil', 16)}<span>Edit</span></button>`);
        p.foot(edit ? `<span></span>${me.complete ? '<button type="button" class="ds-btn ds-btn-soft" data-act="stop">Cancel</button>' : '<button type="button" class="ds-btn ds-btn-soft" data-act="page-back">Later</button>'}<button type="button" class="ds-btn ds-btn-primary" data-act="save">Save profile</button>` : '');
        if (edit) { form().addEventListener('submit', e => { e.preventDefault(); window.Page.run(save); }); if (!keep) start = JSON.stringify(values()); }
        window.Page.faces(p.body);
      }

      function wrong(name, text) {
        const l = p.$(`[data-f="${name}"]`), b = l.querySelector('.pg-bad'); l.classList.add('bad'); if (b) { b.textContent = text; b.hidden = false; }
        return l;
      }
      async function save() {
        const v = values(), bad = [];
        p.$$('.pg-f.bad').forEach(l => { l.classList.remove('bad'); l.querySelector('.pg-bad').hidden = true; });
        const digits = s => s.replace(/\D/g, '').length;
        if (v.full_name.length < 2) bad.push(wrong('full_name', 'Please write your full name.'));
        if (!v.phone) bad.push(wrong('phone', 'Please write your mobile number.'));
        else if (digits(v.phone) < 10 || digits(v.phone) > 15) bad.push(wrong('phone', 'A mobile number has at least 10 digits.'));
        if (!v.date_of_birth) bad.push(wrong('date_of_birth', 'Please choose your date of birth.'));
        else if (age(v.date_of_birth) < 14 || age(v.date_of_birth) > 100) bad.push(wrong('date_of_birth', 'Please check the year.'));
        if (!v.address) bad.push(wrong('address', 'Please write your address.'));
        if (v.emergency_phone && (digits(v.emergency_phone) < 10 || digits(v.emergency_phone) > 15)) bad.push(wrong('emergency_phone', 'A phone number has at least 10 digits.'));
        if (bad.length) { bad[0].querySelector('input').focus(); bad[0].scrollIntoView({ block: 'center' }); return; }
        me = await api('PUT', v);
        const u = window.currentUser; u.full_name = me.full_name;
        try { localStorage.setItem('mb_user', JSON.stringify(u)); } catch (_) {}
        const n = document.getElementById('current-user-name'); if (n) n.textContent = me.full_name;
        edit = false; draw(); p.scroll.scrollTop = 0; remind();
        window.showToast('Your profile is saved.', 'success');
      }

      async function upload(file) {
        const blob = await window.ClinicProfile.smaller(file, 900);
        const r = await fetch(`${API_BASE_URL}/staff/me/photo`, { method: 'PUT', headers: { Authorization: `Bearer ${await API.getAccessToken()}` }, credentials: 'same-origin', body: blob });
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(API._message(data, r.status));
        me = data; if (p.open) draw(true);
      }
      /** Our own small camera window: it also works inside the Android app, where a file field only opens the files. */
      async function camera() {
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 960 } }, audio: false }); }
        catch (_) { window.showToast('The camera could not be opened. Please allow it, or choose a photo.', 'warning'); return; }
        let picture = null;
        try {
          picture = await window.Page.ask({ title: 'Take a photo', html: '<div class="sp-cam"><video autoplay playsinline muted></video></div>', ok: 'Take the photo',
            ready: el => { el.querySelector('video').srcObject = stream; },
            check: async (_, el) => {
              const v = el.querySelector('video'), s = Math.min(v.videoWidth, v.videoHeight);
              if (!s) return 'The camera is still starting. Please try again.';
              const c = document.createElement('canvas'); c.width = c.height = Math.min(900, s);
              c.getContext('2d').drawImage(v, (v.videoWidth - s) / 2, (v.videoHeight - s) / 2, s, s, 0, 0, c.width, c.height);
              shot = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .9)); return '';
            } });
        } finally { stream.getTracks().forEach(t => t.stop()); }
        if (picture && shot) await upload(shot);
      }
      let shot = null;
    });
  }

  function age(born) {
    if (!born) return null;
    const b = new Date(born + 'T00:00'), n = new Date(); if (isNaN(b)) return null;
    return n.getFullYear() - b.getFullYear() - (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate()) ? 1 : 0);
  }

  window.StaffProfile = { open, joined, onSignedIn, get mine() { return me; } };
})();
