// The newest features inside one installed app version (used by apk-e2e.js for 2.2.0 and for the current one). The pages come from the
// server, so an older app shows them too, but in its own window: up to 2.3.0 that one has no height for 100vh.
const PW = 'Secret@123', API = 'http://127.0.0.1:8000';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

async function call(method, path, data, token) {
  const from = `10.${[0, 0, 0].map(() => 1 + Math.floor(Math.random() * 250)).join('.')}`;      // the server allows ten new accounts an hour per address
  const r = await fetch(API + '/api' + path, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: data && JSON.stringify(data) });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(body)}`);
  return body;
}

/** t = { check, shot, link(email): opens the verification link, login(page, email), page(): the page of the app now, v: "2.2.0" } */
module.exports = async function features(t) {
  const { check, shot, v } = t, tag = v.replace(/\W/g, '') + Date.now(), email = `nina${tag}@example.com`, name = (n) => `F${n} [${v}] `;
  let alpha, beta, patient;
  const account = async (mail, full_name) => { await call('POST', '/auth/signup', { email: mail, password: PW, full_name }); await t.link(mail); };
  const clinic = async (title) => {
    const mail = `${title.split(' ')[0].toLowerCase()}${tag}@example.com`; await account(mail, `Dr. ${title.split(' ')[0]}`);
    const { access_token } = await call('POST', '/auth/login', { email: mail, password: PW });
    await call('PUT', '/clinic/profile', { clinic: { name: title, type: 'Physiotherapy clinic', address: '12 MG Road', city: 'Pune', phone: '+91 98765 43210', working_days: DAYS, opening_time: '08:00', closing_time: '20:00' },
      services: { selected: ['Orthopaedic'], custom: [] }, infrastructure: { treatment_rooms: 2, amenities: [] }, equipment: [{ name: 'Resistance bands', quantity: 4 }], staff_counts: { physiotherapists: 2 }, staff: [], home_visit: { available: false }, capacity: { session_duration_mins: 60 }, trash_days: 60 }, access_token);
    return access_token;
  };
  const inside = async (sel) => t.page().then((p) => p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { h: Math.round(r.height), ok: r.height > 100 && r.top >= -1 && r.bottom <= innerHeight + 1, r: [r.top, r.bottom, innerHeight].map(Math.round).join() }; }, sel));
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  const tap = async (sel) => (await t.page()).evaluate((s) => document.querySelector(s).click(), sel);
  // The emulator's Google services crash now and then and Android closes the app with them (see check() in apk-e2e.js). A check that runs
  // again goes on from what is on the screen: 'login', 'choose' or 'app'.
  const now = async (p) => (await p.waitForFunction(() => {
    const seen = (s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; };
    return seen('#app-section') ? 'app' : seen('#view-clinics') ? 'choose' : seen('#view-login') ? 'login' : '';
  }, null, { timeout: 45000 })).jsonValue();
  const clear = async (p) => { await p.waitForTimeout(4000); await p.evaluate(() => { const b = document.querySelector('.bw-hello:not(.bye) .bw-go'); if (b) b.click(); }); await p.waitForTimeout(3000); await p.evaluate(() => window.Page.closeAll()); };
  /** Signed in, whatever was going on when it was closed (in the middle of renewing the sign-in, the server asks for a new one). */
  const inApp = async (p) => { if (await now(p) === 'login') { await t.login(p, email); await p.waitForSelector('#app-section', { state: 'visible', timeout: 45000 }); } await clear(p); };
  const openPlan = async (p) => {
    await p.evaluate(() => window.DSShell.go('treatment-plan')); await p.waitForSelector('#txp-search', { state: 'visible', timeout: 45000 });
    await p.locator('.txp-pt', { hasText: 'Ravi Shah' }).first().evaluate((b) => b.click()); await p.waitForSelector('#txp-rail', { state: 'visible', timeout: 30000 });
  };
  const opens = async (p, title) => p.waitForFunction((n) => document.querySelector('.header-info h1').textContent.includes(n), title, { timeout: 30000 });
  const tries = {}, again = (k) => { tries[k] = (tries[k] || 0) + 1; return tries[k] > 1; };
  const welcome = async (p, text) => {
    await p.waitForSelector('.bw-joined', { timeout: 45000 }); const said = await p.textContent('.bw-joined'); must(said.includes(text), 'welcome: ' + said);
    await shot(`F-${v}-welcome`); await tap('.bw-go');
    await p.waitForSelector('.sp-form', { timeout: 20000 }); await p.evaluate(() => window.Page.closeAll());
  };

  await check(name(0) + 'two clinics that added the same person, a patient and a long chat', async () => {
    alpha = await clinic('Alpha Physio'); beta = await clinic('Beta Rehab');
    await call('POST', '/clinic/staff/invites', { email, full_name: 'Nina Kapoor', designation: 'doctor' }, alpha);
    await call('POST', '/clinic/staff/invites', { email, full_name: 'Nina Kapoor', designation: 'front_desk' }, beta);
    await account(email, 'Nina Kapoor');
    patient = await call('POST', '/patients', { full_name: 'Ravi Shah', gender: 'Male', date_of_birth: '1980-05-01', phone: '9876543211' }, alpha);
    await call('PUT', `/patients/${patient.id}/assessments`, { session_number: 1, chief_complaint: 'Right knee pain climbing stairs', pain_score: 5, onset: '3 months', range_of_motion: 'Knee flexion 110', status: 'completed' }, alpha);
    const at = `/treatment/patients/${patient.id}/plans`, url = `${at}/${(await call('POST', at, { assessment_session: 1 }, alpha)).id}`;
    for (let i = 1; i <= 7; i++) await call('POST', `${url}/chat`, { message: `Message number ${i}: he had some pain after the last session and rested for a day.` }, alpha);
    await call('POST', `${url}/generate`, { acknowledge_flags: true }, alpha); await call('POST', `${url}/show`, {}, alpha);
  });
  await check(name(1) + 'signing in asks which clinic to open, and the chosen one says welcome', async () => {
    const p = await t.page(), retry = again('choose'), at = await now(p);
    if (at === 'app') { must(retry, 'signed in without asking'); await clear(p); return opens(p, 'Alpha Physio'); }
    if (at === 'login') await t.login(p, email);
    await p.waitForSelector('.cc-card', { timeout: 45000 }); must(await p.locator('.cc-card').count() === 2, 'not two clinics');
    await shot(`F-${v}-which-clinic`); await p.locator('.cc-card', { hasText: 'Alpha Physio' }).evaluate((b) => b.click());
    await welcome(p, 'Alpha Physio as Doctor');
  });
  await check(name(2) + 'the guided tour fits on the screen, step by step', async () => {
    const p = await t.page();
    if (again('tour')) { await inApp(p); if (!await p.locator('.ds-tour.on').count()) { await tap('#a-help'); await p.waitForSelector('.ds-help-tour'); await tap('.ds-help-tour'); } }
    await p.waitForSelector('.ds-tour.on', { timeout: 20000 });
    for (let i = 0; i < 6; i++) {
      await p.waitForTimeout(1500); const c = await inside('.ds-tour-card'); must(c.ok, `step ${i}: ${c.r}`); if (i === 2) await shot(`F-${v}-tour`);
      await tap('.ds-tour-acts [data-act=next]');
    }
    await p.waitForTimeout(1500); await tap('.ds-tour-x'); await p.waitForSelector('.ds-tour.on', { state: 'hidden' });
  });
  await check(name(3) + 'the Treatment Assistant: the bar on the right goes back to the first message', async () => {
    const p = await t.page(); if (again('chat')) await inApp(p); await openPlan(p);
    await p.locator('#txp-msgs').evaluate((b) => b.scrollIntoView({ block: 'center' })); await p.waitForTimeout(800);
    must(await p.locator('#txp-msgs').evaluate((b) => b.scrollHeight - b.clientHeight - b.scrollTop) < 4, 'not at the newest message');
    const r = await p.locator('#txp-rail').boundingBox(), i = await p.locator('#txp-rail i').boundingBox();
    await p.mouse.move(i.x + 4, i.y + i.height / 2); await p.mouse.down(); await p.mouse.move(i.x + 4, r.y + r.height / 2, { steps: 4 }); await p.mouse.move(i.x + 4, r.y - 30, { steps: 4 }); await p.mouse.up();
    must(await p.locator('#txp-msgs').evaluate((b) => b.scrollTop) < 2, 'the bar did not move the chat'); await shot(`F-${v}-chat`);
    await tap('#txp-latest'); await p.waitForTimeout(1200); must(await p.locator('#txp-latest').isHidden(), 'Latest did not go to the end');
  });
  await check(name(4) + 'the Approve Treatment Plan window is on the screen, not only a blur', async () => {
    const p = await t.page(); if (again('approve')) { await inApp(p); await openPlan(p); } await tap('#txp-approve'); await p.waitForSelector('#txa', { state: 'visible', timeout: 20000 }); await p.waitForTimeout(800);
    const w = await inside('.txo .sched-modal'); await shot(`F-${v}-approve`); must(w.ok && w.h > 300, JSON.stringify(w)); await p.reload();
  });
  await check(name(5) + 'Switch Clinic signs out, and the next sign-in opens the other clinic', async () => {
    let p = await t.page(); const retry = again('switch');
    if (retry) {      // it was closed on the way: the server knows how far it came
      await inApp(p); if (/Beta/.test(await p.textContent('.header-info h1'))) return;
    }
    await p.waitForSelector('#app-section', { state: 'visible', timeout: 45000 }); await p.evaluate(() => window.DSShell.openMenu()); await tap('[data-tour=menu-switch]');
    await p.waitForSelector('.cc-page .cc-card'); await shot(`F-${v}-switch`);
    await p.locator('.cc-page .cc-card', { hasText: 'Beta Rehab' }).evaluate((b) => b.click()); await p.waitForSelector('.pg-ask [type=submit]'); await tap('.pg-ask [type=submit]');
    await p.waitForFunction(() => /Sign in again to open Beta Rehab/.test((document.getElementById('login-alert') || {}).textContent), null, { timeout: 45000 });
    p = await t.page(); await t.login(p, email); await welcome(p, 'Beta Rehab as Front desk');
  });
  await check(name(6) + 'removed by the clinic: signed out with the reason, and the other clinic is still there', async () => {
    let p = await t.page(); if (again('removed') && await now(p) === 'app' && /Alpha/.test(await p.textContent('.header-info h1'))) return;
    const who = (await call('GET', '/clinic/staff', undefined, beta)).members.find((m) => m.email === email);
    if (who) await call('DELETE', `/clinic/staff/${who.user_id}`, undefined, beta);      // already gone when the check runs again
    await p.waitForFunction(() => /access to Beta Rehab was removed by the clinic administrator/.test((document.getElementById('login-alert') || {}).textContent), null, { timeout: 60000 });
    await shot(`F-${v}-removed`); p = await t.page(); await t.login(p, email);
    await p.waitForSelector('#app-section', { state: 'visible', timeout: 45000 });
    await p.waitForFunction(() => /Alpha Physio/.test(document.querySelector('.header-info h1').textContent), null, { timeout: 20000 });
  });
  await check(name(7) + 'the Team page of the clinic profile, the letters of the person, and signing out to the sign-in page', async () => {
    let p = await t.page(); if (again('team')) await inApp(p);
    const who = (await call('GET', '/clinic/staff', undefined, alpha)).members.find((m) => m.email === email);
    const has = await call('GET', `/access/staff/${who.user_id}`, undefined, alpha);
    if (!has.on.includes('staff.manage')) await call('PUT', `/access/staff/${who.user_id}`, { on: [...has.on, 'staff.view', 'staff.manage', 'clinic.view', 'clinic.edit'], version: has.version }, alpha);
    await p.reload(); p = await t.page(); must(await now(p) === 'app', 'opening the app again asked to sign in'); await clear(p);
    must((await p.textContent('#a-avatar')).trim() === 'NK', 'the circle: ' + await p.textContent('#a-avatar'));
    await p.evaluate(() => window.DSShell.openMenu()); await tap('[data-tour=menu-clinic]'); await p.waitForSelector('.cp-root [data-act=edit]'); await tap('.cp-root [data-act=edit]');
    await tap(".cp-steps [data-goto='5']"); await p.waitForSelector('.tm-box .sa-list'); must((await p.textContent('.tm-box')).includes('Dr. Alpha'), 'the team is not there');
    const w = await inside('.cp-body'); await shot(`F-${v}-team`); must(w.ok && w.h > 300, JSON.stringify(w));
    await tap('.tm-box [data-act=add]'); await p.waitForSelector('.pg-ask [name=email]'); const a = await inside('.pg-ask .pg-card'); await shot(`F-${v}-add-staff`); must(a.ok, JSON.stringify(a));
    await p.evaluate(() => { window.Page.closeAll(); window.AuthModule.doLogout(); });
    p = await t.page(); must(await now(p) === 'login', 'not on the sign-in page'); await p.waitForTimeout(3000); p = await t.page(); await p.waitForSelector('#login-btn', { state: 'visible', timeout: 45000 });
  });
  await check(name(8) + '"My clinic added me": an account without a name or a clinic name, waiting for the clinic, and in as soon as it adds the email', async () => {
    let p = await t.page(); const mail = `mira${again('join') ? 'again' : ''}${tag}@example.com`;
    if (await now(p) !== 'login') { await p.evaluate(() => window.AuthModule.doLogout()); p = await t.page(); must(await now(p) === 'login', 'not on the sign-in page'); }
    await tap('#goto-signup'); await tap('#signup-who [data-who=team]'); must(!await p.isVisible('#signup-clinic'), 'it asks for a clinic name'); must(!await p.isVisible('#signup-name'), 'it asks for a name');
    await p.fill('#signup-email', mail); await p.fill('#signup-password', PW); await p.fill('#signup-confirm', PW); await p.check('#signup-consent');
    await p.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); }); await shot(`F-${v}-join`);
    await tap('#signup-btn'); await p.waitForSelector('#view-verify-email.active', { timeout: 30000 }); await t.link(mail);
    await p.waitForFunction(() => { const e = document.querySelector('#view-clinics'); return document.querySelector('#view-login.active') || (e && e.getClientRects().length); }, null, { timeout: 45000 });
    if (await now(p) === 'login') await t.login(p, mail);
    await p.waitForFunction(() => /No clinic has added this email yet/.test(document.getElementById('clinics-title').textContent), null, { timeout: 45000 }); await shot(`F-${v}-waiting`);
    await call('POST', '/clinic/staff/invites', { email: mail, full_name: 'Mira Patil', designation: 'front_desk' }, alpha);
    await tap('#clinics-box [data-act=check]'); await p.waitForSelector('#app-section', { state: 'visible', timeout: 45000 }); await opens(p, 'Alpha Physio');      // the app update that follows keeps this sign-in
  });
};
