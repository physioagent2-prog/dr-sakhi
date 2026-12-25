/* Move Better: "Scan paper" image work, off the main thread so the camera stays smooth.
 *
 * Everything runs on the phone or computer. No page is sent to an outside service to be read.
 *   OpenCV.js             finds the sheet in the camera picture, judges sharpness and light, flattens the page
 *   PaddleOCR PP-OCRv6    reads printed and handwritten English (models in frontend/ocr, run by ONNX Runtime Web)
 *
 * The page (js/assessment-scan.js) starts two of these: one for the camera, one for reading. Messages in:
 *   { id, type: 'load', role: 'camera' | 'read' }
 *   { id, type: 'frame', image }            small camera picture -> where the sheet is and whether it is good enough
 *   { id, type: 'flatten', image, quad }    full camera picture  -> the page cut out and straightened
 *   { id, type: 'read', image }             a page               -> its lines of text with a confidence for each
 * Every message is answered with { id, ok, ... }. Images are ImageData.
 */
'use strict';

const CDN = 'https://cdn.jsdelivr.net/npm/';
// Fixed versions, checked against their hash, so a changed file on the CDN is refused instead of run.
const LIBS = {
  opencv: ['@techstark/opencv-js@4.5.2/dist/opencv.js', 'sha384-N1rYGmN/YJXSx9q5TuHc5TXL/R+SslqJjQzmJEUMUagT4eg3vuwAMcXoPHVnI/C+'],
  ort: ['onnxruntime-web@1.31.1/dist/ort.wasm.min.js', 'sha384-tNxIwEqSlcdvKtUte98AsccPbDKM958LBXB/+3BLS42TTihXHKTWgdqPqXI/lot8'],
  ortMjs: ['onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.mjs', 'sha384-L9olMNCg9w3FaNhr+m7EAeeiUpM5zy2Nlh6APnoogtFXjsL4ZZZRXlYhSVJc1r3j'],
  ortWasm: ['onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm', 'sha384-bQJgW/bZhNOlc9KU45Zu0dyd0EFfNpkOZjfHyH/90dkZQSBBGkFTsAJaabSyYA4Z'],
};
const MODELS = '../ocr/';

/* ---------- loading ---------- */

async function fetchOk(url, options) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.ok) return res;
      last = new Error('HTTP ' + res.status);
    } catch (e) { last = e; }
    await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
  }
  throw new Error('Could not download the page reader (' + last.message + ').');
}

async function lib(name) {
  const [path, integrity] = LIBS[name];
  return (await fetchOk(CDN + path, { integrity, mode: 'cors', credentials: 'omit', cache: 'force-cache' })).blob();
}

async function runScript(name) {
  const url = URL.createObjectURL(new Blob([await lib(name)], { type: 'text/javascript' }));
  try { importScripts(url); } finally { URL.revokeObjectURL(url); }
}

let cvReady = null;
function loadOpenCv() {
  if (!cvReady) {
    cvReady = (async () => {
      await runScript('opencv');
      if (typeof self.cv === 'function' && !self.cv.Mat) self.cv = self.cv();   // in a worker the script hands over a starter
      for (let i = 0; i < 1200 && !self.cv.Mat; i++) await new Promise(r => setTimeout(r, 25));
      if (!self.cv.Mat) throw new Error('OpenCV did not start.');
    })();
    cvReady.catch(() => { cvReady = null; });
  }
  return cvReady;
}

async function sha256(buffer) {
  if (!self.crypto || !crypto.subtle) return null;   // plain http (local testing)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Model parts are kept in Cache Storage, so they are downloaded once per device.
async function model(info) {
  let store = null;
  try { store = self.caches ? await caches.open('drsakhi-ocr-models') : null; } catch (_) {}
  const key = new URL(MODELS + info.sha256, self.location.href).href;
  if (store) {
    const hit = await store.match(key).catch(() => null);
    if (hit) return hit.arrayBuffer();
  }
  const parts = await Promise.all(info.parts.map(p => fetchOk(MODELS + p + '?v=' + info.sha256.slice(0, 8)).then(r => r.arrayBuffer())));
  const all = new Uint8Array(info.bytes);
  let at = 0;
  parts.forEach(p => { all.set(new Uint8Array(p), at); at += p.byteLength; });
  const hash = await sha256(all.buffer);
  if (at !== info.bytes || (hash && hash !== info.sha256)) throw new Error('The page reader did not download completely.');
  if (store) {
    try {
      await store.put(key, new Response(all.buffer.slice(0)));
    } catch (_) { /* storage full: it is simply downloaded again next time */ }
  }
  return all.buffer;
}

let reader = null;
function loadReader() {
  if (!reader) {
    reader = (async () => {
      const [, , mjs, wasm, info] = await Promise.all([
        loadOpenCv(), runScript('ort'), lib('ortMjs'), lib('ortWasm'),
        fetchOk(MODELS + 'models.json').then(r => r.json()),
      ]);
      ort.env.wasm.numThreads = 1;    // more threads need page-wide isolation headers that would break other scripts
      ort.env.wasm.wasmPaths = { mjs: URL.createObjectURL(new Blob([mjs], { type: 'text/javascript' })) };
      ort.env.wasm.wasmBinary = await wasm.arrayBuffer();
      const [det, rec] = await Promise.all([model(info.det), model(info.rec)]);
      const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
      return {
        det: await ort.InferenceSession.create(det, options),
        rec: await ort.InferenceSession.create(rec, options),
        characters: info.characters,
      };
    })();
    reader.catch(() => { reader = null; });
  }
  return reader;
}

/* ---------- small helpers ---------- */

// Runs fn with a list that collects OpenCV objects, and frees them all afterwards (they are not garbage collected).
function tidy(fn) {
  const bin = [];
  const keep = m => { bin.push(m); return m; };
  try { return fn(keep); } finally { bin.forEach(m => { try { m.delete(); } catch (_) {} }); }
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function orderCorners(p) {   // top-left, top-right, bottom-right, bottom-left
  const sum = p.slice().sort((a, b) => (a.x + a.y) - (b.x + b.y));
  const rest = p.filter(q => q !== sum[0] && q !== sum[3]).sort((a, b) => (a.y - a.x) - (b.y - b.x));
  return [sum[0], rest[0], sum[3], rest[1]];
}

function worstCorner(q) {    // 0 = every corner is 90 degrees
  let worst = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const cos = ((a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y)) / ((dist(a, b) * dist(c, b)) || 1);
    worst = Math.max(worst, Math.abs(cos));
  }
  return worst;
}

function area(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}

/* ---------- finding the sheet ---------- */

function sheetIn(mask, minArea, keep) {
  const contours = keep(new cv.MatVector()), tree = keep(new cv.Mat());
  cv.findContours(mask, contours, tree, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  let best = null;
  for (let i = 0; i < contours.size(); i++) {
    const c = contours.get(i), hull = new cv.Mat(), poly = new cv.Mat();
    try {
      cv.convexHull(c, hull);
      const size = cv.contourArea(hull);
      if (size < minArea || (best && size <= best.size)) continue;
      const round = cv.arcLength(hull, true);
      for (const e of [0.02, 0.035, 0.05]) {
        cv.approxPolyDP(hull, poly, e * round, true);
        if (poly.rows <= 4) break;
      }
      if (poly.rows !== 4) continue;
      const q = [];
      for (let k = 0; k < 4; k++) q.push({ x: poly.data32S[k * 2], y: poly.data32S[k * 2 + 1] });
      const quad = orderCorners(q);
      // The outline must really be four-sided: little area lost when the hull becomes four corners.
      if (new Set(quad).size === 4 && worstCorner(quad) < 0.5 && area(quad) > size * 0.9) best = { size, quad };
    } finally { c.delete(); hull.delete(); poly.delete(); }
  }
  return best;
}

function findSheet(gray, rgb, keep) {
  const w = gray.cols, h = gray.rows, minArea = w * h * 0.12;
  const soft = keep(new cv.Mat()), kernel = keep(cv.Mat.ones(3, 3, cv.CV_8U));
  cv.GaussianBlur(gray, soft, new cv.Size(5, 5), 0);
  const found = [];
  // 1. The edge of the paper
  for (const [lo, hi] of [[50, 140], [20, 60]]) {
    const edges = keep(new cv.Mat());
    cv.Canny(soft, edges, lo, hi);
    cv.dilate(edges, edges, kernel, new cv.Point(-1, -1), 2);
    const s = sheetIn(edges, minArea, keep);
    if (s) { found.push(s); break; }
  }
  // 2. A bright, colourless area on a darker table
  const bright = keep(new cv.Mat()), big = keep(cv.Mat.ones(9, 9, cv.CV_8U));
  cv.threshold(soft, bright, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
  const hsv = keep(new cv.Mat()), planes = keep(new cv.MatVector()), plain = keep(new cv.Mat());
  cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
  cv.split(hsv, planes);
  const sat = keep(planes.get(1));
  cv.threshold(sat, plain, 90, 255, cv.THRESH_BINARY_INV);
  cv.bitwise_and(bright, plain, bright);
  cv.morphologyEx(bright, bright, cv.MORPH_CLOSE, big);
  const s = sheetIn(bright, minArea, keep);
  if (s) found.push(s);
  if (!found.length) return null;
  return found.sort((a, b) => b.size - a.size)[0].quad;
}

function measure(gray, quad, keep) {
  const mask = keep(cv.Mat.zeros(gray.rows, gray.cols, cv.CV_8U));
  // A little inside the sheet, so its own edge does not count as detail.
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4, cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const inner = quad.map(p => [cx + (p.x - cx) * 0.92, cy + (p.y - cy) * 0.92]).reduce((a, b) => a.concat(b));
  const poly = keep(cv.matFromArray(4, 1, cv.CV_32SC2, inner.map(Math.round)));
  const list = keep(new cv.MatVector());
  list.push_back(poly);
  cv.fillPoly(mask, list, new cv.Scalar(255));
  const mean = keep(new cv.Mat()), dev = keep(new cv.Mat()), lap = keep(new cv.Mat()), glare = keep(new cv.Mat());
  cv.meanStdDev(gray, mean, dev, mask);
  const light = mean.data64F[0], contrast = dev.data64F[0];
  cv.Laplacian(gray, lap, cv.CV_32F, 3);
  cv.meanStdDev(lap, mean, dev, mask);
  const detail = dev.data64F[0];
  cv.threshold(gray, glare, 252, 255, cv.THRESH_BINARY);
  cv.bitwise_and(glare, mask, glare);
  const total = cv.countNonZero(mask) || 1;
  // Detail relative to contrast: a faint pencil sheet is not called blurred just because it is faint.
  return { light, contrast, sharp: detail / Math.max(6, contrast), glare: cv.countNonZero(glare) / total };
}

function grayAndRgb(image, keep) {
  const src = keep(cv.matFromImageData(image)), gray = keep(new cv.Mat()), rgb = keep(new cv.Mat());
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
  return { gray, rgb };
}

function frame(image) {
  return tidy(keep => {
    const { gray, rgb } = grayAndRgb(image, keep);
    const w = image.width, h = image.height;
    const quad = findSheet(gray, rgb, keep);
    if (!quad) {
      const mean = cv.mean(gray)[0];
      return { quad: null, hint: mean < 45 ? 'dark' : 'searching' };
    }
    const m = measure(gray, quad, keep);
    const cover = area(quad) / (w * h);
    const top = dist(quad[0], quad[1]), bottom = dist(quad[3], quad[2]), left = dist(quad[0], quad[3]), right = dist(quad[1], quad[2]);
    const tilt = Math.max(top / bottom, bottom / top, left / right, right / left);
    const lean = Math.abs(Math.atan2(quad[1].y - quad[0].y, quad[1].x - quad[0].x)) * 180 / Math.PI;
    const pad = Math.min(w, h) * 0.008;
    const cut = quad.some(p => p.x < pad || p.y < pad || p.x > w - 1 - pad || p.y > h - 1 - pad);
    let hint = 'ready';
    if (m.light < 75) hint = 'dark';
    else if (cut) hint = 'cut';
    else if (cover < 0.3) hint = 'closer';
    else if (tilt > 1.32 || worstCorner(quad) > 0.3) hint = 'tilt';
    else if (lean > 14) hint = 'straighten';
    else if (m.glare > 0.55 && m.contrast < 12) hint = 'glare';
    else if (m.sharp < 1.5) hint = 'blur';
    return { quad: quad.map(p => ({ x: p.x / w, y: p.y / h })), hint, cover, tilt,
             print: fingerprint(warp(gray, quad, keep, 400), keep), ...m };
  });
}

/* ---------- cutting out and straightening the page ---------- */

const PAGE_LONG = 2000;

function warp(src, quad, keep, longSide) {
  let w = Math.max(dist(quad[0], quad[1]), dist(quad[3], quad[2]));
  let h = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
  const scale = Math.min(longSide / Math.max(w, h), 1.5);
  w = Math.max(16, Math.round(w * scale)); h = Math.max(16, Math.round(h * scale));
  const from = keep(cv.matFromArray(4, 1, cv.CV_32FC2, quad.reduce((a, p) => a.concat(p.x, p.y), [])));
  const to = keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w - 1, 0, w - 1, h - 1, 0, h - 1]));
  const m = keep(cv.getPerspectiveTransform(from, to)), out = keep(new cv.Mat());
  cv.warpPerspective(src, out, m, new cv.Size(w, h), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
  return out;
}

const toImage = mat => new ImageData(new Uint8ClampedArray(mat.data), mat.cols, mat.rows);

// A tiny, light-independent print of the page. Two photos of one sheet match; two sheets do not.
const PRINT = 48;
function fingerprint(gray, keep) {
  const flat = flatten(gray, keep), ink = keep(new cv.Mat()), small = keep(new cv.Mat());
  cv.bitwise_not(flat, ink);
  cv.resize(ink, small, new cv.Size(PRINT, PRINT), 0, 0, cv.INTER_AREA);
  cv.GaussianBlur(small, small, new cv.Size(3, 3), 0);
  return Array.from(small.data);
}

function cutOut(image, quad) {
  return tidy(keep => {
    const src = keep(cv.matFromImageData(image));
    let q = quad && quad.map(p => ({ x: p.x * image.width, y: p.y * image.height }));
    if (q) {
      // Look again in the full picture: the hand may have moved since the small one.
      const k = 640 / Math.max(image.width, image.height), small = keep(new cv.Mat());
      cv.resize(src, small, new cv.Size(Math.round(image.width * k), Math.round(image.height * k)), 0, 0, cv.INTER_AREA);
      const gray = keep(new cv.Mat()), rgb = keep(new cv.Mat());
      cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
      cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB);
      const again = findSheet(gray, rgb, keep);
      const near = again && again.every((p, i) => dist({ x: p.x / k, y: p.y / k }, q[i]) < Math.max(image.width, image.height) * 0.12);
      if (near) q = again.map(p => ({ x: p.x / k, y: p.y / k }));
    }
    const full = [{ x: 0, y: 0 }, { x: image.width - 1, y: 0 }, { x: image.width - 1, y: image.height - 1 }, { x: 0, y: image.height - 1 }];
    const page = warp(src, q || full, keep, PAGE_LONG);
    const gray = keep(new cv.Mat()), check = keep(new cv.Mat());
    cv.cvtColor(page, gray, cv.COLOR_RGBA2GRAY);
    // Judge sharpness at one fixed size, whatever the camera's resolution.
    const s = 1100 / Math.max(page.cols, page.rows);
    cv.resize(gray, check, new cv.Size(Math.round(page.cols * s), Math.round(page.rows * s)), 0, 0, s < 1 ? cv.INTER_AREA : cv.INTER_LINEAR);
    const cw = check.cols - 1, ch = check.rows - 1;
    const m = measure(check, [{ x: 0, y: 0 }, { x: cw, y: 0 }, { x: cw, y: ch }, { x: 0, y: ch }], keep);
    return { image: toImage(page), found: Boolean(q), print: fingerprint(check, keep),
             light: m.light, contrast: m.contrast, sharp: m.sharp };
  });
}

/* ---------- preparing a page for reading ---------- */

// Removes shadows and uneven light: every pixel is divided by the paper's own brightness around it.
function flatten(gray, keep) {
  const k = 400 / Math.max(gray.cols, gray.rows), small = keep(new cv.Mat()), paper = keep(new cv.Mat()), out = keep(new cv.Mat());
  cv.resize(gray, small, new cv.Size(Math.max(8, Math.round(gray.cols * k)), Math.max(8, Math.round(gray.rows * k))), 0, 0, cv.INTER_AREA);
  cv.dilate(small, small, keep(cv.Mat.ones(7, 7, cv.CV_8U)));
  cv.medianBlur(small, small, 21);
  cv.resize(small, paper, new cv.Size(gray.cols, gray.rows), 0, 0, cv.INTER_LINEAR);
  cv.divide(gray, paper, out, 255);
  return out;
}

function enhance(src, keep) {
  const gray = keep(new cv.Mat()), rgb = keep(new cv.Mat());
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  const light = cv.mean(gray)[0];
  if (light < 110) cv.medianBlur(gray, gray, 3);   // grainy low-light picture
  const flat = flatten(gray, keep);
  // Stretch so the darkest ink is black. Never amplifies an empty page into noise.
  const dev = keep(new cv.Mat()), mean = keep(new cv.Mat());
  cv.meanStdDev(flat, mean, dev);
  if (dev.data64F[0] > 3 && dev.data64F[0] < 30) flat.convertTo(flat, -1, 1.35, -255 * 0.35);
  cv.cvtColor(flat, rgb, cv.COLOR_GRAY2RGB);
  return rgb;
}

/* ---------- reading (PaddleOCR's standard steps) ---------- */

const DET_LONG = 1280, REC_H = 48;

function tensorOf(mat, mean, std) {
  const n = mat.rows * mat.cols, d = mat.data, out = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++) {      // models expect blue, green, red
    const from = 2 - c, m = mean[c], s = std[c];
    for (let i = 0, j = from, o = n * c; i < n; i++, j += 3, o++) out[o] = (d[j] / 255 - m) / s;
  }
  return new ort.Tensor('float32', out, [1, 3, mat.rows, mat.cols]);
}

async function detect(R, rgb) {
  const k = Math.min(1.5, DET_LONG / Math.max(rgb.cols, rgb.rows));
  const w = Math.max(32, Math.round(rgb.cols * k / 32) * 32), h = Math.max(32, Math.round(rgb.rows * k / 32) * 32);
  const small = new cv.Mat();
  let input;
  try {
    cv.resize(rgb, small, new cv.Size(w, h), 0, 0, cv.INTER_AREA);
    input = tensorOf(small, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  } finally { small.delete(); }
  const res = await R.det.run({ [R.det.inputNames[0]]: input });
  const map = res[R.det.outputNames[0]].data;
  return tidy(keep => {
    const bin = keep(new cv.Mat(h, w, cv.CV_8U));
    for (let i = 0; i < map.length; i++) bin.data[i] = map[i] > 0.3 ? 255 : 0;
    const contours = keep(new cv.MatVector()), tree = keep(new cv.Mat());
    cv.findContours(bin, contours, tree, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    const boxes = [];
    for (let i = 0; i < Math.min(contours.size(), 1000); i++) {
      const c = contours.get(i);
      try {
        const r = cv.minAreaRect(c);
        const short = Math.min(r.size.width, r.size.height), long = Math.max(r.size.width, r.size.height);
        if (short < 3) continue;
        const b = cv.boundingRect(c);
        let sum = 0, n = 0;
        for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) if (bin.data[y * w + x]) { sum += map[y * w + x]; n++; }
        if (!n || sum / n < 0.5) continue;
        const grow = 1.6 * (short * long) / (2 * (short + long));  // the model marks a slim core; grow it to the full letters
        const fat = { center: r.center, angle: r.angle, size: { width: r.size.width + 2 * grow, height: r.size.height + 2 * grow } };
        const q = orderCorners(cv.RotatedRect.points(fat)).map(p => ({ x: p.x * rgb.cols / w, y: p.y * rgb.rows / h }));
        if (new Set(q).size === 4) boxes.push(q);
      } finally { c.delete(); }
    }
    return boxes;
  });
}

const boxW = q => Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
const boxH = q => Math.max(dist(q[0], q[3]), dist(q[1], q[2]));

async function recognise(R, rgb, quad, upsideDown) {
  const input = tidy(keep => {
    const w = Math.max(8, Math.min(3200, Math.round(boxW(quad) * REC_H / Math.max(1, boxH(quad)))));
    const from = keep(cv.matFromArray(4, 1, cv.CV_32FC2, quad.reduce((a, p) => a.concat(p.x, p.y), [])));
    const to = keep(cv.matFromArray(4, 1, cv.CV_32FC2, upsideDown ? [w, REC_H, 0, REC_H, 0, 0, w, 0] : [0, 0, w, 0, w, REC_H, 0, REC_H]));
    const m = keep(cv.getPerspectiveTransform(from, to)), crop = keep(new cv.Mat());
    cv.warpPerspective(rgb, crop, m, new cv.Size(w, REC_H), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    if (w < 48) cv.copyMakeBorder(crop, crop, 0, 0, 0, 48 - w, cv.BORDER_REPLICATE);
    return tensorOf(crop, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
  });
  const res = (await R.rec.run({ [R.rec.inputNames[0]]: input }))[R.rec.outputNames[0]];
  const [, steps, classes] = res.dims, p = res.data;
  let text = '', last = 0, sum = 0, n = 0, low = 1;
  for (let t = 0; t < steps; t++) {
    let best = 0, score = -1;
    for (let c = 0, o = t * classes; c < classes; c++) if (p[o + c] > score) { score = p[o + c]; best = c; }
    if (best && best !== last) {
      text += R.characters[best]; sum += score; n++;
      if (R.characters[best] !== ' ') low = Math.min(low, score);
    }
    last = best;
  }
  return { text: text.replace(/\s+/g, ' ').trim(), conf: n ? sum / n : 0, low: n ? low : 0 };
}

function turned(rgb, code) { const out = new cv.Mat(); cv.rotate(rgb, out, code); return out; }

async function averageOf(R, rgb, boxes, upsideDown) {
  let sum = 0;
  for (const b of boxes) { const r = await recognise(R, rgb, b, upsideDown); sum += r.conf * (r.text.length > 2 ? 1 : 0.5); }
  return sum / Math.max(1, boxes.length);
}

const longest = boxes => boxes.slice().sort((a, b) => boxW(b) - boxW(a)).slice(0, 4);

// Joins the boxes into lines, top to bottom and left to right. A wide gap (a table column) becomes a tab.
function linesOf(items) {
  const rows = [];
  items.forEach(i => {
    i.cx = (i.box[0].x + i.box[1].x + i.box[2].x + i.box[3].x) / 4; i.cy = (i.box[0].y + i.box[1].y + i.box[2].y + i.box[3].y) / 4;
    i.h = boxH(i.box); i.x0 = Math.min(i.box[0].x, i.box[3].x); i.x1 = Math.max(i.box[1].x, i.box[2].x);
  });
  items.sort((a, b) => a.cy - b.cy).forEach(i => {
    const row = rows.slice(-4).filter(r => Math.abs(r.cy - i.cy) < Math.min(r.h, i.h) * 0.55
      && r.items.every(o => i.x0 > o.x1 - o.h * 0.6 || i.x1 < o.x0 + o.h * 0.6)).pop();
    if (row) {
      row.items.push(i);
      row.cy = row.items.reduce((s, o) => s + o.cy, 0) / row.items.length;
      row.h = Math.max(row.h, i.h);
    } else rows.push({ cy: i.cy, h: i.h, items: [i] });
  });
  return rows.sort((a, b) => a.cy - b.cy).map(r => {
    r.items.sort((a, b) => a.x0 - b.x0);
    let text = '';
    r.items.forEach((o, n) => { text += (n ? (o.x0 - r.items[n - 1].x1 > r.h * 1.2 ? '\t' : ' ') : '') + o.text; });
    const chars = r.items.reduce((s, o) => s + o.text.length, 0) || 1;
    return {
      text, conf: r.items.reduce((s, o) => s + o.conf * o.text.length, 0) / chars,
      low: Math.min(...r.items.map(o => o.low)), y: r.cy, h: r.h, x: r.items[0].x0,
      cells: r.items.map(o => ({ text: o.text, conf: o.conf, low: o.low, x0: o.x0, x1: o.x1 })),
    };
  });
}

async function read(image, id) {
  const R = await loadReader();
  let rgb = null, turn = 0;
  const turnBy = (deg, code) => { const next = turned(rgb, code); rgb.delete(); rgb = next; turn = (turn + deg) % 360; };
  try {
    rgb = tidy(keep => enhance(keep(cv.matFromImageData(image)), keep).clone());
    let boxes = await detect(R, rgb);
    // Sheet photographed sideways: most lines are taller than wide.
    if (boxes.length > 2 && boxes.filter(b => boxH(b) > boxW(b) * 1.5).length > boxes.length * 0.6) {
      turnBy(90, cv.ROTATE_90_CLOCKWISE);
      boxes = await detect(R, rgb);
    }
    // Upside down: the longest lines read clearly better the other way up.
    if (boxes.length) {
      const some = longest(boxes), up = await averageOf(R, rgb, some, false);
      if (up < 0.9 && await averageOf(R, rgb, some, true) > up + 0.12) {
        turnBy(180, cv.ROTATE_180);
        boxes = await detect(R, rgb);
      }
    }
    const items = [];
    for (let i = 0; i < boxes.length; i++) {
      const r = await recognise(R, rgb, boxes[i], false);
      if (r.text && r.conf > 0.3) items.push({ box: boxes[i], ...r });
      if (i % 4 === 3) self.postMessage({ id, progress: (i + 1) / boxes.length });
    }
    return { lines: linesOf(items), turn, width: rgb.cols, height: rgb.rows };
  } finally { if (rgb) rgb.delete(); }
}

/* ---------- messages, one at a time ---------- */

let queue = Promise.resolve();
self.onmessage = ev => {
  const m = ev.data;
  queue = queue.then(async () => {
    try {
      let out = {}, transfer = [];
      if (m.type === 'load') await (m.role === 'read' ? loadReader() : loadOpenCv());
      else if (m.type === 'read') out = await read(m.image, m.id);
      else {
        await loadOpenCv();
        out = m.type === 'frame' ? frame(m.image) : cutOut(m.image, m.quad);
        if (out.image) transfer = [out.image.data.buffer];
      }
      self.postMessage({ id: m.id, ok: true, ...out }, transfer);
    } catch (e) {
      const why = typeof e === 'number' && self.cv && cv.exceptionFromPtr ? cv.exceptionFromPtr(e).msg : (e && e.message) || String(e);
      self.postMessage({ id: m.id, ok: false, error: why });
    }
  });
};
