/* "New details for your clinic": clinics and staff who were here before logos, letterpads and staff profiles existed are told about
 * them once, in a window after signing in. Then a small card on the dashboard shows how far they are, until everything is filled in or
 * they said they don't use it. Nothing is blocked. What is missing comes from the server (Brand.todo, /staff/me). */
(function () {
  'use strict';
  const { E, I } = window.Page;
  const CLINIC = { logo: ['Clinic logo', 'Your app, PDFs and emails take their colours from it'], letterpad: ['Letterpad (letterhead)', 'Invoices, receipts and plans are printed on your own page'] };

  /** Null while the clinic is still being set up, and for people who may not change its details. */
  async function clinic() {
    if (!window.Access.can('clinic.edit') || !(window.ClinicProfile.profile || {}).id) return null;
    const b = window.Brand.current && window.Brand.current.todo ? window.Brand.current : await window.Brand.load().catch(() => null);
    return b && b.todo ? { all: Object.keys(CLINIC), todo: b.todo } : null;
  }

  const list = (all, todo, words) => `<ul class="pn-list">${all.map(k => { const done = !todo.includes(k); return `<li class="${done ? 'done' : ''}">${I(done ? 'circle-check' : 'circle-plus', 20)}<span><b>${E(words[k][0])}</b><small>${done ? 'Done' : E(words[k][1])}</small></span></li>`; }).join('')}</ul>`;
  const bar = (done, of) => `<div class="pn-bar" role="img" aria-label="${done} of ${of} completed"><i style="width:${Math.round(done / of * 100)}%"></i></div><small class="pn-n">${done} of ${of} completed</small>`;

  /** The window, once per person and clinic. Resolves with what to remember, after they closed it or came back from the page. */
  async function show(seen) {
    const key = kind => `news-${kind}-${String((window.currentUser || {}).clinic_id || '').slice(0, 24)}`, out = [];
    const c = await clinic();
    if (c && c.todo.length && !seen.includes(key('clinic'))) {
      out.push(key('clinic'));
      if (await window.Page.ask({ title: 'New clinic profile features are available', ok: 'Complete Clinic Profile', cancel: 'Later', html:
        `<p>Your clinic can now have its own look. Please add what is still missing. Everything you saved before stays as it is.</p>${list(c.all, c.todo, CLINIC)}${bar(c.all.length - c.todo.length, c.all.length)}` })) await edit();
    }
    const me = window.StaffProfile.mine;
    if (me && me.earlier && !me.complete && !seen.includes(key('staff'))) {
      out.push(key('staff'));
      if (await window.Page.ask({ title: 'New staff profile features are available', ok: 'Complete Staff Profile', cancel: 'Later', html:
        `<p>Every staff member of <b>${E(me.clinic.name || 'your clinic')}</b> now has a profile of their own. Please fill in what is missing.</p>${list(me.needed, me.missing, Object.fromEntries(me.needed.map(k => [k, [k, 'Still missing']])))}${bar(me.needed.length - me.missing.length, me.needed.length)}` })) await window.StaffProfile.open();
    }
    return out;
  }
  const edit = () => window.ClinicProfile.editLook();

  /** The card on the dashboard. */
  async function remind() {
    const c = await clinic(), old = document.getElementById('pn-card');
    if (!c || !c.todo.length) { if (old) old.remove(); return; }
    const hero = document.querySelector('#dashboard .ds-hero'); if (!hero) return;
    const el = old || document.createElement('div');
    el.id = 'pn-card'; el.className = 'sp-card pn-card';
    el.innerHTML = `<span class="sp-ci">${I('building-2', 20)}</span><span><b>Complete your clinic profile</b><small>Still missing: ${E(c.todo.map(k => CLINIC[k][0].toLowerCase()).join(', '))}</small>${bar(c.all.length - c.todo.length, c.all.length)}</span>
      <span class="pn-acts"><button type="button" class="ds-btn ds-btn-soft" data-go>Complete Clinic Profile</button><button type="button" class="pn-skip" data-skip>We don't use ${c.todo.length > 1 ? 'these' : c.todo[0] === 'logo' ? 'a logo' : 'a letterpad'}</button></span>`;
    el.onclick = e => {
      if (e.target.closest('[data-go]')) edit();
      if (e.target.closest('[data-skip]')) window.Page.run(async () => {
        const words = c.todo.map(k => CLINIC[k][0].toLowerCase()).join(' and ');
        if (!await window.Page.ask({ title: 'Stop reminding you?', html: `<p>You can still add your ${E(words)} at any time under More, Clinic Profile.</p>`, ok: 'We don\'t use it' })) return;
        for (const what of c.todo) await API._fetch('/clinic/brand/skip', 'PUT', { what });
        await window.Brand.load(); remind();
      });
    };
    if (!old) hero.insertAdjacentElement('afterend', el);
  }
  window.addEventListener('clinicProfileUpdated', () => { window.Brand.load().then(remind).catch(() => {}); });

  /** After every sign-in: the look and the clinic's details arrive first. */
  async function onSignedIn(ready) {
    const old = document.getElementById('pn-card'); if (old) old.remove();
    await ready; remind();
  }
  window.ProfileNotice = { show, onSignedIn };
})();
