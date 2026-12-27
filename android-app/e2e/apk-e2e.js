// End-to-end test of the real APK in an Android emulator (CI: .github/workflows/android-e2e.yml).
// Drives the app's own WebView through Playwright's Android support, against a local fake server
// (devserver.py), and saves phone screenshots of every step.
const { _android } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');
const features = require('./features');

const PKG = 'com.movebetter.physio';
const API = 'http://127.0.0.1:8000';           // the server, as the test runner sees it
const OUT = process.env.OUT || 'apk-screens';
const PW = 'Secret@123';
fs.mkdirSync(OUT, { recursive: true });

const sh = (c) => execSync(c, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const tok = (purpose, email, min) => sh(`python android-app/e2e/link_token.py ${purpose} ${email} ${min}`);
const uniq = (p) => p + Date.now() + '@example.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let device, pass = 0, fail = 0; const lines = [];

// The emulator's Google Play services crash now and then; Android then also closes apps connected to them.
// When the app's page closes under a check like that, say so, open the app again and run that check once more.
let relaunch = null;
async function check(name, fn, retried = false) {
  try { await fn(); pass++; const n = retried ? name + ' (passed on a second try, see note above)' : name; lines.push('PASS ' + n); console.log('PASS ' + n); }
  catch (e) {
    if (!retried && relaunch && /has been closed/.test(String(e && e.message))) {
      let why = '';
      try { why = sh('adb logcat -d -v time | grep -E "WIN DEATH.*movebetter|crashed service com.google.android.gms|unstableProviderDied|lowmemorykiller.*Kill" | tail -4'); } catch (_) {}
      const note = 'NOTE ' + name + ' :: the app was closed by Android while the check ran; reopening and trying again. Android log: ' + why.replace(/\s+/g, ' ').slice(0, 600);
      lines.push(note); console.log(note);
      await relaunch(); return check(name, fn, true);
    }
    fail++; const msg = String(e && e.message || e).split('\n')[0]; lines.push('FAIL ' + name + ' :: ' + msg); console.log('FAIL ' + name + ' :: ' + msg);
    try { sh(`adb exec-out screencap -p > ${OUT}/FAIL-${name.slice(0, 3).trim()}.png`); } catch (_) {}
    try { console.log(sh('adb shell dumpsys activity activities | grep -E "ResumedActivity" | head -3')); } catch (e) { console.log('adb gone: ' + e.message.split('\n')[0]); }
  }
}
async function shot(name) { await sleep(700); await device.screenshot({ path: `${OUT}/${name}.png` }); }
let lastPid = -1;
async function page() {
  // After the app restarts, wait for its new WebView (a new process), not the closed one.
  for (let i = 0; i < 60; i++) {
    const wv = device.webViews().find((w) => w.pkg() === PKG && w.pid() !== lastPid && !w._closed);
    if (wv) { const pg = await wv.page(); return pg; }
    await sleep(1000);
  }
  throw new Error('the app\'s WebView did not appear');
}
async function samePage() {
  const wv = device.webViews().find((w) => w.pkg() === PKG); if (!wv) return page(); return wv.page();
}
async function launch() { await device.shell(`am start -W -n ${PKG}/.MainActivity`); return page(); }
async function restart() {
  const cur = device.webViews().find((w) => w.pkg() === PKG); lastPid = cur ? cur.pid() : -1;
  // Like swiping the app away: Android stops it first (onStop), then the process is killed.
  await device.shell('input keyevent KEYCODE_HOME'); await sleep(1500);
  await device.shell(`am force-stop ${PKG}`); await sleep(1500); return launch();
}
async function resumed() { return (await device.shell('dumpsys activity activities')).toString().split('\n').filter((l) => /ResumedActivity/.test(l)).join(' '); }
async function loginPage(p) { await p.waitForSelector('#view-login.active', { timeout: 45000 }); }
async function appShown(p) { await p.waitForSelector('#app-section', { state: 'visible', timeout: 45000 }); }
async function login(p, email, pw = PW) {
  await p.fill('#login-email', email); await p.fill('#login-password', pw); await sleep(300);
  // Submit the form directly: the on-screen keyboard and toasts can cover the button on a small emulator.
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); document.getElementById('login-btn').click(); });
}
async function post(path, data, headers = {}) {
  const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const verifyLink = (email) => fetch(`${API}/api/auth/verify-email?email=${encodeURIComponent(email)}&t=${tok('verify', email, 60)}&code=1`, { redirect: 'manual' });
async function openAuthReturn(params) {
  const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('\\&');
  await device.shell(`am start -W -a android.intent.action.VIEW -d movebetter://auth?${q}`);
}

(async () => {
  [device] = await _android.devices();
  if (!device) throw new Error('no emulator');
  // Video of the whole test (3-minute pieces, the most screenrecord allows), kept with the screenshots.
  const { spawn } = require('child_process');
  let part = 0; let recording = true; let rec = null;
  const record = () => {
    if (!recording) return;
    part++;
    rec = spawn('adb', ['shell', 'screenrecord', '--time-limit', '180', '--bit-rate', '2000000', '--size', '540x1200', `/sdcard/apk-test-${part}.mp4`]);
    rec.on('exit', () => setTimeout(record, 200));
  };
  record();
  process.on('exit', () => { recording = false; });
  global.stopRecording = async () => {
    recording = false; try { execSync('adb shell pkill -INT screenrecord'); } catch (_) {}
    await sleep(3000);
    for (let i = 1; i <= part; i++) { try { execSync(`adb pull /sdcard/apk-test-${i}.mp4 ${OUT}/video-part-${i}.mp4`); } catch (_) {} }
  };
  let p;
  relaunch = async () => { const cur = device.webViews().find((w) => w.pkg() === PKG); lastPid = cur ? cur.pid() : -1; await device.shell(`am force-stop ${PKG}`); await sleep(1500); p = await launch(); };

  const newest = (v) => features({ v, check, shot, link: verifyLink, login, page: async () => (p = await samePage()) });
  // U. Working in version 2.2.0, which some phones still have, and installing the new APK over it
  if (fs.existsSync('old.apk')) {
    await check('U1 old app (before update) installs and opens', async () => {
      sh('adb install -r old.apk'); p = await launch(); await loginPage(p); await shot('0-old-app-before-update');
    });
    await newest('2.2.0');
  }
  await check('U2 new APK installs over the old one (update, no uninstall), and stays signed in', async () => {
    const cur = device.webViews().find((w) => w.pkg() === PKG); lastPid = cur ? cur.pid() : -1;
    await device.shell('input keyevent KEYCODE_HOME'); await sleep(1500);
    sh('adb install -r new.apk'); p = await launch();
    if (fs.existsSync('old.apk')) { await appShown(p); await p.evaluate(() => window.AuthModule.doLogout()); p = await samePage(); }
  });
  await check('U3 after the update the app opens straight on the one Dr. Sakhi sign-in (no blue screen)', async () => {
    p = await samePage(); await loginPage(p);
    const t = await p.evaluate(() => document.title + ' ' + document.body.innerText);
    if (!/Dr\. Sakhi/.test(t) || /Move Better/i.test(t)) throw new Error('old name on screen');
    await shot('1-sign-in');
  });

  // A. First-time user
  const emailA = uniq('first');
  await check('A1 first-time: create account in the app shows "waiting for you to verify"', async () => {
    await p.click('#goto-signup'); await p.click('#signup-who [data-who=own]');
    await p.fill('#signup-name', 'Asha Mehta'); await p.fill('#signup-email', emailA); await p.fill('#signup-phone-num', '9876543210');
    await p.fill('#signup-clinic', 'Sakhi Physio Care'); await p.fill('#signup-password', PW); await p.fill('#signup-confirm', PW);
    await p.check('#signup-consent'); await sleep(1500); await shot('2-create-account');
    await p.click('#signup-btn'); await p.waitForSelector('#view-verify-email.active', { timeout: 30000 }); await shot('3-waiting-for-verify');
  });
  await check('A2 first-time: tapping the email link verifies, and the app moves to sign in by itself', async () => {
    const r = await verifyLink(emailA); if (!/mode=verified/.test(r.headers.get('location') || '')) throw new Error('link: ' + r.headers.get('location'));
    await loginPage(p); if (await p.inputValue('#login-email') !== emailA) throw new Error('email not filled in'); await shot('4-verified-sign-in');
  });
  await check('A3 first-time: sign in opens clinic setup', async () => {
    await login(p, emailA);
    for (let i = 0; i < 15; i++) {   // say what the phone shows while signing in
      await sleep(2000);
      const st = await p.evaluate(() => ({ app: getComputedStyle(document.getElementById('app-section')).display,
        view: (document.querySelector('.auth-view.active') || {}).id, alert: (document.getElementById('login-alert') || {}).textContent })).catch((e) => 'eval failed: ' + e.message);
      console.log('   after sign-in +' + (i + 1) * 2 + 's', JSON.stringify(st), sh('adb shell dumpsys meminfo | grep -E "Free RAM|Used RAM" | head -2').replace(/\s+/g, ' '));
      if (st && st.app && st.app !== 'none') break;
    }
    await appShown(p); await shot('5-signed-in');
  });

  // B. Returning user
  await check('B1 returning: closing and reopening the app stays signed in', async () => { p = await restart(); await appShown(p); await shot('6-reopened-signed-in'); });
  await check('B2 returning: sign out shows the sign-in page, and stays signed out after reopening', async () => {
    await p.evaluate(() => window.AuthModule.doLogout()); p = await samePage(); await loginPage(p);
    p = await restart(); await loginPage(p);
  });
  await check('B3 returning: wrong password shows an error and does not sign in', async () => {
    await login(p, emailA, 'Wrong@1234');
    // Right after Android closed and reopened the app, the answer can take longer than a moment.
    await p.waitForFunction(() => document.getElementById('login-alert').textContent.trim().length >= 5, null, { timeout: 20000 })
      .catch((e) => { throw /has been closed/.test(e.message) ? e : new Error('no error shown'); });
    await sleep(500);
    if (await p.isVisible('#app-section')) throw new Error('signed in with a wrong password'); await shot('7-wrong-password');
  });
  await check('B4 returning: right password signs in', async () => { await login(p, emailA); await appShown(p); });
  await check('B5 returning: app sign-in after an app update keeps working', async () => {
    const cur = device.webViews().find((w) => w.pkg() === PKG); lastPid = cur ? cur.pid() : -1;
    await device.shell('input keyevent KEYCODE_HOME'); await sleep(1500);      // people leave the app to update it; that is when it saves the sign-in
    sh('adb install -r new.apk'); p = await launch(); await appShown(p);
  });

  // C. Verification links
  const emailC = uniq('relink');
  await check('C1 an older email still verifies after "Resend"', async () => {
    await post('/api/auth/signup', { email: emailC, password: PW, full_name: 'Ravi Shah', phone: '9876500000', clinic_name: 'X' });
    await post('/api/auth/resend-verification', { email: emailC });
    const r = await verifyLink(emailC); if (!/mode=verified/.test(r.headers.get('location'))) throw new Error(r.headers.get('location'));
    const again = await verifyLink(emailC); if (!/mode=verified/.test(again.headers.get('location'))) throw new Error('second tap failed');
  });
  const emailD = uniq('expired');
  await check('C2 expired link: "Send a new link" waits, then continues by itself once the new link is tapped', async () => {
    await post('/api/auth/signup', { email: emailD, password: PW, full_name: 'Neha Rao', phone: '9876511111', clinic_name: 'X' });
    await p.evaluate(() => window.AuthModule.doLogout()); p = await samePage(); await loginPage(p);
    await p.goto(`http://10.0.2.2:8000/app/?mode=verify_failed&email=${encodeURIComponent(emailD)}&p=${tok('pending', emailD, 60)}`);
    await p.waitForSelector('#view-link-expired.active', { timeout: 30000 }); await shot('8-link-expired');
    await p.click('#link-expired-btn'); await p.waitForSelector('#view-verify-email.active', { timeout: 30000 }); await shot('9-new-link-sent');
    await verifyLink(emailD); await loginPage(p); await login(p, emailD); await appShown(p);
  });

  // D. Continue with Google (the parts that run on the phone; Google's own page needs a real account)
  await check('D1 Google: the button leaves the app for the browser (Google blocks sign-in inside apps)', async () => {
    await p.evaluate(() => window.AuthModule.doLogout()); p = await samePage(); await loginPage(p);
    await p.click('#google-login-btn'); await sleep(5000);
    const top = await resumed();
    if (top.includes(PKG)) {
      // No browser on this emulator image: the app must say so instead of crashing.
      const t = await p.textContent('#login-alert'); if (!/browser/i.test(t)) throw new Error('stayed in app with no message: ' + top);
      lines.push('     note: this emulator has no browser, so the app showed its "no web browser" message');
    }
    await shot('10-google-opens-browser');
  });
  await check('D2 Google: coming back signed in opens the app signed in', async () => {
    const r = await post('/api/auth/login', { email: emailA, password: PW }, { 'X-Client': 'android' });
    if (!r.body || !r.body.refresh_token) throw new Error('no token from server');
    await openAuthReturn({ token: r.body.access_token, refresh_token: r.body.refresh_token });
    p = await samePage(); await appShown(p); await shot('11-back-from-google-signed-in');
  });
  await check('D3 Google: still signed in after closing and reopening the app', async () => { p = await restart(); await appShown(p); });
  await check('D4 Google: cancelled or failed shows the reason on the sign-in page', async () => {
    await p.evaluate(() => window.AuthModule.doLogout()); p = await samePage(); await loginPage(p);
    await openAuthReturn({ error: 'Google sign-in was cancelled.' }); p = await samePage(); await loginPage(p); await sleep(1000);
    const t = await p.textContent('#login-alert'); if (!/cancelled/.test(t)) throw new Error('alert: ' + t); await shot('12-google-cancelled');
  });

  // E. Looks
  await check('E1 the Dr. Sakhi symbol is on the sign-in screen and the page is light in the app', async () => {
    const mark = await p.$eval('.auth-mobile-logo img', (e) => e.src + ' ' + e.naturalWidth);
    if (!/dr-sakhi-mark\.svg [1-9]/.test(mark)) throw new Error(mark);
  });

  await check('E2 windows such as Approve Treatment Plan have a height inside the app', async () => {
    const size = await p.evaluate(() => {
      const ruler = document.createElement('div'); ruler.style.cssText = 'position:absolute;height:100vh;width:1px'; document.body.appendChild(ruler);
      const box = document.createElement('div'); box.className = 'sched-overlay open txo';
      box.innerHTML = '<div class="sched-modal"><div class="sched-header">x</div><div class="sched-body"><div style="height:300px"></div></div></div>'; document.body.appendChild(box);
      const out = { vh: ruler.offsetHeight, window: window.innerHeight, modal: box.firstChild.offsetHeight }; ruler.remove(); box.remove(); return out;
    });
    console.log('   sizes ' + JSON.stringify(size));
    if (size.modal < 300 || size.vh < 300) throw new Error(JSON.stringify(size));
  });

  // F. The newest features in the current app
  await newest(process.env.NEW_VERSION || 'new');

  await global.stopRecording();
  await device.close();
  const summary = `${pass} passed, ${fail} failed`;
  fs.writeFileSync(`${OUT}/RESULTS.txt`, lines.join('\n') + '\n\n' + summary + '\n');
  console.log('\n' + summary);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
