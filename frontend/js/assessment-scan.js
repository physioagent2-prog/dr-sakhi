/* Dr. Sakhi: "Scan paper" in Assess. Camera or upload -> pages -> text -> doctor checks -> assessment form.
 *
 * js/scan-worker.js finds the sheet and reads it, on this device. js/scan-parse.js places the text into fields.
 * This file is the screens, and the hand-over to the normal form: the doctor still saves with the usual buttons.
 * The original pages are kept with the patient's session (backend/app/routes/scans.py).
 */
(function () {
  'use strict';

  var MAX_PAGES = 10, MAX_FILE_MB = 25;
  var PDF = { base: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/',
    lib: ['pdf.min.mjs', 'sha384-z/XbAtvhBXJoK+yvYimnFuTCF6/2wTCDSIFD09/HtIfwFtvDKOMdAe5Z3wOChkmW'], worker: ['pdf.worker.min.mjs', 'sha384-vbNBYP03jHFPlgtK4qSXtazEmGfmpTWlSsfq9OiU20MroW/Q9TbaEXiM7PpeWg+6'] };
  // Automatic capture: the sheet must look right, and stay still, for this long.
  var HOLD_MS = 650, STILL = 0.018, MIN_SHARP = 0.6, BLURRED = 0.45, SAME_PAGE = 0.93, OTHER_PAGE = 0.85;
  var HINTS = {
    starting: 'Starting the camera…', searching: 'Point the camera at the sheet', dark: 'Too dark. Move to better light',
    cut: 'Fit the whole sheet in view', closer: 'Move closer', tilt: 'Hold the phone flat above the sheet',
    straighten: 'Turn the phone in line with the sheet', glare: 'Too much glare. Tilt away from the light', blur: 'Hold steady, focusing…',
    ready: 'Hold still…', next: 'Captured. Turn to the next page', same: 'This page is already captured',
    manual: 'Tap the button to capture', full: 'That is the most pages one scan can have',
  };

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return window.DS.esc(String(s == null ? '' : s)); };
  var icon = function (n, s) { return window.DS.icon(n, s || 20); };

  var S = null;         // the scan that is open now
  var applied = null;   // what the last scan put into the form: { patientId, session, notes, painUnset }
  var saved = { key: '', scans: [] };
  var uploads = {};     // scan uploads by patient and session: { state, left, message }

  /* ---------- the two workers ---------- */

  function Helper(role) {
    var self = this, calls = {}, n = 0;
    this.worker = new Worker('js/scan-worker.js?v=1');
    this.worker.onmessage = function (e) {
      var c = calls[e.data.id]; if (!c) return;
      if (!('ok' in e.data)) { if (c.progress) c.progress(e.data.progress); return; }
      delete calls[e.data.id];
      if (e.data.ok) c.ok(e.data); else c.fail(new Error(e.data.error));
    };
    this.worker.onerror = function (e) { Object.keys(calls).forEach(function (k) { calls[k].fail(new Error(e.message || 'The scanner stopped.')); delete calls[k]; }); };
    this.call = function (msg, transfer, progress) {
      return new Promise(function (ok, fail) {
        calls[++n] = { ok: ok, fail: fail, progress: progress };
        msg.id = n; self.worker.postMessage(msg, transfer || []);
      });
    };
    this.stop = function () { self.worker.terminate(); Object.keys(calls).forEach(function (k) { calls[k].fail(new Error('closed')); }); calls = {}; };
    this.load = function () { return self.call({ type: 'load', role: role }); };
  }

  /* ---------- pictures ---------- */

  function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function toBlob(canvas, type, q) { return new Promise(function (ok, no) { canvas.toBlob(function (b) { if (b) ok(b); else no(new Error('Could not save the picture.')); }, type, q); }); }
  function pixels(source, w, h) {
    var c = canvasOf(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(source, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h); c.width = c.height = 0;   // gives the memory back at once on phones
    return d;
  }
  function pictureOf(imageData) { var c = canvasOf(imageData.width, imageData.height); c.getContext('2d').putImageData(imageData, 0, 0); return c; }

  // The stored original: full colour, about 180 KB, so it fits the free database.
  async function forStorage(blob) {
    var bmp = await createImageBitmap(blob);
    try {
      var steps = [[1600, 0.72], [1600, 0.55], [1400, 0.5], [1200, 0.45], [1000, 0.4]], out = null;
      for (var i = 0; i < steps.length; i++) {
        var k = Math.min(1, steps[i][0] / Math.max(bmp.width, bmp.height));
        var c = canvasOf(Math.round(bmp.width * k), Math.round(bmp.height * k));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        out = await toBlob(c, 'image/webp', steps[i][1]);
        if (out.type !== 'image/webp') out = await toBlob(c, 'image/jpeg', steps[i][1]);   // Safari has no WebP writer
        c.width = c.height = 0;
        if (out.size <= 180 * 1024) return out;
      }
      return out;
    } finally { bmp.close(); }
  }

  function alike(a, b) {   // 1 = the same page
    var n = a.length, ma = 0, mb = 0, i;
    for (i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    var top = 0, da = 0, db = 0;
    for (i = 0; i < n; i++) { var x = a[i] - ma, y = b[i] - mb; top += x * y; da += x * x; db += y * y; }
    return da && db ? top / Math.sqrt(da * db) : 0;
  }

  /* ---------- opening and closing ---------- */

  function shell() {
    if ($('scan-ui')) return;
    var el = document.createElement('div');
    el.id = 'scan-ui'; el.className = 'scan-ui'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Scan paper assessment');
    el.innerHTML =
      '<div class="scan-view" id="scan-camera">' +
        '<div class="scan-top"><button type="button" class="scan-ib" data-do="close" aria-label="Close">' + icon('x', 22) + '</button>' +
          '<div class="scan-who"><b>Scan paper</b><small id="scan-who"></small></div>' +
          '<button type="button" class="scan-ib" id="scan-torch" data-do="torch" aria-label="Light" aria-pressed="false" hidden>' + icon('flashlight', 20) + '</button></div>' +
        '<div class="scan-stage" id="scan-stage"><video id="scan-video" playsinline muted autoplay></video>' +
          '<svg id="scan-overlay" aria-hidden="true"><polygon id="scan-quad"></polygon><path id="scan-guide"></path></svg>' +
          '<div class="scan-flash" id="scan-flash"></div><div class="scan-done" id="scan-done">' + icon('check', 34) + '<span></span></div>' +
          '<div class="scan-hint" id="scan-hint" role="status" aria-live="polite"></div>' +
          '<div class="scan-off" id="scan-off" hidden></div></div>' +
        '<div class="scan-controls"><button type="button" class="scan-side" data-do="upload">' + icon('images', 22) + '<span>Upload</span></button>' +
          '<button type="button" class="scan-shutter" id="scan-shutter" data-do="capture" aria-label="Capture this page"><i></i></button>' +
          '<button type="button" class="scan-side" id="scan-auto" data-do="auto" aria-pressed="true">' + icon('zap', 22) + '<span>Auto on</span></button></div>' +
        '<div class="scan-bottom"><div class="scan-strip" id="scan-strip" role="list" aria-label="Captured pages"></div>' +
          '<button type="button" class="scan-go" id="scan-go" data-do="continue" disabled>Continue' + icon('arrow-right', 18) + '</button></div>' +
      '</div>' +
      '<div class="scan-view scan-light" id="scan-preview" hidden></div>' +
      '<div class="scan-view scan-light" id="scan-review" hidden></div>' +
      '<div class="scan-ask" id="scan-ask" hidden></div>' +
      '<input type="file" id="scan-file" accept="application/pdf,image/*,.pdf" multiple hidden>';
    document.body.appendChild(el);
    el.addEventListener('click', onClick);
    $('scan-file').addEventListener('change', function () { var f = Array.from(this.files); this.value = ''; addFiles(f); });
    $('scan-video').addEventListener('loadedmetadata', layout);
    window.addEventListener('resize', function () { if (S) { turned(); layout(); } });

    document.addEventListener('visibilitychange', function () {
      if (!S || S.view !== 'camera') return;
      if (document.hidden) stopCamera(); else startCamera();
    });
    window.addEventListener('popstate', function () {
      if (!S) return;
      if (S.leaving) { finishClose(); return; }
      history.pushState({ scan: 1 }, '');     // the phone's Back button steps back inside the scanner
      back();
    });
  }

  function open() {
    var patientId = $('assessment-patient-id').value;
    if (!patientId) { showToast('Please select a patient first!', 'warning'); $('assessment-patient-search').focus(); return; }
    if (S) return;
    if (!window.Worker || !window.WebAssembly || !window.createImageBitmap) {
      showToast('This phone\'s browser is too old to scan. Please fill the form or use voice notes.', 'warning'); return;
    }
    if (typeof closePTPanel === 'function' && $('pt-panel').classList.contains('open')) closePTPanel();
    shell();
    S = { patientId: patientId, name: $('assessment-patient-search').value, session: parseInt($('assessment-session-select').value || 1, 10) || 1,
      pages: [], view: '', auto: true, eye: null, reader: null, reading: false, armed: true, still: 0, nextId: 1, busy: 0 };
    $('scan-who').textContent = S.name + ' · Session ' + S.session;
    $('scan-ui').classList.add('open'); document.body.classList.add('scanning');
    document.querySelectorAll('#toast-container .ds-toast.info').forEach(function (t) { t.remove(); });
    document.body.style.overflow = 'hidden';
    history.pushState({ scan: 1 }, '');
    turned(); strip(); setAuto(true); show('camera');
    S.eye = new Helper('camera');
    var me = S;
    S.eye.load().then(function () { me.eyeReady = true; }, function (e) {
      if (S !== me || e.message === 'closed') return;
      me.eyeFailed = true; hint('manual');       // the manual button still works, without finding the edges
    });
  }

  function turned() {   // phone held sideways: controls move to the right (see scan.css)
    var ui = $('scan-ui');
    ui.classList.toggle('sideways', ui.clientWidth > ui.clientHeight && ui.clientHeight <= 560);
  }

  function requestClose() {
    if (!S) return;
    var n = S.pages.length;
    if (!n) return leave();
    ask('Discard ' + (n === 1 ? 'this page' : 'these ' + n + ' pages') + '?', 'They have not been added to the assessment.',
      [['Keep scanning', null], ['Discard', leave, 'danger']]);
  }
  function leave() { if (!S) return; S.leaving = true; history.back(); setTimeout(function () { if (S && S.leaving) finishClose(); }, 400); }
  function finishClose() {
    if (!S) return;
    stopCamera();
    if (S.eye) S.eye.stop();
    if (S.reader) S.reader.stop();
    S.pages.forEach(function (p) { URL.revokeObjectURL(p.url); });
    S = null;
    $('scan-ui').classList.remove('open'); document.body.classList.remove('scanning');
    $('scan-ask').hidden = true;
    ['scan-preview', 'scan-review', 'scan-strip'].forEach(function (id) { $(id).innerHTML = ''; });
    document.body.style.overflow = '';
  }
  function back() {
    if (!$('scan-ask').hidden) { $('scan-ask').hidden = true; return; }
    if (S.view === 'preview') return show(S.from || 'camera');
    if (S.view === 'review') return show('camera');
    requestClose();
  }

  function ask(title, text, buttons) {
    var box = $('scan-ask');
    box.innerHTML = '<div class="scan-ask-card" role="alertdialog" aria-label="' + esc(title) + '"><b>' + esc(title) + '</b><p>' + esc(text) + '</p><div>' +
      buttons.map(function (b, i) { return '<button type="button" class="btn ' + (b[2] === 'danger' ? 'scan-danger' : i ? 'btn-primary' : '') + '" data-n="' + i + '">' + esc(b[0]) + '</button>'; }).join('') + '</div></div>';
    box.hidden = false;
    box.querySelectorAll('button').forEach(function (el) {
      el.onclick = function (e) { e.stopPropagation(); box.hidden = true; var fn = buttons[+el.dataset.n][1]; if (fn) fn(); };
    });
    box.querySelector('button').focus();
  }

  function show(view) {
    S.view = view;
    ['camera', 'preview', 'review'].forEach(function (v) { $('scan-' + v).hidden = v !== view; });
    if (view === 'camera') { layout(); startCamera(); if (S.replace == null) strip(); } else stopCamera();
  }

  /* ---------- camera ---------- */

  function cameraProblem(title, text, retry) {
    var off = $('scan-off');
    off.innerHTML = '<span class="scan-off-ic">' + icon('camera', 30) + '</span><b>' + esc(title) + '</b><p>' + esc(text) + '</p>' +
      '<button type="button" class="btn btn-primary" data-do="upload">Upload a photo or PDF</button>' +
      (retry ? '<button type="button" class="btn scan-ghost" data-do="retry-camera">Try the camera again</button>' : '');
    off.hidden = false;
    $('scan-hint').textContent = '';
    $('scan-shutter').disabled = true;
  }

  async function startCamera() {
    if (!S || S.stream || S.starting) return;
    var me = S, bridge = window.AndroidBridge;
    $('scan-off').hidden = true;
    if (bridge && typeof bridge.hasCamera !== 'function')
      return cameraProblem('Update the app to use the camera', 'This version of the Dr. Sakhi app cannot open the camera. Until you update, take a photo with your camera app and upload it here.');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return cameraProblem('The camera is not available here', 'Upload a photo or a PDF of the sheet instead.');
    hint('starting');
    S.starting = true;
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } } });
    } catch (e) {
      if (S !== me) return;
      S.starting = false;
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError')
        cameraProblem('Camera permission is off', bridge ? 'Allow the camera for Dr. Sakhi in your phone\'s Settings, under Apps, then try again.' : 'Allow the camera for this site in your browser, then try again.', true);
      else if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') cameraProblem('No camera was found', 'Upload a photo or a PDF of the sheet instead.', true);
      else cameraProblem('The camera did not start', 'Another app may be using it. Close that app and try again.', true);
      return;
    }
    if (S !== me || S.view !== 'camera' || document.hidden) { stream.getTracks().forEach(function (t) { t.stop(); }); me.starting = false; return; }
    S.starting = false; S.stream = stream;
    var video = $('scan-video'), track = stream.getVideoTracks()[0];
    video.srcObject = stream;
    video.play().catch(function () {});
    track.onended = function () { if (S === me && S.stream === stream) { stopCamera(); cameraProblem('The camera stopped', 'Another app may have taken it.', true); } };
    var can = track.getCapabilities ? track.getCapabilities() : {};
    if (can.focusMode && can.focusMode.indexOf('continuous') >= 0) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
    $('scan-torch').hidden = !can.torch;
    $('scan-shutter').disabled = false;
    S.still = 0; S.last = null;
    hint(S.auto && !S.eyeFailed ? 'searching' : 'manual');
    look(stream);
  }

  function stopCamera() {
    if (!S || !S.stream) return;
    S.stream.getTracks().forEach(function (t) { t.onended = null; t.stop(); });
    S.stream = null; S.quad = null;
    $('scan-video').srcObject = null;
    $('scan-torch').setAttribute('aria-pressed', 'false');
    drawQuad(null);
  }

  // Looks at a small copy of the picture, about eight times a second, one at a time.
  async function look(stream) {
    var video = $('scan-video');
    while (S && S.stream === stream) {
      var began = performance.now();
      if (S.eyeReady && video.videoWidth && !S.capturing) {
        var k = 560 / Math.max(video.videoWidth, video.videoHeight);
        var img = pixels(video, Math.round(video.videoWidth * k), Math.round(video.videoHeight * k));
        var seen = null;
        try { seen = await S.eye.call({ type: 'frame', image: img }, [img.data.buffer]); } catch (_) { if (!S || S.stream !== stream) return; }
        if (!S || S.stream !== stream) return;
        if (seen) judge(seen);
      }
      await new Promise(function (r) { setTimeout(r, Math.max(30, 120 - (performance.now() - began))); });
    }
  }

  function moved(a, b) { return Math.max.apply(null, a.map(function (p, i) { return Math.hypot(p.x - b[i].x, p.y - b[i].y); })); }

  function judge(seen) {
    var now = performance.now(), still = S.last && seen.quad && moved(S.last, seen.quad) < STILL;
    S.last = seen.quad; S.quad = seen.quad;
    drawQuad(seen.quad, seen.hint === 'ready');
    // After a capture, wait until that sheet is gone, clearly moved, or replaced by another one (the next page of a pad
    // lies in exactly the same place) before taking another.
    if (!S.armed) {
      var other = !seen.quad || (S.takenPrint && seen.print && alike(S.takenPrint, seen.print) < OTHER_PAGE);
      S.away = other ? (S.away || 0) + 1 : 0;
      if (S.away >= 3 || (seen.quad && S.taken && moved(S.taken, seen.quad) > 0.12)) { S.armed = true; S.away = 0; }
    }
    if (now < (S.quiet || 0)) return;                   // leave the "captured" message up for a moment
    if (!S.armed) {
      hint(S.auto ? 'next' : 'manual'); S.still = 0; return;
    }
    if (!S.auto) { hint(seen.hint === 'ready' || seen.hint === 'searching' ? 'manual' : seen.hint); progress(0); return; }
    if (S.pages.length >= MAX_PAGES && S.replace == null) { hint('full'); progress(0); return; }
    if (seen.hint !== 'ready' || !still) { S.still = 0; progress(0); hint(seen.hint); return; }
    if (!S.still) S.still = now;
    progress(Math.min(1, (now - S.still) / HOLD_MS));
    hint('ready');
    if (now - S.still >= HOLD_MS) capture(true);
  }

  async function capture(auto) {
    var video = $('scan-video');
    if (!S || !S.stream || S.capturing || !video.videoWidth) return;
    if (S.pages.length >= MAX_PAGES && S.replace == null) { hint('full'); return; }
    var me = S; S.capturing = true; S.still = 0; progress(0);
    try {
      var quad = S.quad, img = pixels(video, video.videoWidth, video.videoHeight), page;
      if (S.eyeFailed || (!S.eyeReady && !auto)) page = { image: img, print: null, sharp: 1, light: 128 };
      else page = await S.eye.call({ type: 'flatten', image: img, quad: quad }, [img.data.buffer]);
      if (S !== me) return;
      if (auto) {
        if (!page.found || page.sharp < MIN_SHARP) { hint('blur'); return; }
        var twin = page.print ? S.pages.findIndex(function (p, i) { return p.print && i !== S.replace && alike(p.print, page.print) > SAME_PAGE; }) : -1;
        if (twin >= 0) { S.armed = false; S.away = 0; S.taken = quad; S.takenPrint = page.print; S.quiet = performance.now() + 1500; hint('same'); return; }
      }
      S.armed = false; S.away = 0; S.taken = quad; S.takenPrint = page.print;
      await addPage(page, page.sharp < BLURRED ? 'blur' : page.light < 70 ? 'dark' : '');
    } catch (e) {
      if (S === me && e.message !== 'closed') say('Could not capture. Please try again.');
    } finally { me.capturing = false; }
  }

  async function addPage(page, warn, quietly) {
    var me = S, c = pictureOf(page.image), blob = await toBlob(c, 'image/jpeg', 0.88);
    c.width = c.height = 0;
    if (S !== me) return;
    var p = { id: S.nextId++, blob: blob, url: URL.createObjectURL(blob), print: page.print, warn: warn, state: 'waiting', progress: 0, result: null };
    var at = S.replace;
    if (at != null && S.pages[at]) { URL.revokeObjectURL(S.pages[at].url); S.pages[at] = p; }
    else { at = S.pages.length; S.pages.push(p); }
    var retake = S.replace != null; S.replace = null; S.checked = null;
    strip(p.id);
    if (!quietly) {
      flash('Page ' + (at + 1));
      S.quiet = performance.now() + 1600;
      hint(warn === 'blur' ? 'blur' : 'next');
      $('scan-hint').textContent = 'Page ' + (at + 1) + (retake ? ' replaced.' : ' captured.') + (warn ? ' It looks ' + (warn === 'blur' ? 'blurred' : 'dark') + '. Tap it to retake.' : ' Turn to the next page, or Continue.');
      if (navigator.vibrate) { try { navigator.vibrate(40); } catch (_) {} }
    }
    readNext();
  }

  /* ---------- drawing on the camera screen ---------- */

  // Where the video really is inside the stage (it is shown whole, never cropped).
  function layout() {
    var stage = $('scan-stage'), v = $('scan-video'), svg = $('scan-overlay');
    var W = stage.clientWidth, H = stage.clientHeight; if (!W || !H) return;
    var vw = v.videoWidth || 3, vh = v.videoHeight || 4, k = Math.min(W / vw, H / vh);
    S.box = { w: vw * k, h: vh * k, x: (W - vw * k) / 2, y: (H - vh * k) / 2 };
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    // Four corners in A4 shape: where to hold the sheet before it is found
    var h = Math.min(S.box.h * 0.82, S.box.w * 0.86 * 1.414), w = h / 1.414, x = (W - w) / 2, y = (H - h) / 2, a = 30;
    $('scan-guide').setAttribute('d', ['M', x, y + a, 'V', y, 'H', x + a, 'M', x + w - a, y, 'H', x + w, 'V', y + a, 'M', x + w, y + h - a, 'V', y + h, 'H', x + w - a, 'M', x + a, y + h, 'H', x, 'V', y + h - a].join(' '));
  }
  function drawQuad(q, good) {
    var el = $('scan-quad'), b = S && S.box;
    el.classList.toggle('on', Boolean(q)); el.classList.toggle('good', Boolean(good));
    $('scan-guide').classList.toggle('off', Boolean(q));
    if (q && b) el.setAttribute('points', q.map(function (p) { return (b.x + p.x * b.w).toFixed(1) + ',' + (b.y + p.y * b.h).toFixed(1); }).join(' '));
  }
  function progress(v) { $('scan-shutter').style.setProperty('--p', v); }
  function hint(key) {
    var el = $('scan-hint'), text = HINTS[key] || '';
    if (S && S.replace != null && (key === 'searching' || key === 'manual')) text = 'Retaking page ' + (S.replace + 1) + '. ' + text;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('good', key === 'ready' || key === 'next');
  }
  function say(text) { $('scan-hint').textContent = text; if (S) S.quiet = performance.now() + 2500; }
  function flash(text) {
    var f = $('scan-flash'), d = $('scan-done');
    d.querySelector('span').textContent = text;
    [f, d].forEach(function (el) { el.classList.remove('go'); void el.offsetWidth; el.classList.add('go'); });
  }
  function setAuto(on) {
    S.auto = on; S.still = 0; progress(0);
    var b = $('scan-auto'); b.setAttribute('aria-pressed', String(on)); b.querySelector('span').textContent = on ? 'Auto on' : 'Auto off';
  }

  function strip(newId) {
    var box = $('scan-strip'), n = S.pages.length;
    box.innerHTML = n ? S.pages.map(function (p, i) {
      var state = p.state === 'done' ? '' : p.state === 'failed' ? ' failed' : ' busy';
      return '<button type="button" role="listitem" class="scan-thumb' + (p.id === newId ? ' new' : '') + (p.warn ? ' warn' : '') + state + '" data-do="preview" data-i="' + i + '" aria-label="Page ' + (i + 1) + (p.warn ? ', may need a retake' : '') + '. Open">' +
        '<img src="' + p.url + '" alt=""><b>' + (i + 1) + '</b>' + (p.warn ? '<em>' + icon('triangle-alert', 14) + '</em>' : '') + '</button>';
    }).join('') : '<span class="scan-empty">Pages appear here</span>';
    if (newId) box.scrollLeft = box.scrollWidth;
    var go = $('scan-go');
    go.disabled = !n || S.busy > 0;
    go.firstChild.textContent = n ? 'Continue (' + n + ')' : 'Continue';
  }

  /* ---------- uploads from the phone ---------- */

  var pdfjs = null;
  function loadPdf() {
    if (!pdfjs) {
      pdfjs = Promise.all([PDF.lib, PDF.worker].map(async function (f) {
        var r = await fetch(PDF.base + f[0], { integrity: f[1], mode: 'cors', credentials: 'omit' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'text/javascript' }));
      })).then(async function (u) { var m = await import(u[0]); m.GlobalWorkerOptions.workerSrc = u[1]; return m; });
      pdfjs.catch(function () { pdfjs = null; });
    }
    return pdfjs;
  }

  async function addFiles(files) {
    if (!S || !files.length) return;
    var me = S, before = S.pages.length, problems = [], single = S.replace != null;
    S.busy++; strip();
    var gone = function () { return S !== me; };
    for (var i = 0; i < files.length && !gone(); i++) {
      var f = files[i], isPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name);
      if (S.pages.length >= MAX_PAGES && !single) { problems.push('One scan can have up to ' + MAX_PAGES + ' pages. The rest were left out.'); break; }
      if (f.size > MAX_FILE_MB * 1048576) { problems.push(f.name + ' is larger than ' + MAX_FILE_MB + ' MB.'); continue; }
      if (!isPdf && f.type && !/^image\//.test(f.type)) { problems.push(f.name + ' is not a photo or PDF.'); continue; }
      say('Adding ' + f.name + '…'); S.quiet = Infinity;
      try { if (isPdf) await addPdf(f, me, problems); else await addPhoto(f, me); }
      catch (e) {
        if (gone()) return;
        problems.push(e.name === 'PasswordException' ? f.name + ' is locked with a password. Remove it and try again.'
          : isPdf ? f.name + ' could not be opened. Check your connection, or upload photos of the pages.' : f.name + ' could not be opened. Please use a JPG or PNG photo.');
      }
      if (single) break;
    }
    if (gone()) return;
    S.busy--; S.quiet = performance.now() + 2500; strip();
    var added = S.pages.length - before;
    if (problems.length) ask('Some files were not added', problems.join(' '), [['OK', null]]);
    if (added || single) $('scan-hint').textContent = single ? 'Page replaced.' : added + (added === 1 ? ' page added.' : ' pages added.');
    else $('scan-hint').textContent = '';
  }

  async function addPhoto(file, me) {
    var bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); });
    var k = Math.min(1, 3000 / Math.max(bmp.width, bmp.height)), img = pixels(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k));
    bmp.close();
    var page = { image: img, print: null, sharp: 1, light: 128 };
    if (!me.eyeFailed) {
      // A photo of a sheet on a table is cut out like a camera page. A clean scan is kept whole.
      var s = 560 / Math.max(img.width, img.height), c = pictureOf(img), small = pixels(c, Math.round(img.width * s), Math.round(img.height * s));
      c.width = c.height = 0;
      try {
        var seen = await me.eye.call({ type: 'frame', image: small }, [small.data.buffer]);
        page = await me.eye.call({ type: 'flatten', image: img, quad: seen.quad && seen.cover > 0.4 ? seen.quad : null });
      } catch (e) { if (S !== me) return; }
    }
    if (S === me) await addPage(page, page.sharp < BLURRED * 0.7 ? 'blur' : '', true);
  }

  async function addPdf(file, me, problems) {
    var lib = await loadPdf(), doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
    try {
      for (var n = 1; n <= doc.numPages && S === me; n++) {
        if (S.pages.length >= MAX_PAGES && S.replace == null) { problems.push(file.name + ' has ' + doc.numPages + ' pages. Only the first ones were added.'); break; }
        var pg = await doc.getPage(n), one = pg.getViewport({ scale: 1 }), view = pg.getViewport({ scale: 2000 / Math.max(one.width, one.height) });
        var c = canvasOf(Math.round(view.width), Math.round(view.height)), x = c.getContext('2d', { willReadFrequently: true });
        await pg.render({ canvasContext: x, viewport: view, background: '#fff' }).promise;
        var img = x.getImageData(0, 0, c.width, c.height); c.width = c.height = 0; pg.cleanup();
        var single = me.replace != null;
        if (S === me) await addPage({ image: img, print: null, sharp: 1, light: 200 }, '', true);
        if (single) break;
      }
    } finally { doc.destroy(); }
  }

  /* ---------- one page: look, retake, turn, move, delete ---------- */

  function preview(i, from) {
    S.at = i; if (from) S.from = from;
    var p = S.pages[i], n = S.pages.length;
    if (!p) return show(S.from || 'camera');
    var b = function (act, ic, label, off, cls) { return '<button type="button" class="scan-act ' + (cls || '') + '" data-do="' + act + '"' + (off ? ' disabled' : '') + '>' + icon(ic, 20) + '<span>' + label + '</span></button>'; };
    $('scan-preview').innerHTML =
      '<div class="scan-top"><button type="button" class="scan-ib" data-do="back" aria-label="Back">' + icon('arrow-left', 22) + '</button>' +
        '<div class="scan-who"><b>Page ' + (i + 1) + ' of ' + n + '</b><small>' + (p.warn ? 'This page looks ' + (p.warn === 'blur' ? 'blurred' : 'dark') + '. A retake will read better.' : esc(S.name)) + '</small></div>' +
        '<button type="button" class="scan-ib" data-do="prev" aria-label="Previous page"' + (i ? '' : ' disabled') + '>' + icon('chevron-left', 22) + '</button>' +
        '<button type="button" class="scan-ib" data-do="next" aria-label="Next page"' + (i < n - 1 ? '' : ' disabled') + '>' + icon('chevron-right', 22) + '</button></div>' +
      '<div class="scan-big"><img src="' + p.url + '" alt="Page ' + (i + 1) + '"></div>' +
      '<div class="scan-acts">' + b('retake', 'camera', 'Retake') + b('turn', 'refresh-cw', 'Rotate') +
        b('earlier', 'arrow-left', 'Move earlier', !i) + b('later', 'arrow-right', 'Move later', i === n - 1) + b('delete', 'trash-2', 'Delete', false, 'danger') + '</div>';
    if (S.view !== 'preview') show('preview');
  }

  function swap(i, j) { var t = S.pages[i]; S.pages[i] = S.pages[j]; S.pages[j] = t; S.checked = null; preview(j); }

  async function rotate(p, degrees) {
    var bmp = await createImageBitmap(p.blob), side = degrees % 180 !== 0;
    var c = canvasOf(side ? bmp.height : bmp.width, side ? bmp.width : bmp.height), x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2); x.rotate(degrees * Math.PI / 180); x.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
    bmp.close();
    var blob = await toBlob(c, 'image/jpeg', 0.9); c.width = c.height = 0;
    URL.revokeObjectURL(p.url); p.blob = blob; p.url = URL.createObjectURL(blob); p.print = null;
  }

  /* ---------- reading, in the background while more pages are captured ---------- */

  async function readNext() {
    if (!S || S.reading) return;
    var me = S, p = S.pages.find(function (x) { return x.state === 'waiting'; });
    if (!p) return;
    S.reading = true; p.state = 'reading'; p.progress = 0;
    var version = p.version || 0;
    try {
      if (!S.reader) S.reader = new Helper('read');
      var bmp = await createImageBitmap(p.blob), img = pixels(bmp, bmp.width, bmp.height); bmp.close();
      var r = await me.reader.call({ type: 'read', image: img }, [img.data.buffer], function (v) { p.progress = v; reviewProgress(); });
      if (S !== me) return;
      if (version === (p.version || 0)) {
        if (r.turn) { await rotate(p, r.turn); if (S !== me) return; }     // keep the picture upright too
        p.result = r; p.state = 'done';
      }
    } catch (e) {
      if (S !== me) return;
      if (version === (p.version || 0)) { p.state = 'failed'; p.error = e.message; }
    } finally { if (S === me) S.reading = false; }
    if (S !== me) return;
    if (S.view === 'camera') strip(); else if (S.view === 'review') review();
    readNext();
  }
  function readAgain(p) { p.version = (p.version || 0) + 1; p.state = 'waiting'; p.result = null; S.checked = null; readNext(); }

  /* ---------- checking what was read ---------- */

  function waiting() { return S.pages.filter(function (p) { return p.state === 'waiting' || p.state === 'reading'; }); }
  function reviewProgress() {
    if (!S || S.view !== 'review' || !$('scan-bar')) return;
    var done = S.pages.reduce(function (s, p) { return s + (p.state === 'done' || p.state === 'failed' ? 1 : p.progress || 0); }, 0);
    $('scan-bar').style.width = Math.round(100 * Math.max(0.04, done / S.pages.length)) + '%';
    var at = S.pages.findIndex(function (p) { return p.state === 'reading' || p.state === 'waiting'; });
    $('scan-bar-t').textContent = at < 0 ? 'Almost done…' : 'Reading page ' + (at + 1) + ' of ' + S.pages.length;
  }

  function head(title, sub) {
    return '<div class="scan-top"><button type="button" class="scan-ib" data-do="back" aria-label="Back to the camera">' + icon('arrow-left', 22) + '</button><div class="scan-who"><b>' + title + '</b><small>' + esc(sub) + '</small></div></div>';
  }
  function thumbs() {
    return '<div class="scan-rthumbs">' + S.pages.map(function (p, i) { return '<button type="button" class="scan-thumb' + (p.state === 'failed' ? ' failed' : '') + '" data-do="preview" data-i="' + i + '" aria-label="Open page ' + (i + 1) + '"><img src="' + p.url + '" alt=""><b>' + (i + 1) + '</b></button>'; }).join('') +
      (S.pages.length < MAX_PAGES ? '<button type="button" class="scan-thumb add" data-do="add" aria-label="Add another page">' + icon('plus', 22) + '</button>' : '') + '</div>';
  }

  function review() {
    var el = $('scan-review'), sub = S.name + ' · Session ' + S.session;
    if (S.view !== 'review') show('review');
    if (waiting().length) {
      el.innerHTML = head('Reading your pages', sub) + '<div class="scan-body">' + thumbs() +
        '<div class="scan-reading"><span class="scan-off-ic">' + icon('scan-text', 30) + '</span><b id="scan-bar-t"></b><div class="scan-track"><i id="scan-bar"></i></div>' +
        '<p>This happens on your device. The first time, the reader is downloaded once (about 20 MB).</p></div></div>';
      reviewProgress(); return;
    }
    var failed = S.pages.filter(function (p) { return p.state === 'failed'; }), ok = S.pages.length - failed.length;
    if (!ok) {
      el.innerHTML = head('Could not read the pages', sub) + '<div class="scan-body">' + thumbs() +
        '<div class="scan-reading"><span class="scan-off-ic warn">' + icon('triangle-alert', 30) + '</span><b>The pages are safe, but they could not be read</b><p>' + esc(failed[0].error || '') +
        ' Check your connection and try again, or keep the pages and fill the form yourself.</p><button type="button" class="btn btn-primary" data-do="reread">Try again</button>' +
        '<button type="button" class="btn" data-do="keep-only">Keep the pages, fill the form myself</button></div></div>';
      return;
    }
    if (!S.checked) S.checked = window.ScanParse.parse(S.pages.map(function (p) { return p.result || { lines: [] }; }));
    drawReview(el, sub, failed);
  }

  var CHOICES = { onset: ['Sudden', 'Gradual', 'Post-trauma'], pain_types: ['Sharp', 'Dull', 'Burning', 'Throbbing', 'Radiating'],
    associated_symptoms: ['Tingling', 'Numbness', 'Weakness', 'Swelling'], posture_observation: ['Normal', 'Forward head', 'Rounded shoulders', 'Kyphosis', 'Pelvic tilt'],
    functional_limitations: ['Walking', 'Sitting', 'Standing', 'Bending', 'Lifting', 'Sleeping'] };

  // What the form already holds for this field, so a scan never replaces it without asking.
  function already(form, key) {
    if (key === 'pain_intensity') return formPainIsSet() ? form.pain_intensity + '/10' : '';
    if (key === 'rom') return form.rom.filter(function (r) { return r.active || r.passive || (r.pain && r.pain !== 'No'); }).map(function (r) { return r.joint; }).join(', ');
    var v = form[key];
    return (Array.isArray(v) ? v.join(', ') : v || '').replace(/Other: /g, '').trim();
  }
  function formPainIsSet() {
    var a = loadedAssessment;
    return Boolean(a && !(a.needs_check || []).includes('pain_intensity') && String(a.pain_intensity ?? a.pain_score ?? '') !== '') || $('as-pain-slider').dataset.touched === '1';
  }

  function drawReview(el, sub, failed) {
    var r = S.checked, form = collectAssessmentForm(), checks = 0;
    var pill = function (check) { if (check) checks++; return check ? '<span class="scan-pill check">' + icon('triangle-alert', 13) + 'Check</span>' : '<span class="scan-pill ok">' + icon('check', 13) + 'Clear</span>'; };
    var card = function (f, body) {
      var had = already(form, f.key), now = f.key === 'pain_intensity' ? (f.value == null ? '' : f.value + '/10') : Array.isArray(f.value) ? f.value.join(', ') : String(f.value || '');
      var keep = had && had.toLowerCase() !== now.toLowerCase();
      return '<section class="scan-card' + (f.check ? ' check' : '') + '" data-key="' + f.key + '"><header><b>' + esc(f.label) + '</b>' + pill(f.check) + '<small>Page ' + (f.page + 1) + '</small></header>' +
        '<canvas class="scan-crop" data-page="' + f.page + '" data-at="' + esc(JSON.stringify(f.at || [])) + '" role="img" aria-label="On the paper: ' + esc(f.source || '') + '"></canvas>' +
        (f.why ? '<p class="scan-why">' + esc(f.why) + '</p>' : '') + body +
        (keep ? '<label class="scan-had"><input type="checkbox" class="scan-use"> <span>The form already has <b>' + esc(had.slice(0, 160)) + '</b>. Tick to replace it.</span></label>' : '') + '</section>';
    };
    var fields = r.fields.map(function (f) {
      var body;
      if (f.key === 'pain_intensity') {
        body = '<select class="reg-input scan-v" aria-label="Pain intensity"><option value="">Not set</option>' + Array.from({ length: 11 }, function (_, n) { return '<option value="' + n + '"' + (f.value === n ? ' selected' : '') + '>' + n + '/10</option>'; }).join('') + '</select>';
      } else if (CHOICES[f.key]) {
        var vals = [].concat(f.value || []).filter(Boolean), other = vals.filter(function (v) { return CHOICES[f.key].indexOf(v) < 0; });
        body = '<div class="scan-chips" data-one="' + (f.key === 'onset' ? 1 : '') + '">' + CHOICES[f.key].map(function (c) { return '<button type="button" class="scan-chip" data-do="chip" aria-pressed="' + (vals.indexOf(c) >= 0) + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
          '<input type="text" class="reg-input scan-other-v" aria-label="' + esc(f.label) + ', other" placeholder="Other" value="' + esc(other.join(', ')) + '">';
      } else body = '<textarea class="reg-input scan-v" rows="' + (String(f.value).length > 60 ? 3 : 2) + '" aria-label="' + esc(f.label) + '">' + esc(f.value) + '</textarea>';
      return card(f, body);
    }).join('');
    if (r.rom.length) {
      var opts = ['No', 'Mild', 'Mod', 'Severe', 'Not noted'];
      fields += card({ key: 'rom', label: 'Range of motion', page: r.rom[0].page, check: r.rom.some(function (x) { return x.check; }), source: r.rom.map(function (x) { return x.source; }).join('; '),
        at: r.rom.filter(function (x) { return x.page === r.rom[0].page; }).reduce(function (a, x) { return a.concat(x.at); }, []), value: '', why: r.rom.some(function (x) { return x.check; }) ? 'Compare the marked rows with the page.' : '' },
        '<table class="scan-rom"><thead><tr><th>Joint</th><th>Active</th><th>Passive</th><th>Pain</th><th></th></tr></thead><tbody>' + r.rom.map(function (x) {
          return '<tr class="' + (x.check ? 'check' : '') + '"><td><input value="' + esc(x.joint) + '" aria-label="Joint"></td><td><input value="' + esc(x.active) + '" inputmode="numeric" aria-label="Active"></td><td><input value="' + esc(x.passive) + '" inputmode="numeric" aria-label="Passive"></td><td><select aria-label="Pain">' +
            opts.map(function (o) { return '<option' + (o === x.pain ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select></td><td><button type="button" class="scan-x" data-do="rom-x" aria-label="Remove row">' + icon('x', 15) + '</button></td></tr>';
        }).join('') + '</tbody></table>');
    }
    var alerts = '', same = window.ScanParse.sameName(r.patientName, S.name);
    if (same === false) alerts += '<div class="scan-alert err">' + icon('triangle-alert', 20) + '<div><b>Is this the right patient?</b> The paper says “' + esc(r.patientName) + '”, but you chose ' + esc(S.name) + '.</div></div>';
    if (failed.length) alerts += '<div class="scan-alert">' + icon('triangle-alert', 20) + '<div>' + failed.length + (failed.length === 1 ? ' page' : ' pages') + ' could not be read. <button type="button" class="scan-link" data-do="reread">Try again</button></div></div>';
    if (!r.fields.length && !r.rom.length) alerts += '<div class="scan-alert">' + icon('info', 20) + '<div>No assessment headings were found on ' + (S.pages.length === 1 ? 'this page' : 'these pages') + '. The text is below; copy what you need into the form.</div></div>';
    var missing = r.missing.map(function (m) { return m.label; }).concat(r.rom.length ? [] : ['Range of motion']);
    var notes = r.notes.map(function (n) { return n.text; }).join('\n');
    el.innerHTML = head('Check what was read', sub) + '<div class="scan-body">' + thumbs() + alerts +
      '<p class="scan-sum" id="scan-sum"></p>' + fields +
      (missing.length ? '<div class="scan-missing">' + icon('info', 18) + '<div><b>Not found on the paper:</b> ' + esc(missing.join(', ')) + '. These stay empty for you to fill in.</div></div>' : '') +
      (notes ? '<section class="scan-card" data-key="notes"><header><b>Other notes on the paper</b>' + pill(r.notes.some(function (n) { return n.check; })) + '</header><p class="scan-why plain">Saved with the assessment and used by the AI plan. Remove names or phone numbers.</p>' +
        '<textarea class="reg-input" id="scan-notes" rows="' + Math.min(8, r.notes.length + 2) + '" aria-label="Other notes">' + esc(notes) + '</textarea></section>' : '') +
      S.pages.map(function (p, i) {
        var lines = (p.result || { lines: [] }).lines;
        return '<details class="scan-text"><summary>All text on page ' + (i + 1) + '</summary><div>' + (lines.length ? lines.map(function (l) { return '<p' + (l.low < window.ScanParse.SURE ? ' class="unsure"' : '') + '>' + esc(l.text.replace(/\t/g, '   ')) + '</p>'; }).join('') : '<p>No text was found.</p>') + '</div></details>';
      }).join('') +
      '</div><div class="scan-foot"><button type="button" class="btn btn-primary" data-do="apply">Fill the form</button></div>';
    $('scan-sum').innerHTML = checks ? '<b>' + checks + (checks === 1 ? ' item needs' : ' items need') + ' a careful look.</b> Each one shows the line from your paper.' : 'Compare each value with the line from your paper, then fill the form.';
    el.querySelectorAll('.scan-crop').forEach(crop);
  }

  // Shows the strip of the page a value came from, right above it.
  function crop(c) {
    var p = S.pages[+c.dataset.page], at = JSON.parse(c.dataset.at).filter(function (l) { return l.y != null; });
    if (!p || !p.result || !at.length) { c.remove(); return; }
    var img = new Image();
    img.onload = function () {
      var k = img.naturalHeight / p.result.height;
      var y0 = Math.min.apply(null, at.map(function (l) { return l.y - l.h * 0.9; })) * k, y1 = Math.max.apply(null, at.map(function (l) { return l.y + l.h * 0.9; })) * k;
      y0 = Math.max(0, y0); y1 = Math.min(img.naturalHeight, y1);
      c.width = Math.min(1400, img.naturalWidth); c.height = Math.max(1, Math.round((y1 - y0) * c.width / img.naturalWidth));
      c.getContext('2d').drawImage(img, 0, y0, img.naturalWidth, y1 - y0, 0, 0, c.width, c.height);
    };
    img.src = p.url;
  }

  /* ---------- into the form ---------- */

  function chosen(card) {
    var key = card.dataset.key, use = card.querySelector('.scan-use');
    if (use && !use.checked) return undefined;
    if (key === 'rom') return Array.from(card.querySelectorAll('tbody tr')).map(function (tr) {
      var i = tr.querySelectorAll('input');
      return { joint: i[0].value.trim(), active: i[1].value.trim(), passive: i[2].value.trim(), pain: tr.querySelector('select').value };
    }).filter(function (r) { return r.joint && (r.active || r.passive || !/^(No|Not noted)$/.test(r.pain)); });
    if (CHOICES[key]) {
      var on = Array.from(card.querySelectorAll('.scan-chip[aria-pressed="true"]')).map(function (b) { return b.textContent; });
      var other = card.querySelector('.scan-other-v').value.trim();
      if (key === 'onset') return on[0] || (other ? 'Other: ' + other : '');
      return on.concat(other ? ['Other: ' + other] : []);
    }
    return card.querySelector('.scan-v').value.trim();
  }

  function apply(blank) {
    // The patient or session can't change while the scanner covers the page; make sure all the same.
    if ($('assessment-patient-id').value !== S.patientId || (parseInt($('assessment-session-select').value || 1, 10) || 1) !== S.session) {
      showToast('The patient or session changed. Please scan again.', 'error'); return;
    }
    var form = collectAssessmentForm(), painSet = formPainIsSet(), voiceBox = $('pt-notes').value, filled = 0;
    if (!blank) $('scan-review').querySelectorAll('.scan-card[data-key]').forEach(function (card) {
      var key = card.dataset.key; if (key === 'notes') return;
      var v = chosen(card); if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) return;
      filled++;
      if (key === 'rom') {
        var names = v.map(function (r) { return r.joint.toLowerCase(); });
        form.rom = form.rom.filter(function (r) { return names.indexOf(String(r.joint).toLowerCase()) < 0; }).concat(v);
      } else { form[key] = v; if (key === 'pain_intensity') painSet = true; }
    });
    var notes = !blank && $('scan-notes') ? $('scan-notes').value.trim() : '';
    form.transcript = [voiceBox.trim(), notes && 'NOTES FROM THE SCANNED SHEET:\n' + notes].filter(Boolean).join('\n\n');
    fillAssessmentForm(form);
    $('as-pain-slider').dataset.touched = painSet ? '1' : '';
    var before = applied && applied.key === keyOf(S.patientId, S.session) ? applied.notes : '';
    applied = { key: keyOf(S.patientId, S.session), notes: [before, notes].filter(Boolean).join('\n') };
    painCheck(!painSet);
    selectAssessmentMode('scan');
    upload(S.patientId, S.session, S.pages.map(function (p) {
      var lines = p.result ? p.result.lines : [];
      return { blob: p.blob, text: lines.map(function (l) { return l.text; }).join('\n').slice(0, 8000), confidence: lines.length ? lines.reduce(function (s, l) { return s + l.conf; }, 0) / lines.length : 0 };
    }));
    leave();
    showToast(blank ? 'Pages kept. Fill in the form below.' : filled + (filled === 1 ? ' field' : ' fields') + ' filled from the paper. Check them, then save.', blank ? 'info' : 'success');
    setTimeout(function () { $('as-main-content-area').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 450);
  }

  /* ---------- the pain slider always shows a number, so say when the paper gave none ---------- */

  function painCheck(on) {
    var el = $('as-pain-check');
    el.style.display = on ? 'flex' : 'none';
    el.dataset.on = on ? '1' : '';
    el.innerHTML = on ? icon('triangle-alert', 18) + '<span>The paper had no clear pain score. Move the slider to set it.</span><button type="button">It is ' + esc($('as-pain-slider').value) + '/10</button>' : '';
    if (on) el.querySelector('button').onclick = function () { $('as-pain-slider').dataset.touched = '1'; painCheck(false); };
  }
  function readyToSave(status) {
    if (status === 'draft' || !$('as-pain-check').dataset.on) return true;
    showToast('Set the pain score first. It was not clear on the paper.', 'warning');
    $('as-pain-check').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return false;
  }
  function beforeSave(data) {
    var now = applied && applied.key === keyOf(data.patient_id, data.session_number) ? applied : null;
    var a = loadedAssessment;
    if (now || (a && a.entry_mode === 'scan' && a.session_number === data.session_number)) data.entry_mode = 'scan';
    if (now && now.notes) data.transcript = [String(data.transcript || '').trim(), 'NOTES FROM THE SCANNED SHEET:\n' + now.notes].filter(Boolean).join('\n\n');
    if ($('as-pain-check').dataset.on) { data.pain_intensity = ''; data.needs_check = ['pain_intensity']; }
  }

  /* ---------- keeping the original pages ---------- */

  function keyOf(patientId, session) { return patientId + ':' + session; }

  async function upload(patientId, session, pages) {
    var key = keyOf(patientId, session), job = uploads[key] = { patientId: patientId, session: session, pages: pages, id: null, sent: 0, state: 'busy', message: '' };
    return send(job);
  }
  async function send(job) {
    job.state = 'busy'; panel();
    try {
      if (!job.id) job.id = (await API.createScan(job.patientId, job.session, job.pages.map(function (p) { return { text: p.text, confidence: p.confidence }; }))).id;
      while (job.sent < job.pages.length) {
        var small = await forStorage(job.pages[job.sent].blob);
        for (var attempt = 0; ; attempt++) {
          try { await API.saveScanPage(job.patientId, job.id, job.sent + 1, small); break; }
          catch (e) { if (attempt >= 3 || (e.status && e.status !== 503 && e.status < 500)) throw e; await new Promise(function (r) { setTimeout(r, 3000 * (attempt + 1)); }); }
        }
        job.sent++; panel();
      }
      delete uploads[keyOf(job.patientId, job.session)];
      refresh(job.patientId, job.session);
    } catch (e) { job.state = 'failed'; job.message = e.message || ''; panel(); }
  }
  window.addEventListener('beforeunload', function (e) { if (Object.keys(uploads).length) { e.preventDefault(); e.returnValue = ''; } });

  function current() { return keyOf($('assessment-patient-id').value, parseInt($('assessment-session-select').value || 1, 10) || 1); }

  async function refresh(patientId, session) {
    var key = keyOf(patientId, session), scans = [];
    try { scans = await API.listScans(patientId, session); } catch (_) {}
    if (current() !== key) return;
    saved = { key: key, scans: scans }; panel();
  }

  function panel() {
    var el = $('as-scan-panel'), key = current(), job = uploads[key], scans = saved.key === key ? saved.scans : [];
    var pages = scans.reduce(function (s, x) { return s + x.saved_pages.length; }, 0), html = '';
    if (job) html += job.state === 'busy'
      ? '<div class="scan-row"><span class="scan-spin"></span><span>Keeping the original pages: ' + job.sent + ' of ' + job.pages.length + '</span></div>'
      : '<div class="scan-row bad">' + icon('triangle-alert', 18) + '<span>The original pages are not kept yet. ' + esc(job.message) + '</span><button type="button" class="as-chip" data-p="retry">Try again</button></div>';
    if (pages) html += '<div class="scan-row">' + icon('file-text', 18) + '<span><b>' + pages + (pages === 1 ? ' scanned page' : ' scanned pages') + '</b> kept with this session</span><button type="button" class="as-chip" data-p="view">View</button></div>';
    el.innerHTML = html; el.style.display = html ? 'block' : 'none';
    var on = function (n, fn) { var b = el.querySelector('[data-p=' + n + ']'); if (b) b.onclick = fn; };
    on('retry', function () { send(job); });
    on('view', function () { var i = key.lastIndexOf(':'); viewSaved(key.slice(0, i), +key.slice(i + 1)); });
  }

  function onSession(patientId, session, assessment) {
    applied = null;
    $('as-pain-slider').dataset.touched = '';
    painCheck(Boolean(assessment && (assessment.needs_check || []).indexOf('pain_intensity') >= 0));
    saved = { key: '', scans: [] }; panel();
    refresh(patientId, session);
  }

  /* ---------- looking at kept pages ---------- */

  async function viewSaved(patientId, session) {
    var box = document.createElement('div'), urls = [];
    box.className = 'scan-ui open scan-saved'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Scanned pages');
    box.innerHTML = '<div class="scan-view scan-light"><div class="scan-top"><button type="button" class="scan-ib" aria-label="Close">' + icon('x', 22) + '</button><div class="scan-who"><b>Scanned pages</b><small>Session ' + esc(session) + '</small></div></div><div class="scan-body"><p class="scan-sum">Loading…</p></div></div>';
    document.body.appendChild(box);
    var close = function () { urls.forEach(function (u) { URL.revokeObjectURL(u); }); box.remove(); document.removeEventListener('keydown', key); };
    var key = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    box.querySelector('.scan-ib').onclick = close; box.querySelector('.scan-ib').focus();
    var body = box.querySelector('.scan-body');
    try {
      var scans = await API.listScans(patientId, session);
      body.innerHTML = scans.length ? '' : '<p class="scan-sum">No scanned pages are kept for this session.</p>';
      for (var s = 0; s < scans.length; s++) {
        var scan = scans[s], part = document.createElement('section'); part.className = 'scan-card';
        part.innerHTML = '<header><b>Scanned ' + esc(new Date(scan.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })) + '</b><button type="button" class="scan-link danger">Delete</button></header><div class="scan-pages"></div>';
        body.appendChild(part);
        wireDelete(part, scan, patientId, session);
        for (var n = 1; n <= scan.pages.length; n++) {
          var fig = document.createElement('figure'); fig.innerHTML = '<figcaption>Page ' + n + '</figcaption>'; part.lastChild.appendChild(fig);
          if (scan.saved_pages.indexOf(n) < 0) { fig.insertAdjacentHTML('beforeend', '<p>This page\'s picture was not kept.</p>'); continue; }
          var u = URL.createObjectURL(await API.getScanPage(patientId, scan.id, n));
          if (!box.isConnected) { URL.revokeObjectURL(u); return; }
          urls.push(u);
          var im = new Image(); im.src = u; im.alt = 'Scanned page ' + n; fig.appendChild(im);
        }
      }
    } catch (e) { body.insertAdjacentHTML('beforeend', '<div class="scan-alert err">' + icon('triangle-alert', 20) + '<div>Could not load the pages. ' + esc(e.message) + '</div></div>'); }
  }
  function wireDelete(part, scan, patientId, session) {
    var b = part.querySelector('.scan-link'), sure = false;
    b.onclick = async function () {
      if (!sure) { sure = true; b.textContent = 'Tap again to delete these pages'; setTimeout(function () { sure = false; b.textContent = 'Delete'; }, 4000); return; }
      try { await API.deleteScan(patientId, scan.id); part.remove(); showToast('Scanned pages deleted. The assessment was not changed.', 'info'); if (current() === keyOf(patientId, session)) refresh(patientId, session); }
      catch (e) { showToast('Could not delete: ' + e.message, 'error'); }
    };
  }

  /* ---------- buttons ---------- */

  function onClick(e) {
    var b = e.target.closest('[data-do]'); if (!b || !S || b.disabled) return;
    var i = S.at, p = S.pages[i];
    switch (b.dataset.do) {
      case 'close': requestClose(); break;
      case 'back': back(); break;
      case 'capture': capture(false); break;
      case 'auto': setAuto(!S.auto); break;
      case 'upload': $('scan-file').click(); break;
      case 'retry-camera': startCamera(); break;
      case 'torch':
        var on = b.getAttribute('aria-pressed') !== 'true';
        S.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }).then(function () { b.setAttribute('aria-pressed', String(on)); }, function () {});
        break;
      case 'preview': preview(+b.dataset.i, S.view); break;
      case 'prev': preview(i - 1); break;
      case 'next': preview(i + 1); break;
      case 'earlier': swap(i, i - 1); break;
      case 'later': swap(i, i + 1); break;
      case 'turn': b.disabled = true; p.version = (p.version || 0) + 1; rotate(p, 90).then(function () { if (!S) return; readAgain(p); if (S.view === 'preview') preview(S.pages.indexOf(p)); }); break;
      case 'retake': S.replace = i; S.armed = true; S.quiet = 0; show('camera'); strip(); break;
      case 'delete':
        URL.revokeObjectURL(p.url); S.pages.splice(i, 1); S.checked = null;
        if (S.pages.length) preview(Math.min(i, S.pages.length - 1)); else show('camera');
        break;
      case 'continue': S.replace = null; review(); break;
      case 'add': S.replace = null; S.armed = true; show('camera'); break;
      case 'reread': S.pages.filter(function (x) { return x.state === 'failed'; }).forEach(function (x) { x.state = 'waiting'; }); S.checked = null; if (S.reader) { S.reader.stop(); S.reader = null; } readNext(); review(); break;
      case 'keep-only': apply(true); break;
      case 'chip':
        var set = b.getAttribute('aria-pressed') !== 'true';
        if (b.parentNode.dataset.one) b.parentNode.querySelectorAll('.scan-chip').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
        b.setAttribute('aria-pressed', String(set)); break;
      case 'rom-x': b.closest('tr').remove(); break;
      case 'apply': apply(false); break;
    }
  }
  document.addEventListener('keydown', function (e) { if (S && e.key === 'Escape') { e.preventDefault(); back(); } });
  document.addEventListener('input', function (e) {
    if (e.target.id !== 'as-pain-slider') return;
    e.target.dataset.touched = '1'; painCheck(false);
  });

  window.AssessmentScan = { open: open, onSession: onSession, readyToSave: readyToSave, beforeSave: beforeSave, viewSaved: viewSaved };
})();
