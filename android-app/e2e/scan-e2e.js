// "Scan paper" in the real APK, in an Android emulator (CI: .github/workflows/android-e2e.yml, after apk-e2e.js).
// Checks what a browser test can't: Android's camera permission, the camera picture inside the app's WebView, and
// that the text reader runs there. Android only gives web pages the camera on https or localhost, so this uses
// scan.apk, the same app built for http://localhost:8000, with that port forwarded to the test server.
const { _android } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs');

const PKG = 'com.movebetter.physio', API = 'http://127.0.0.1:8000', OUT = process.env.OUT || 'apk-screens', PW = 'Secret@123';
fs.mkdirSync(OUT, { recursive: true });
const sh = (c) => execSync(c, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = []; let device, p, failed = 0;
const say = (l) => { lines.push(l); console.log(l); };
async function check(name, fn) {
  if (failed) { say('SKIP ' + name + ' (an earlier step failed)'); failed++; return; }   // every step needs the one before
  try { await fn(); say('PASS ' + name); }
  catch (e) {
    failed++; say('FAIL ' + name + ' :: ' + String(e && e.message || e).split('\n')[0]);
    try { sh(`adb exec-out screencap -p > ${OUT}/FAIL-${name.slice(0, 3).trim()}.png`); } catch (_) {}
    try { say('   scanner says: ' + await p.evaluate(() => document.getElementById('scan-ui').innerText.replace(/\s+/g, ' ').slice(0, 300) + ' | ' + navigator.userAgent)); } catch (_) {}
  }
}
const shot = async (n) => { await sleep(700); await device.screenshot({ path: `${OUT}/${n}.png` }); };
// Taps something outside the app's page (Android's own question), found by its id on the screen.
async function tapOnScreen(id, seconds) {
  for (let t = 0; t < seconds; t += 2) {
    try {
      sh('adb shell uiautomator dump /sdcard/ui.xml');
      const node = sh('adb shell cat /sdcard/ui.xml').split('<node ').find((n) => n.includes(`resource-id="${id}"`));
      const b = node && node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
      if (b) { await shot('S2-camera-permission'); sh(`adb shell input tap ${(b[0] + b[2]) / 2 | 0} ${(b[1] + b[3]) / 2 | 0}`); return; }
    } catch (_) { /* the screen was still moving; look again */ }
    await sleep(1500);
  }
  throw new Error('not on screen: ' + id);
}
async function call(method, path, data, token) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: data && JSON.stringify(data) });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(body)}`);
  return body;
}

(async () => {
  [device] = await _android.devices();
  if (!device) throw new Error('no emulator');
  const email = `scan${Date.now()}@example.com`; let token, patient;

  await check('S0 a clinic with one patient, on the test server', async () => {
    await call('POST', '/api/auth/signup', { email, password: PW, full_name: 'Asha Mehta' });
    await fetch(`${API}/api/auth/verify-email?email=${encodeURIComponent(email)}&t=${sh(`python android-app/e2e/link_token.py verify ${email} 60`)}&code=1`, { redirect: 'manual' });
    token = (await call('POST', '/api/auth/login', { email, password: PW })).access_token;
    await call('PUT', '/api/clinic/profile', { clinic: { name: 'Sakhi Physio', type: 'Physiotherapy clinic', address: '12 MG Road', city: 'Pune', phone: '+91 98765 43210', working_days: ['Mon'], opening_time: '09:00', closing_time: '19:00' },
      services: { selected: ['Orthopaedic'], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [], home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 } }, token);
    const look = await call('GET', '/api/clinic/brand', undefined, token);   // its welcome was already seen
    await call('PATCH', '/api/auth/me', { onboarding: { status: 'skipped', step: 0, tips_seen: ['assessment', `welcome-${look.version}`], updated_at: new Date().toISOString() } }, token);
    patient = await call('POST', '/api/patients', { full_name: 'Ravi Shah', gender: 'Male', phone: '9876543211' }, token);
  });

  await check('S1 the app opens and signs in', async () => {
    sh('adb reverse tcp:8000 tcp:8000');
    try { sh(`adb uninstall ${PKG}`); } catch (_) {}
    sh('adb install -r scan.apk'); await device.shell(`am start -W -n ${PKG}/.MainActivity`);
    for (let i = 0; i < 60 && !p; i++) { const wv = device.webViews().find((w) => w.pkg() === PKG); if (wv) p = await wv.page(); else await sleep(1000); }
    await p.waitForSelector('#view-login.active', { timeout: 45000 });
    await p.fill('#login-email', email); await p.fill('#login-password', PW);
    await p.evaluate(() => { document.activeElement.blur(); document.getElementById('login-btn').click(); });
    await p.waitForSelector('#app-section', { state: 'visible', timeout: 60000 });
    await p.waitForFunction(() => typeof addAssessmentFor === 'function' && window.AssessmentScan); await sleep(2500);
    await p.evaluate((id) => addAssessmentFor(id, 1), patient.id);
    await p.waitForSelector('#mode-btn-scan', { state: 'visible' }); await shot('S1-assess');
  });

  await check('S2 "Scan paper" asks for the camera with Android\'s own question, then shows the camera', async () => {
    await p.evaluate(() => document.getElementById('mode-btn-scan').click());
    await tapOnScreen('com.android.permissioncontroller:id/permission_allow_foreground_only_button', 40);
    await p.waitForFunction(() => document.getElementById('scan-video').videoWidth > 0, null, { timeout: 40000 });
    await p.waitForFunction(() => !document.getElementById('scan-shutter').disabled, null, { timeout: 20000 });
    await sleep(6000); await shot('S3-camera');
    say('   camera ' + await p.evaluate(() => { const v = document.getElementById('scan-video'); return v.videoWidth + 'x' + v.videoHeight + ', "' + document.getElementById('scan-hint').textContent + '"'; }));
    const middle = await p.evaluate(() => { const r = document.getElementById('scan-shutter').getBoundingClientRect(); return (r.left + r.width / 2) / document.getElementById('scan-ui').clientWidth; });
    if (Math.abs(middle - 0.5) > 0.05) throw new Error('upright phone, but the capture button is not in the middle: ' + middle);
  });

  await check('S3 a tap on the button captures a page', async () => {
    await p.evaluate(() => document.getElementById('scan-shutter').click());
    await p.waitForFunction(() => document.querySelectorAll('#scan-strip .scan-thumb').length > 0, null, { timeout: 40000 }); await shot('S4-captured');
  });

  await check('S4 an uploaded sheet is read on the phone itself, and shown as text', async () => {
    await p.evaluate(async () => {                       // put one written sheet in the upload box, as the file picker would
      const c = document.createElement('canvas'); c.width = 1240; c.height = 1754; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 1240, 1754); g.fillStyle = '#111'; g.font = '38px sans-serif';
      ['Patient Name: Ravi Shah', 'Chief Complaint: Low back pain', 'Onset of Symptoms: Sudden', 'Pain Intensity (0-10): 6/10', 'Special Tests: SLR positive'].forEach((l, i) => g.fillText(l, 90, 200 + i * 130));
      const box = new DataTransfer(); box.items.add(new File([await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))], 'sheet.jpg', { type: 'image/jpeg' }));
      const input = document.getElementById('scan-file'); input.files = box.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await p.waitForFunction(() => document.querySelectorAll('#scan-strip .scan-thumb').length > 1, null, { timeout: 60000 });
    const t = Date.now();
    await p.evaluate(() => document.getElementById('scan-go').click());
    await p.waitForFunction(() => /Chief complaint:/.test(document.getElementById('an-text').value), null, { timeout: 240000 });
    say('   read in ' + Math.round((Date.now() - t) / 1000) + ' s on the emulator'); await shot('S5-text');
    const got = await p.evaluate(() => document.getElementById('an-text').value);
    if (!/^Chief complaint: Low back pain$/m.test(got) || !/^Pain intensity now: 6\/10$/m.test(got)) throw new Error('read: ' + got);
    await p.waitForFunction(() => /2 scanned pages/.test(document.getElementById('as-scan-panel').textContent), null, { timeout: 40000 }); await shot('S6-pages-kept');
  });

  await check('S5 the assessment and the original pages are saved', async () => {
    await p.evaluate(() => saveAssessment()); await sleep(4000);
    const a = await call('GET', `/api/patients/${patient.id}/assessments/latest?session_number=1`, null, token);
    if (!a || a.entry_mode !== 'scan' || a.chief_complaint !== '' || a.extra?.note?.rows?.chief_complaint !== 'Low back pain' || a.extra.note.rows.pain_intensity !== '6/10') throw new Error('saved: ' + JSON.stringify(a));
    const s = await call('GET', `/api/patients/${patient.id}/scans`, null, token);
    if (s.length !== 1 || s[0].saved_pages.length !== 2) throw new Error('pages: ' + JSON.stringify(s));
  });

  fs.appendFileSync(`${OUT}/RESULTS.txt`, '\n' + lines.join('\n') + '\n');
  await device.close().catch(() => {});
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
