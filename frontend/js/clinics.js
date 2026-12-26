/* One person, several clinics. After signing in, somebody who works in more than one clinic chooses which one to open; the server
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
  /** Shows the cards on the sign-in screen. The sign-in opens nothing else until one is chosen. */
  async function choose() {
    const box = document.getElementById('clinics-box');
    window.AuthModule.showView('view-clinics');
    box.innerHTML = '<div class="pg-wait"><div class="cp-spin"></div>Looking up your clinics…</div>';
    const say = text => { const a = document.getElementById('clinics-alert'); a.className = 'auth-alert ' + (text ? 'warn show' : ''); a.textContent = text || ''; };
    let list;
    try { list = await API._fetch('/auth/clinics', 'GET'); } catch (err) {
      if (err.status === 401) return;                  // took too long: the sign-in page says so
      box.innerHTML = '<button type="button" class="auth-btn" data-act="again"><span class="auth-btn-label">Try again</span></button>';
      say(err.message); box.onclick = e => { if (e.target.closest('[data-act=again]')) { say(''); choose(); } };
      return;
    }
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
        await choose(); say(err.message);              // for example: the clinic took the invitation back a moment ago
      } finally { box.classList.remove('busy'); }
    };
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
