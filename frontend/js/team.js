/* Clinic Profile > Team: who works in the clinic. The owner (or someone they allow) adds people with the email they will sign in with
 * and a designation, corrects them and removes them. The box is part of the clinic profile's pages (clinic-profile.js) and saves
 * every change at once. What each person may open is in access.js. */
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

  const years = n => n ? `${n} ${Number(n) === 1 ? 'year' : 'years'}` : '';
  const line = m => E([m.designation_label, m.qualification, years(m.experience_years)].filter(Boolean).join(' · '));
  const chip = (act, icon, text, data, cls) => `<button type="button" class="pg-chip ${cls || ''}" data-act="${act}" ${data}>${I(icon, 15)}${text}</button>`;
  const row = (m, more, acts) => `<div class="sa-row tm">${window.Page.face(m, 46)}<span class="sa-who"><b>${E(m.full_name || m.email)}${m.you ? '<em>You</em>' : ''}</b>
    <small>${line(m)}${more || ''}</small>${m.email ? `<small>${E(m.email)}</small>` : ''}</span>${acts ? `<span class="tm-acts">${acts}</span>` : ''}</div>`;

  /** The team as a part of a page. It loads by itself. `listChanged(version)` is called when the old list in the clinic profile changed. */
  function box(listChanged) {
    const el = document.createElement('div'); el.className = 'tm-box';
    let cat = null, team = null;
    const member = b => team.members.find(m => m.user_id === b.dataset.id);
    const waiting = b => team.invites.find(i => i.email === b.dataset.id);
    const listed = b => team.listed.find(t => t.id === b.dataset.id);
    window.Page.listen(el, {
      load,
      add: () => add({ designation: 'front_desk' }, { title: 'Add a staff member', ok: 'Add' }),
      give: b => { const t = listed(b); return add({ ...t, designation_label: t.designation === 'other' ? t.designation_label : '', listed_id: t.id }, { title: `Give access to ${t.full_name}`, ok: 'Give access' }); },
      correct: b => { const i = waiting(b); return add(i, { title: `Edit ${i.full_name || i.email}`, ok: 'Save', known: true }); },
      share: b => share(waiting(b).full_name),
      access: b => window.Access.openPerson(b.dataset.id),
      edit: async b => { if (await designation(member(b), cat, null, true)) await load(); },
      cancel: async b => {
        const i = waiting(b);
        if (!await window.Page.ask({ title: `Take back ${i.full_name || i.email}?`, html: `<p><b>${E(i.email)}</b> can then no longer join your clinic.</p>`, ok: 'Take it back', danger: true, cancel: 'Keep it' })) return;
        await api('/staff/invites/' + encodeURIComponent(i.email), 'DELETE'); await load();
      },
      remove: async b => {
        const m = member(b);
        if (!await window.Page.ask({ title: `Remove ${m.full_name}?`, html: '<p>They are signed out on all devices at once and can\'t open the clinic any more. Everything they wrote stays with your patients. You can add them again later.</p>', ok: 'Remove', danger: true })) return;
        await reauth(() => api('/staff/' + m.user_id, 'DELETE'));
        window.showToast(`${E(m.full_name)} was removed.`, 'success'); await load();
      },
      unlist: async b => {
        const t = listed(b);
        if (!await window.Page.ask({ title: `Remove ${t.full_name}?`, html: '<p>They can no longer be chosen for appointments. Everything saved with your patients stays.</p>', ok: 'Remove', danger: true })) return;
        const r = await api('/staff/listed/' + encodeURIComponent(t.id), 'DELETE'); if (listChanged) listChanged(r.version); await load();
      },
    });
    el.innerHTML = '<div class="pg-wait"><div class="cp-spin"></div>Loading your team…</div>';
    load();
    return el;

    async function load() {
      try { [team, cat] = await Promise.all([api('/staff'), window.Access.catalogue()]); }
      catch (err) { el.innerHTML = `<div class="pg-wait"><p>${E(err.message)}</p><button type="button" class="ds-btn ds-btn-soft" data-act="load">Try again</button></div>`; return; }
      const id = v => `data-id="${E(v)}"`;
      el.innerHTML = `<button type="button" class="ds-btn ds-btn-primary tm-add" data-act="add">${I('user-plus', 17)}<span>Add a staff member</span></button>
        <div class="sa-list">${team.members.map(m => row(m, m.role === 'owner' || m.profile_complete ? '' : ' · profile not complete yet', m.you || m.role === 'owner' ? ''
          : chip('access', 'shield-check', 'Access', id(m.user_id) + ' data-can="access.manage"') + chip('edit', 'pencil', 'Edit', id(m.user_id)) + chip('remove', 'x', 'Remove', id(m.user_id), 'red'))).join('')}</div>
        ${team.invites.length ? `<h4 class="pg-h">Waiting for them to sign in</h4><div class="sa-list">${team.invites.map(i => row(i, '', chip('share', 'message-square-text', 'Tell them', id(i.email))
          + chip('correct', 'pencil', 'Edit', id(i.email)) + chip('cancel', 'x', 'Take back', id(i.email), 'red'))).join('')}</div>
          <p class="pg-tip">They can sign up or sign in at any time with exactly this email. It doesn't run out.</p>` : ''}
        ${team.listed.length ? `<h4 class="pg-h">No access to the app yet</h4><p class="pg-tip">You saved these people earlier. They can be chosen for appointments, but they can't sign in until you give them access.</p>
          <div class="sa-list">${team.listed.map(t => row(t, '', chip('give', t.email ? 'shield-check' : 'mail', t.email ? 'Give access' : 'Add email', id(t.id), 'on') + chip('unlist', 'x', 'Remove', id(t.id), 'red'))).join('')}</div>` : ''}`;
      window.Page.faces(el);
    }

    /** Adds somebody, gives access to a name of the old list, or corrects somebody who has not signed in yet (`known`). */
    async function add(m, o) {
      const v = await window.Page.ask({ title: o.title, ok: o.ok, wide: true,
        html: `<label class="pg-f"><span>Full name</span><input type="text" name="full_name" maxlength="120" autocomplete="off" value="${E(m.full_name)}"></label>
          <label class="pg-f"><span>Email they will sign in with</span><input name="email" type="email" maxlength="120" autocomplete="off" inputmode="email" required value="${E(m.email)}" ${o.known ? 'readonly' : m.listed_id && !m.email ? 'autofocus' : ''}>
            ${o.known ? '<small>Another email? Take this one back and add them again.</small>' : ''}</label>
          <label class="pg-f"><span>Designation</span><select name="designation" data-change="des">${options(cat, m.designation)}</select><small data-sum>${E(summary(cat, m.designation))}</small></label>
          <label class="pg-f" data-own ${m.designation === 'other' ? '' : 'hidden'}><span>Name of the designation</span><input type="text" name="designation_title" maxlength="60" placeholder="For example: Yoga teacher" value="${E(m.designation === 'other' ? m.designation_label : '')}"></label>
          ${training(m)}
          <label class="pg-f"><span>Mobile number <i>optional</i></span><input name="phone" type="tel" maxlength="20" autocomplete="off" value="${E(m.phone)}"></label>`,
        act: { des: pickDesignation(cat) },
        check: async x => {
          if (!x.full_name) return 'Please write the name.';
          if (!x.email) return 'Please write the email they will sign in with.';
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email)) return 'Please check the email address.';
          if (x.designation === 'other' && !x.designation_title) return 'Please write the name of the designation.';
          const wrong = badYears(x); if (wrong) return wrong;
          await reauth(() => api('/staff/invites', 'POST', { ...x, experience_years: Number(x.experience_years) || 0, listed_id: m.listed_id || '' })); return '';
        } });
      if (!v) return;
      await load();
      if (o.known) { window.showToast('Saved.', 'success'); return; }
      if (await window.Page.ask({ title: `${v.full_name} is added`, html: `<p>They now open the app, tap <b>Create account</b>, choose <b>My clinic added me</b> and use <b>${E(v.email)}</b>. With a Google email they can tap <b>Continue with Google</b> instead. They join your clinic by themselves and only fill in their own profile.</p>`, ok: 'Tell them', cancel: 'Done' })) await share(v.full_name);
    }
  }
  const training = m => `<div class="tm-two"><label class="pg-f"><span>Qualification <i>optional</i></span><input type="text" name="qualification" maxlength="120" autocomplete="off" placeholder="For example: BPT" value="${E(m.qualification)}"></label>
    <label class="pg-f"><span>Experience <i>in years</i></span><input type="number" name="experience_years" min="0" max="70" inputmode="numeric" value="${E(m.experience_years || '')}"></label></div>`;
  const badYears = v => /^\d*$/.test(v.experience_years) && Number(v.experience_years) <= 70 ? '' : 'Please write the experience in full years.';

  const pickDesignation = cat => s => {
    const f = s.closest('form'); f.querySelector('[data-sum]').textContent = summary(cat, s.value); f.querySelector('[data-own]').hidden = s.value !== 'other';
  };

  function share(name) {
    const clinic = window.ClinicProfile.clinicName(), text = `Hello${name ? ' ' + name : ''}, you are added to the team of ${clinic}. Please open ${appLink()}, tap "Create account", choose "My clinic added me" and use the email address that you gave us. If you already have an account, just sign in.`;
    return window.Page.share(text);
  }

  /** Changes a designation (and, on the Team page, the name and the training). Asks what should happen with the access; nothing is replaced silently.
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
      html: `${withName ? `<label class="pg-f"><span>Full name</span><input type="text" name="full_name" maxlength="120" value="${E(m.full_name)}"></label>${training(m)}` : ''}
        <label class="pg-f"><span>Designation</span><select name="designation" data-change="des">${options(cat, m.designation)}</select></label>
        <label class="pg-f" data-own hidden><span>Name of the designation</span><input type="text" name="designation_title" maxlength="60" value="${E(m.designation === 'other' ? m.designation_label || '' : '')}"></label>
        <fieldset class="pg-pick" data-access hidden><legend>What should ${E(m.full_name)} be able to do?</legend>
          <label><input type="radio" name="keep" value="" checked><span><b>The usual access of the new designation</b><small>Their switches change like this:</small></span></label><div data-diff></div>
          <label><input type="radio" name="keep" value="1"><span><b>Exactly what they can do now</b><small>Only the designation changes. Your own changes for this person stay.</small></span></label></fieldset>`,
      act: { des: fresh }, ready: fresh,
      check: async v => {
        const body = {};
        if (withName && !v.full_name) return 'Please write the name.';
        if (withName) {
          const wrong = badYears(v); if (wrong) return wrong;
          if (v.full_name !== m.full_name) body.full_name = v.full_name;
          if (v.qualification !== (m.qualification || '')) body.qualification = v.qualification;
          if (Number(v.experience_years) !== (m.experience_years || 0)) body.experience_years = Number(v.experience_years);
        }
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

  window.Team = { box, designation };
})();
