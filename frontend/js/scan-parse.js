/* Dr. Sakhi: turns the lines read from a scanned sheet into assessment fields.
 *
 * Plain rules, no AI. A field gets a value only when its label (or a clear row of the ROM table) is on the
 * paper, and the value is the paper's own words. Nothing is guessed: what does not fit a field goes to
 * "other notes", and what looks doubtful is marked so the doctor checks it.
 *
 * parse(pages) with pages = [{ lines: [{ text, conf, low, cells }] }]  (see js/scan-worker.js)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ScanParse = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Letters read less surely than this are shown as "check".
  var SURE = 0.85;

  var FIELDS = [
    { key: 'chief_complaint', label: 'Chief complaint', names: ['chief complaint', 'chief complaints', 'presenting complaint', 'present complaint', 'main complaint', 'complaint', 'complaints', 'c/o', 'cc', 'complains of'] },
    { key: 'onset', label: 'Onset of symptoms', names: ['onset of symptoms', 'onset', 'mode of onset', 'type of onset'], options: ['Sudden', 'Gradual', 'Post-trauma'], one: true },
    { key: 'pain_intensity', label: 'Pain intensity', names: ['pain intensity', 'pain score', 'pain scale', 'pain level', 'pain rating', 'severity of pain', 'pain severity', 'vas', 'vas score', 'nprs', 'nrs', 'intensity of pain', 'intensity'] },
    { key: 'pain_types', label: 'Pain type', names: ['pain type', 'type of pain', 'nature of pain', 'pain nature', 'character of pain', 'quality of pain', 'pain quality'], options: ['Sharp', 'Dull', 'Burning', 'Throbbing', 'Radiating'] },
    { key: 'associated_symptoms', label: 'Associated symptoms', names: ['associated symptoms', 'associated symptom', 'other symptoms', 'symptoms'], options: ['Tingling', 'Numbness', 'Weakness', 'Swelling'] },
    { key: 'posture_observation', label: 'Posture', names: ['posture observation', 'postural observation', 'posture assessment', 'postural assessment', 'posture'], options: ['Normal', 'Forward head', 'Rounded shoulders', 'Kyphosis', 'Pelvic tilt'] },
    { key: 'special_tests', label: 'Special tests', names: ['special tests used', 'special tests', 'special test'] },
    { key: 'functional_limitations', label: 'Functional limitations', names: ['functional limitations', 'functional limitation', 'activity limitations', 'activity limitation', 'adl limitations', 'difficulty in', 'difficulty with'], options: ['Walking', 'Sitting', 'Standing', 'Bending', 'Lifting', 'Sleeping'] },
  ];
  var ROM_NAMES = ['range of motion', 'range of motion rom', 'rom assessment', 'rom', 'range of movement', 'joint rom'];
  // Section titles that carry no finding of their own
  var TITLES = ['physiotherapy assessment form', 'physiotherapy assessment', 'physiotherapy assessment sheet', 'assessment form', 'assessment sheet', 'patient assessment',
    'chief complaint pain', 'chief complaint and pain', 'range of motion posture', 'range of motion and posture', 'pain assessment', 'patient details', 'patient information'];
  // Who the patient is. Kept out of the notes, because notes can be sent to the AI planner.
  var WHO = /^(patient('?s)?\s*(name|id|no)|name|age|sex|gender|age\s*\/\s*(sex|gender)|dob|date of birth|phone|mobile|contact|contact no|address|email|date|occupation|reg(istration)?\.?\s*no|uhid|op\s*no|ref(erred)?\s*by|doctor|physiotherapist|therapist|signature|session(\s*(no|number))?)\b\.?/i;
  var JOINTS = ['neck', 'cervical', 'cervical spine', 'thoracic', 'thoracic spine', 'lumbar', 'lumbar spine', 'spine', 'trunk', 'shoulder', 'elbow', 'forearm', 'wrist', 'hand', 'finger', 'thumb', 'hip', 'knee', 'ankle', 'foot', 'toe'];
  var MOVES = ['flexion', 'extension', 'abduction', 'adduction', 'rotation', 'internal rotation', 'external rotation', 'medial rotation', 'lateral rotation', 'side flexion', 'lateral flexion', 'dorsiflexion', 'plantarflexion', 'plantar flexion', 'inversion', 'eversion', 'supination', 'pronation', 'ir', 'er'];
  var FORM_JOINTS = { neck: 'Neck', shoulder: 'Shoulder', hip: 'Hip', knee: 'Knee' };
  var PAIN_WORDS = { no: 'No', nil: 'No', none: 'No', mild: 'Mild', mod: 'Mod', moderate: 'Mod', severe: 'Severe' };
  var BOX_ON = /[✓✔√☑■●]/, BOX_ANY = /[✓✔√☑☐□■○●]/;

  function plain(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim(); }

  function editDistance(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 9;
    var row = []; for (var j = 0; j <= b.length; j++) row[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var prev = row[0]; row[0] = i;
      for (j = 1; j <= b.length; j++) {
        var t = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = t;
      }
    }
    return row[b.length];
  }
  // One misread letter is allowed in a word of 5 or more, two in 12 or more.
  function same(a, b) { return a === b || (b.length >= 5 && editDistance(a, b) <= (b.length >= 12 ? 2 : 1)); }
  function oneOf(text, list) { var p = plain(text); for (var i = 0; i < list.length; i++) if (same(p, list[i])) return list[i]; return null; }

  // "Pain type: Sharp" -> the field and "Sharp". Labels need a colon, dash or column gap, or a line of their own.
  function labelOf(text) {
    var m = text.match(/^\s*(?:[-•*]|\(?\d{1,2}[.)])?\s*([^:\t]{2,60}?)\s*(?::|\t|\s[-–—=]\s|$)\s*([\s\S]*)$/);
    if (!m) return null;
    var name = m[1].replace(/\([^)]*\)/g, ' '), rest = m[2] || '';
    for (var i = 0; i < FIELDS.length; i++) if (oneOf(name, FIELDS[i].names)) return { field: FIELDS[i], rest: rest };
    if (oneOf(name, ROM_NAMES)) return { rom: true, rest: rest };
    return null;
  }
  // The same, but for sheets written without a colon: "Chief complaint right knee pain". Exact words only.
  function labelStart(text) {
    var p = text.toLowerCase(), best = null;
    FIELDS.forEach(function (f) {
      f.names.forEach(function (n) {
        if (n.length < 8 && n !== 'c/o' && n !== 'vas' && n !== 'nprs') return;
        if (p.indexOf(n + ' ') === 0 && (!best || n.length > best.n)) best = { field: f, rest: text.slice(n.length).trim(), n: n.length };
      });
    });
    return best;
  }

  function doubt(lines) { return lines.some(function (l) { return (l.low == null ? l.conf : l.low) < SURE; }); }

  function pickOptions(field, text) {
    var out = { values: [], check: false, why: '' };
    var options = field.options, body = text.replace(/\t/g, ', ');
    var present = options.filter(function (o) { return new RegExp('\\b' + o.replace(/[- ]/g, '[- ]?') + '\\b', 'i').test(body); });
    // A printed form lists every choice and the doctor ticks one. The words alone do not say which.
    if (BOX_ANY.test(body)) {
      var marked = [];
      body.replace(/([✓✔√☑☐□■○●])\s*([^✓✔√☑☐□■○●]*)/g, function (_, box, word) { if (BOX_ON.test(box) && word.trim()) marked.push(word.trim().replace(/[,;]+$/, '')); return ''; });
      return { values: marked.map(function (w) { return oneOf(w, options.map(plain)) ? options[options.map(plain).indexOf(oneOf(w, options.map(plain)))] : w; }),
        check: true, why: marked.length ? 'Read from tick marks. Check them against the page.' : 'The page prints a list of choices. Tick the ones marked on the paper.' };
    }
    var written = present.length < options.length && (body.match(/,/g) || []).length >= present.length - 1;   // commas: written by hand
    if ((field.one && present.length > 1) || (present.length >= Math.min(4, options.length) && !written))
      return { values: [], check: true, why: 'The page prints a list of choices. Tick the ones marked on the paper.' };
    var parts = field.one ? [body] : body.split(/\s*(?:[,;+&]|\s\/\s|\band\b)\s*/i);
    parts.map(function (s) { return s.replace(/^[\s.\-–•]+|[\s.\-–]+$/g, ''); }).filter(Boolean).forEach(function (part) {
      var p = plain(part).replace(/^(nature|type|onset) /, ''), hit = null;
      options.forEach(function (o) { if (!hit && same(p, plain(o))) { hit = o; if (p !== plain(o)) out.check = true; } });
      out.values.push(hit || part);      // the paper's own words when it is not one of the form's choices ("no tingling")
    });
    if (field.one && out.values.length > 1) out.values = [body.trim()];
    return out;
  }

  function painScore(text) {
    var t = text.replace(/\t/g, ' ').replace(/\b0\s*(?:-|–|to)\s*10\b/gi, ' ').trim();
    var m = t.match(/^(\d{1,2})(?:\s*\/\s*10|\s+out of\s+10)?\b\s*(.*)$/i);
    if (!m || Number(m[1]) > 10 || /^[\/\d.\-–]/.test(m[2])) return null;    // "7//0", "4-6", "0 1 2 3..." are not one clear score
    return { value: Number(m[1]), rest: m[2] };
  }

  function romRow(line, inTable) {
    var cells = (line.cells && line.cells.length ? line.cells.map(function (c) { return c.text; }) : [line.text]).join('\t').split('\t');
    var text = cells.join(' ').replace(/\s+/g, ' ').replace(/[°º]/g, '').trim();
    var m = text.match(/^((?:(?:left|right|lt|rt|l|r|bilateral|both|b\/l)\.?\s+)?[a-z][a-z .\-\/]*?(?:\s*\((?:l|r|left|right|lt|rt)\))?)\s*[:\-]?\s+(\d{1,3}(?:\s*[-–]\s*\d{1,3})?|-{1,2}|n\/?a)(?:\s+(\d{1,3}(?:\s*[-–]\s*\d{1,3})?|-{1,2}|n\/?a))?(?:\s+(no|nil|none|mild|mod|moderate|severe)\.?)?$/i);
    if (!m) return null;
    var name = m[1].replace(/\s+/g, ' ').trim(), words = plain(name.replace(/\((.*?)\)/, ' $1')).replace(/^(left|right|lt|rt|l|r|bilateral|both|b\/l) /, '').replace(/ (left|right|lt|rt|l|r)$/, '');
    var joint = JOINTS.filter(function (j) { return words.split(' ').some(function (w) { return same(w, j); }) || words === j; })[0];
    var move = MOVES.some(function (v) { return words === v || words.slice(-v.length - 1) === ' ' + v; });
    if (!joint && !move) return null;
    if (!inTable && !m[3] && !move) return null;    // "Knee 3" in the middle of notes is not a measurement
    var big = [m[2], m[3]].some(function (v) { return v && (v.match(/\d+/g) || []).some(function (n) { return Number(n) > 180; }); });
    var tidyVal = function (v) { return !v || /^-|^n/i.test(v) ? '' : v.replace(/\s+/g, ''); };
    return {
      joint: FORM_JOINTS[words] && words === plain(name) ? FORM_JOINTS[words] : name.charAt(0).toUpperCase() + name.slice(1),
      active: tidyVal(m[2]), passive: tidyVal(m[3]), pain: m[4] ? PAIN_WORDS[m[4].toLowerCase()] : 'Not noted',
      check: doubt([line]) || big || !m[3],
    };
  }
  function romHeader(text) { return /\bactive\b/i.test(text) && /\bpassive\b/i.test(text) || /^\s*joint\b.*\b(rom|active|passive|pain)\b/i.test(text); }

  function parse(pages) {
    var fields = {}, rom = [], notes = [], who = {}, current = null, inRom = false;

    function take(field, line, page, text) {
      var f = fields[field.key];
      if (!f) f = fields[field.key] = { key: field.key, label: field.label, field: field, page: page, lines: [], text: '' };
      f.lines.push(line);
      if (text) f.text += (f.text ? (field.options ? ', ' : '; ') : '') + text;
      return f;
    }
    function identity(text) {
      var m = text.match(/(?:patient'?s?\s*name|^\s*name)\s*[:\-]?\s*([A-Za-z][A-Za-z .']+?)(?=\s{2,}|\t|\s+(?:age|sex|gender|date|dob|phone|mobile|contact)\b|$)/i);
      if (m && !who.name) who.name = m[1].trim();
    }

    pages.forEach(function (page, pi) {
      current = null;               // a page starts afresh: text is never glued onto the page before by guesswork
      var lastY = null;
      (page.lines || []).forEach(function (line) {
        var text = String(line.text || '').trim();
        if (!text) return;
        var gap = lastY != null && line.y != null ? (line.y - lastY) / (line.h || 1) : 1;
        lastY = line.y == null ? null : line.y;

        if (WHO.test(text.replace(/^[\s\d.)\-•]+/, '')) && !labelOf(text)) { identity(text); current = null; return; }
        if (oneOf(text.replace(/:$/, ''), TITLES)) { current = null; return; }
        var hit = labelOf(text) || labelStart(text);
        if (hit && hit.rom && !hit.rest) { inRom = true; current = null; return; }
        if (hit && hit.field) {
          inRom = false;
          take(hit.field, line, pi, hit.rest);
          current = { field: hit.field, line: line };
          return;
        }
        if (romHeader(text)) { inRom = true; current = null; return; }
        var row = romRow(hit && hit.rom ? { text: hit.rest, conf: line.conf, low: line.low } : line, inRom);
        if (row) { row.page = pi; row.source = text; row.at = [{ y: line.y, h: line.h }]; rom.push(row); current = null; return; }
        // Text under a label belongs to it until another label, unless there is a clear gap.
        if (current && gap < 2.6 && !/^[^:]{2,40}:/.test(text) && !BOX_ANY.test(text)) {
          var f = fields[current.field.key];
          f.lines.push(line);
          f.text += (f.text ? ' ' : '') + text;
          return;
        }
        if (current && current.field.options && BOX_ANY.test(text)) { take(current.field, line, pi, text); return; }
        current = null;
        // Letterhead: a short line in capitals at the top of a page
        if (pi === 0 && !notes.length && !Object.keys(fields).length && /^[^a-z:\d]{4,60}$/.test(text)) return;
        notes.push({ text: text.replace(/\t/g, '  '), page: pi, check: doubt([line]) });
      });
    });

    var out = [];
    FIELDS.forEach(function (def) {
      var f = fields[def.key];
      if (!f) return;
      var raw = f.text.replace(/\s+/g, ' ').trim(), r = { key: def.key, label: def.label, page: f.page, at: f.lines.map(function (l) { return { y: l.y, h: l.h }; }), source: raw, check: doubt(f.lines), why: '' };
      if (!raw || /^[-–—_. ]+$/.test(raw)) return;       // label printed, nothing written
      if (def.key === 'pain_intensity') {
        var p = painScore(f.text);
        if (p) { r.value = p.value; if (p.rest) notes.unshift({ text: 'Pain: ' + raw, page: f.page, check: r.check }); }
        else { r.value = null; r.check = true; r.why = 'Could not read one clear score. The page shows: ' + raw; }
      } else if (def.options) {
        var o = pickOptions(def, f.text);
        r.value = def.one ? (o.values[0] || '') : o.values;
        r.check = r.check || o.check; r.why = o.why;
      } else r.value = raw;
      if (r.check && !r.why) r.why = 'Some letters were hard to read. Compare with the page.';
      out.push(r);
    });

    return { fields: out, rom: rom, notes: notes, patientName: who.name || '',
      missing: FIELDS.filter(function (d) { return !out.some(function (f) { return f.key === d.key && f.value !== null && String(f.value).length; }); }).map(function (d) { return { key: d.key, label: d.label }; }) };
  }

  // Is the name on the paper the chosen patient's? null = no name on the paper.
  function sameName(onPaper, patient) {
    var a = plain(onPaper).split(' ').filter(function (w) { return w.length > 1 && !/^(mr|mrs|ms|dr|smt|shri)$/.test(w); });
    var b = plain(patient).split(' ').filter(function (w) { return w.length > 1; });
    if (!a.length || !b.length) return null;
    return a.some(function (x) { return b.some(function (y) { return x === y || (y.length >= 4 && editDistance(x, y) <= 1); }); });
  }

  return { parse: parse, sameName: sameName, SURE: SURE };
});
