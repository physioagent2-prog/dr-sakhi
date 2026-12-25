/* More > Team: who works in the clinic. The owner (or someone they allow) adds people by email and designation, corrects a name,
 * changes a designation and removes people. What each person may open is in access.js. */
(function () {
  'use strict';
  const { E, I } = window.Page, api = (path, method, body) => API._fetch('/clinic' + path, method || 'GET', body || null);
  const reauth = fn => window.AccountScreens.withReauth(fn);
  const appLink = () => location.origin + location.pathname.replace(/index\.html$/, '');

  const options = (cat, on) => cat.designations.filter(d => !d.owner_only || window.Access.isOwner() || d.key === on)
    .map(d => `<option value="${d.key}" ${d.key === on ? 'selected' : ''}>${E(d.label)}</option>`).join('');
  const labels = cat => Object.fromEntries(cat.groups.flatMap(g => g.items.map(i => [i.key, i.label])));
  /** What a designation can do, in one line. */
  function summary(cat, key) {
    const d = cat.designations.find(x => x.key === key), has = new Set(d.defaults);
    const some = cat.groups.filter(g => g.items.some(i => has.has(i.key))).map(g => g.title.toLowerCase());
    return `Usual access: ${some.join(', ')}. You can change every switch later.`;
  }

  async function open(after) {
    let cat = null, team = null;
    const p = window.Page.open({ title: 'Team', sub: 'Everyone who works in this clinic', onClose: after, act: {
      load,
      add, share: b => share(b.dataset.name),
      access: b => window.Access.openPerson(b.dataset.id),
      edit: async b => { if (await designation(person(b), cat, null, true)) load(); },
      cancel: async b => {
        if (!await window.Page.ask({ title: 'Take back this invitation?', html: `<p><b>${E(b.dataset.email)}</b> can then no longer join your clinic with it.</p>`, ok: 'Take it back', danger: true, cancel: 'Keep it' })) return;
        await api('/staff/invites/' + encodeURIComponent(b.dataset.email), 'DELETE'); load();
      },
      remove: async b => {
        const m = person(b);
        if (!await window.Page.ask({ title: `Remove ${m.full_name}?`, html: '<p>They are signed out on all devices at once and can\'t open the clinic any more. Everything they wrote stays with your patients. You can add them again later.</p>', ok: 'Remove', danger: true })) return;
        await reauth(() => api('/staff/' + m.user_id, 'DELETE'));
        window.showToast(`${E(m.full_name)} was removed.`, 'success'); load();
      },
      join: async b => {
        const res = await API.acceptInvite(b.dataset.id);
        if (window.wipeLocalData) window.wipeLocalData();   // another clinic: nothing of the old one stays on the screen
        if (window.DrSakhiSession) window.DrSakhiSession.set(res);
        window.location.reload();
      },
    } });
    const person = b => team.members.find(m => m.user_id === b.dataset.id);
    await load();

    async function load() {
      if (!team) p.wait();
      let me;
      try { [team, me, cat] = await Promise.all([api('/staff'), API.me(), window.Access.can('staff.view') ? window.Access.catalogue() : null]); }
      catch (err) { if (p.open) p.fail(err, 'load'); return; }
      if (!p.open) return;
      const manage = window.Access.can('staff.manage');
      p.body.innerHTML = `${(me.pending_invites || []).map(i => `<div class="pg-note">${I('mail', 17)}<span>You are invited to join <b>${E(i.clinic_name || 'another clinic')}</b>.</span><button type="button" class="ds-btn ds-btn-primary" data-act="join" data-id="${E(i.clinic_id)}">Join</button></div>`).join('')}
        ${manage ? `<button type="button" class="ds-btn ds-btn-primary tm-add" data-act="add">${I('user-plus', 17)}<span>Add a staff member</span></button>` : ''}
        <div class="sa-list">${team.members.map(m => `<div class="sa-row tm">${window.Page.face(m, 46)}<span class="sa-who"><b>${E(m.full_name || m.email)}${m.you ? '<em>You</em>' : ''}</b><small>${E(m.designation_label)}${m.role === 'owner' || m.profile_complete ? '' : ' · profile not complete yet'}</small><small>${E(m.email)}</small></span>
          ${m.you || m.role === 'owner' ? '' : `<span class="tm-acts"><button type="button" class="pg-chip" data-act="access" data-id="${E(m.user_id)}" data-can="access.manage">${I('shield-check', 15)}Access</button>
          <button type="button" class="pg-chip" data-act="edit" data-id="${E(m.user_id)}" data-can="staff.manage">${I('pencil', 15)}Edit</button>
          <button type="button" class="pg-chip red" data-act="remove" data-id="${E(m.user_id)}" data-can="staff.manage">${I('x', 15)}Remove</button></span>`}</div>`).join('')}</div>
        ${team.invites.length ? `<h3 class="pg-h">Waiting for them to sign in</h3><div class="sa-list">${team.invites.map(i => `<div class="sa-row tm">${window.Page.face(i, 46)}<span class="sa-who"><b>${E(i.full_name || i.email)}</b><small>${E(i.designation_label)}</small><small>${E(i.email)}</small></span>
          <span class="tm-acts"><button type="button" class="pg-chip" data-act="share" data-name="${E(i.full_name)}">${I('message-square-text', 15)}Tell them</button><button type="button" class="pg-chip red" data-act="cancel" data-email="${E(i.email)}">${I('x', 15)}Take back</button></span></div>`).join('')}</div>
          <p class="pg-tip">They can sign up or sign in at any time with exactly this email. The invitation doesn't run out.</p>` : ''}`;
      window.Page.faces(p.body);
    }

    async function add() {
      const v = await window.Page.ask({ title: 'Add a staff member', ok: 'Add', wide: true,
        html: `<label class="pg-f"><span>Full name</span><input type="text" name="full_name" maxlength="120" autocomplete="off" autofocus></label>
          <label class="pg-f"><span>Email they will sign in with</span><input name="email" type="email" maxlength="120" autocomplete="off" inputmode="email"></label>
          <label class="pg-f"><span>Designation</span><select name="designation" data-change="des">${options(cat, 'front_desk')}</select><small data-sum>${E(summary(cat, 'front_desk'))}</small></label>
          <label class="pg-f" data-own hidden><span>Name of the designation</span><input type="text" name="designation_title" maxlength="60" placeholder="For example: Yoga teacher"></label>
          <label class="pg-f"><span>Mobile number <i>optional</i></span><input name="phone" type="tel" maxlength="20" autocomplete="off"></label>`,
        act: { des: pickDesignation(cat) },
        check: async x => {
          if (!x.full_name) return 'Please write the name.';
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email)) return 'Please check the email address.';
          if (x.designation === 'other' && !x.designation_title) return 'Please write the name of the designation.';
          await reauth(() => api('/staff/invites', 'POST', x)); return '';
        } });
      if (!v) return;
      await load();
      if (await window.Page.ask({ title: `${v.full_name} is added`, html: `<p>They now open the app and sign up with <b>${E(v.email)}</b>. They join your clinic by themselves and only fill in their own profile.</p>`, ok: 'Tell them', cancel: 'Done' })) share(v.full_name);
    }
  }

  const pickDesignation = cat => s => {
    const f = s.closest('form'); f.querySelector('[data-sum]').textContent = summary(cat, s.value); f.querySelector('[data-own]').hidden = s.value !== 'other';
  };

  function share(name) {
    const clinic = window.ClinicProfile.clinicName(), text = `Hello${name ? ' ' + name : ''}, you are added to the team of ${clinic}. Please open ${appLink()} and sign up (or sign in) with the email address that you gave us.`;
    return window.Page.share(text);
  }

  /** Changes a designation (and the name). Asks what should happen with the access; nothing is replaced silently.
   *  `now` = the permissions they have, when known. Resolves true when something was saved. */
  async function designation(m, cat, now, withName) {
    if (!now && window.Access.can('access.manage')) now = (await API._fetch('/access/staff/' + m.user_id)).on;
    const names = labels(cat);
    const compare = key => {
      const usual = new Set(cat.designations.find(d => d.key === key).defaults), has = new Set(now || []);
      const more = [...usual].filter(k => !has.has(k)), less = [...has].filter(k => !usual.has(k));
      const li = (ks, on) => ks.length ? `<li class="${on ? 'on' : 'off'}">${I(on ? 'circle-check' : 'circle-x', 15)}<span>${on ? 'On' : 'Off'}: ${E(ks.map(k => names[k]).join(', '))}</span></li>` : '';
      return !now ? '' : more.length + less.length ? `<ul class="sa-ask">${li(more, true)}${li(less, false)}</ul>` : '<p class="pg-tip">This is exactly the access they have now.</p>';
    };
    const fresh = el => {
      const f = el.closest('form') || el, key = f.querySelector('[name=designation]').value, moved = key !== m.designation;
      f.querySelector('[data-own]').hidden = key !== 'other'; f.querySelector('[data-access]').hidden = !moved;
      if (moved) f.querySelector('[data-diff]').innerHTML = compare(key);
    };
    const saved = await window.Page.ask({ title: withName ? `Edit ${m.full_name}` : 'Change designation', ok: 'Save', wide: true,
      html: `${withName ? `<label class="pg-f"><span>Full name</span><input type="text" name="full_name" maxlength="120" value="${E(m.full_name)}"></label>` : ''}
        <label class="pg-f"><span>Designation</span><select name="designation" data-change="des">${options(cat, m.designation)}</select></label>
        <label class="pg-f" data-own hidden><span>Name of the designation</span><input type="text" name="designation_title" maxlength="60" value="${E(m.designation === 'other' ? m.designation_label || '' : '')}"></label>
        <fieldset class="pg-pick" data-access hidden><legend>What should ${E(m.full_name)} be able to do?</legend>
          <label><input type="radio" name="keep" value="" checked><span><b>The usual access of the new designation</b><small>Their switches change like this:</small></span></label><div data-diff></div>
          <label><input type="radio" name="keep" value="1"><span><b>Exactly what they can do now</b><small>Only the designation changes. Your own changes for this person stay.</small></span></label></fieldset>`,
      act: { des: fresh }, ready: fresh,
      check: async v => {
        const body = {};
        if (withName && !v.full_name) return 'Please write the name.';
        if (withName && v.full_name !== m.full_name) body.full_name = v.full_name;
        if (v.designation !== m.designation || (v.designation === 'other' && v.designation_title !== m.designation_label)) {
          if (v.designation === 'other' && !v.designation_title) return 'Please write the name of the designation.';
          Object.assign(body, { designation: v.designation, designation_title: v.designation_title, keep_access: v.keep === '1' || v.designation === m.designation });
        }
        if (Object.keys(body).length) await reauth(() => api('/staff/' + m.user_id, 'PATCH', body));
        return '';
      } });
    if (saved) window.showToast('Saved.', 'success');
    return !!saved;
  }

  window.Team = { open, designation };
})();
