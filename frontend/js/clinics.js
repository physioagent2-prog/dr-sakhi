/* Signed in, but which clinic? Nobody added them yet: they wait for their clinic, or start their own (never by mistake).
 * One person, several clinics. After signing in, somebody who works in more than one clinic chooses which one to open; the server
 * remembers it. More > Switch Clinic shows the same cards. Opening another clinic always needs a new sign-in, so switching signs
 * this device out first (backend/app/routes/auth.py). */
(function () {
  'use strict';
  const { E, I } = window.Page;
  const WELCOME = 'mb_welcome';      // the clinic that was just chosen: the welcome window is shown for it (js/tour.js)

  function logo(c) {
    const src = window.Brand.logoOf({ logo: c.logo, own_mark: c.own_mark, name: c.name });
    return `<span class="cc-logo">${/^data:image\/svg/.test(src) ? `<i>${E(window.ClinicProfile.clinicInitials(c.name))}</i>` : `<img src="${E(src)}" alt="">`}</span>`;
  }
  /** One card per clinic. The whole card is the button. */
  const cards = list => `<div class="cc-list">${list.map(c => `<button type="button" class="cc-card ${c.current ? 'on' : ''}" data-act="pick" data-id="${E(c.clinic_id)}" ${c.current ? 'aria-disabled="true"' : ''}>
      ${logo(c)}<span class="cc-t"><b>${E(c.name)}</b>${c.owner_name ? `<small>${I('stethoscope', 14)}<span>${E(c.owner_name)}</span></small>` : ''}
        <em>${E(c.designation)}</em>${c.current ? '<em class="now">Open now</em>' : c.invited ? '<em class="new">New for you</em>' : ''}</span>
      ${c.current ? `<span class="cc-ok">${I('circle-check', 22)}</span>` : I('chevron-right', 20)}</button>`).join('')}</div>`;

  // ------------------------------------------------------------------ right after signing in
  const $ = id => document.getElementById(id);
  const head = (title, sub) => { $('clinics-title').textContent = title; $('clinics-sub').innerHTML = sub; };
  const say = text => { const a = $('clinics-alert'); a.className = 'auth-alert ' + (text ? 'warn show' : ''); a.textContent = text || ''; };
  const button = (act, label, cls = 'auth-btn') => `<button type="button" class="${cls}" data-act="${act}"><span class="auth-btn-spinner" aria-hidden="true"></span><span class="auth-btn-label">${label}</span></button>`;

  /** Shows the cards on the sign-in screen. The sign-in opens nothing else until one is chosen. `person` = who signed in. */
  async function choose(person) {
    const box = $('clinics-box');
    window.AuthModule.showView('view-clinics');
    head('One moment', ''); say('');
    box.innerHTML = '<div class="pg-wait"><div class="cp-spin"></div>Looking up your clinics…</div>';
    let list;
    try { list = await API._fetch('/auth/clinics', 'GET'); } catch (err) {
      if (err.status === 401) return;                  // took too long: the sign-in page says so
      box.innerHTML = '<button type="button" class="auth-btn" data-act="again"><span class="auth-btn-label">Try again</span></button>';
      say(err.message); box.onclick = e => { if (e.target.closest('[data-act=again]')) choose(person); };
      return;
    }
    if (!list.length) { if ((person || {}).start === 'ask') whoAreYou(person); else notAdded(person); return; }
    head('Which clinic do you want to open?', list.length > 1 ? 'You work with more than one clinic. We remember your choice, and you can change it later under More, Switch Clinic.' : 'This clinic added your email.');
    box.innerHTML = cards(list);
    box.onclick = async e => {
      const b = e.target.closest('[data-act=pick]'); if (!b || box.classList.contains('busy')) return;
      box.classList.add('busy'); b.classList.add('wait'); say('');
      try {
        const res = await API._fetch('/auth/clinics/choose', 'POST', { clinic_id: b.dataset.id });
        welcomeTo(b.dataset.id);
        await window.AuthModule.finalizeLogin(res);
      } catch (err) {
        if (err.status === 401) return;
        await choose(person); say(err.message);              // for example: the clinic took the invitation back a moment ago
      } finally { box.classList.remove('busy'); }
    };
  }

  /** Runs what a button of these pages does, once at a time, and says what went wrong above it. */
  function acts(on) {
    const box = $('clinics-box');
    box.onclick = async e => {
      const b = e.target.closest('[data-act]'); if (!b || box.classList.contains('busy')) return;
      box.classList.add('busy'); b.classList.add('loading'); say('');
      try { await on[b.dataset.act](); } catch (err) { if (err.status !== 401) say(err.message); }
      finally { box.classList.remove('busy'); b.classList.remove('loading'); }
    };
  }

  /** The first sign-in with Google: nobody asked them yet. */
  function whoAreYou(person) {
    head('Welcome to Dr. Sakhi', 'How do you work with us?');
    $('clinics-box').innerHTML = `<div class="su-who"><button type="button" data-act="own">${I('building-2', 22)}<span><b>I own a clinic</b><small>Set it up and add your team</small></span></button>
      <button type="button" data-act="team">${I('users', 22)}<span><b>My clinic added me</b><small>Join the clinic you work for</small></span></button></div>`;
    acts({ own: () => ownClinic(person, () => whoAreYou(person)), team: () => notAdded(person) });
  }

  /** They came before their clinic added them, or with another email. Nothing is made for them; they are in as soon as the clinic adds it. */
  function notAdded(person) {
    const email = `<b>${E((person || {}).email)}</b>`;
    head('No clinic has added this email yet', `You are signed in with ${email}.`);
    $('clinics-box').innerHTML = `<ol class="su-steps"><li>Ask your clinic to open <b>Clinic Profile, Team</b> and add exactly this email.</li><li>Then tap <b>Check again</b>. Your clinic opens at once.</li></ol>
      <p class="su-tip">Did you give your clinic another email? Sign in with that one instead.</p>
      ${button('check', 'Check again')}<div class="auth-footer-row">Do you have your own clinic?&nbsp;${button('own', 'Set it up', 'auth-link')}</div>`;
    acts({
      check: async () => {
        const list = await API._fetch('/auth/clinics', 'GET');
        if (!list.length) { say(`Not yet. No clinic has added this email so far (checked at ${new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}).`); return; }
        if (list.length > 1) { await choose(person); return; }
        const res = await API._fetch('/auth/clinics/choose', 'POST', { clinic_id: list[0].clinic_id });
        welcomeTo(list[0].clinic_id);
        await window.AuthModule.finalizeLogin(res);
      },
      own: () => ownClinic(person, () => notAdded(person)),
    });
  }

  function ownClinic(person, back) {
    head('What is your clinic called?', 'You are the owner. The next page helps you to set it up.');
    const unnamed = !(person || {}).full_name;      // "My clinic added me" does not ask for it
    $('clinics-box').innerHTML = `${unnamed ? '<div class="auth-field"><label class="auth-label" for="own-name">Your full name<span class="auth-req">*</span></label><input id="own-name" class="auth-input" type="text" maxlength="120" placeholder="e.g. Dr. Asha Rao" autocomplete="name"></div>' : ''}
      <div class="auth-field"><label class="auth-label" for="own-clinic">Clinic name<span class="auth-req">*</span></label>
      <input id="own-clinic" class="auth-input" type="text" maxlength="200" placeholder="Your clinic name" autocomplete="organization"></div>
      ${button('make', 'Set up my clinic')}<div class="auth-footer-row">${button('back', 'Back', 'auth-link')}</div>`;
    const name = $('own-clinic'), me = $('own-name'); (me || name).focus();
    (me || name).onkeydown = name.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('clinics-box').querySelector('[data-act=make]').click(); } };
    acts({
      make: async () => {
        if (me && me.value.trim().length < 2) { say('Please write your full name.'); me.focus(); return; }
        if (name.value.trim().length < 2) { say('Please write the name of your clinic.'); name.focus(); return; }
        let res;
        try { res = await API._fetch('/auth/clinics/own', 'POST', { clinic_name: name.value.trim(), full_name: me ? me.value.trim() : '' }); } catch (err) {
          if (err.code !== 'clinic_waiting') throw err;
          await choose(person); say(err.message); return;      // their clinic added them while they were typing
        }
        await window.AuthModule.finalizeLogin(res);
      },
      back,
    });
  }

  function welcomeTo(id) { try { sessionStorage.setItem(WELCOME, id); } catch (_) {} }
  /** True once for the clinic that was just chosen. */
  function justChosen() {
    try { const id = sessionStorage.getItem(WELCOME); sessionStorage.removeItem(WELCOME); return !!id && id === (window.currentUser || {}).clinic_id; } catch (_) { return false; }
  }

  // ------------------------------------------------------------------ More > Switch Clinic
  function open() {
    let list = [];
    const p = window.Page.open({ title: 'Switch Clinic', sub: 'The clinics you work with', cls: 'cc-page', act: { load, pick: b => pick(list.find(c => c.clinic_id === b.dataset.id)) } });
    return load();

    async function load() {
      p.wait();
      try { list = await API._fetch('/auth/clinics', 'GET'); } catch (err) { if (p.open) p.fail(err, 'load'); return; }
      if (!p.open) return;
      p.body.innerHTML = cards(list) + (list.length > 1 ? `<p class="pg-note">${I('lock-keyhole', 17)}<span>To keep every clinic's data safe, you sign in again before another clinic opens. Each clinic keeps its own patients, staff and permissions.</span></p>`
        : `<p class="pg-note">${I('info', 17)}<span>You work with one clinic. When another clinic adds you with <b>${E(window.currentUser.email)}</b>, it appears here.</span></p>`);
    }
    async function pick(c) {
      if (!await window.Page.ask({ title: `Open ${c.name}?`, ok: 'Sign in again', html: `<div class="cc-ask">${logo(c)}<span><b>${E(c.name)}</b><small>${E(c.designation)}</small></span></div>
        <p>You are signed out of <b>${E(window.ClinicProfile.clinicName() || 'this clinic')}</b> on this device. After you sign in again, ${E(c.name)} opens.</p>` })) return;
      let r;
      window.AuthModule.switching = true;
      try { r = await API._fetch('/auth/clinics/switch', 'POST', { clinic_id: c.clinic_id }); } catch (err) { window.AuthModule.switching = false; throw err; }
      await window.AuthModule.doLogout('switch_clinic', { name: r.name, email: r.email, clinic: r.clinic_id });
    }
  }

  window.Clinics = { choose, open, welcomeTo, justChosen };
})();
