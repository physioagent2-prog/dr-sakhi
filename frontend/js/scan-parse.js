/* Move Better: turns the lines read from a scanned sheet into assessment fields.
 *
 * Plain rules, no AI. A field gets a value only when its label (or a clear row of the ROM table) is on the
 * paper, and the value is the paper's own words. Nothing is guessed: what does not fit a field goes to
 * "other notes", and what looks doubtful is marked so the doctor checks it.
 *
 * The fields and the labels a sheet may use for them are in js/assessment-fields.js.
 * `text` in the answer is the sheet without who the patient is (`personal`) and without the treatment plan (`planned`), for sorting by meaning.
 * parse(pages) with pages = [{ lines: [{ text, conf, low, cells }] }]  (see js/scan-worker.js)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./assessment-fields.js'));
  else root.ScanParse = factory(root.AssessmentFields);
})(typeof self !== 'undefined' ? self : this, function (AF) {
  'use strict';

  // Letters read less surely than this are shown as "check".
  var SURE = 0.85;

  // rom_normal, mmt_normal and doctor_notes have no label of their own on a sheet
  var FIELDS = AF.FIELDS.filter(function (f) { return f.names && f.names.length; });
  var LABELS = FIELDS.reduce(function (all, f) { return all.concat(f.names.map(function (n) { return { name: n, field: f }; })); }, []).sort(function (a, b) { return b.name.length - a.name.length; });
  // Section titles that carry no finding of their own
  var TITLES = ['physical therapy evaluation form', 'physical therapy evaluation', 'physiotherapy evaluation form', 'physiotherapy assessment form', 'physiotherapy assessment', 'physiotherapy assessment sheet', 'assessment form', 'assessment sheet', 'patient assessment',
    'chief complaint pain', 'chief complaint and pain', 'range of motion posture', 'range of motion and posture', 'pain assessment', 'patient details', 'patient information', 'patient info',
    'posture observation gait', 'special tests / neurological', 'special tests/neurological', 'special tests neurological', 'special tests / neurological examination', 'special tests / neurological assessment', 'neurological assessment', 'neurological examination', 'assessment summary', 'summary'];
  // Titles that say what the lines below are about, although the sheet prints no label there
  var HEADED = { 'medical history': 'conditions', 'functional assessment': 'functional_limitations', 'posture observation': 'posture_observation', 'posture and observation': 'posture_observation', 'present complaint': '' };
  var PLAN = ['treatment plan', 'treatment', 'treatment goals', 'plan of care', 'plan of treatment', 'short term goals', 'long term goals', 'rehabilitation plan', 'goals', 'treatment modalities planned', 'treatment modalities', 'modalities', 'therapist s name signature'];
  // Who the patient is. Kept out of the notes, because notes can be sent to the AI planner.
  var WHO = /^((patient|father|mother|husband|guardian|relative)('?s)?\s*(name|id|no)|name|age|sex|gender|age\s*\/\s*(sex|gender)|dob|date of birth|phone|mobile|contact|contact no|emergency contact|whatsapp|address|city|pin\s*code|email|date|occupation|reg(istration)?\.?\s*no|uhid|op\s*no|doctor|physiotherapist|therapist|signature|session(\s*(no|number))?)\b\.?/i;
  // The same labels when a letter or two was misread; an address must not end up in the notes.
  var WHO_LABELS = ['patient name', 'address', 'occupation', 'phone', 'mobile', 'contact', 'gender'];
  function isWho(text) {
    var t = text.replace(/^[\s\d.)\-•]+/, ''), label = plain((text.match(/^\s*([^:]{3,14}):/) || [])[1]);
    return WHO.test(t) || /(^|\D)[6-9]\d{9}(\D|$)/.test(text) || Boolean(label && WHO_LABELS.some(function (w) { return editDistance(label, w) <= (w.length > 6 ? 2 : 1); }));
  }
  var JOINTS = ['neck', 'cervical', 'cervical spine', 'thoracic', 'thoracic spine', 'lumbar', 'lumbar spine', 'spine', 'trunk', 'shoulder', 'elbow', 'forearm', 'wrist', 'hand', 'finger', 'thumb', 'hip', 'knee', 'ankle', 'foot', 'toe'];
  var MOVES = ['flexion', 'extension', 'abduction', 'adduction', 'rotation', 'internal rotation', 'external rotation', 'medial rotation', 'lateral rotation', 'side flexion', 'lateral flexion', 'dorsiflexion', 'plantarflexion', 'plantar flexion', 'flex', 'ext', 'abd', 'add', 'rot', 'slr', 'inversion', 'eversion', 'supination', 'pronation', 'ir', 'er'];
  var FORM_JOINTS = {}; AF.JOINTS.forEach(function (j) { FORM_JOINTS[j.toLowerCase()] = j; });
  var PAIN_WORDS = { no: 'No', nil: 'No', none: 'No', mild: 'Mild', mod: 'Mod', moderate: 'Mod', severe: 'Severe' };
  var FINE = /^(wfl|wnl|nad|normal|full|full range|within (normal|functional) limits?|all normal|all within (normal|functional) limits?)\.?$/i;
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

  function untitled(text) { return text.replace(/^\s*(?:section\s*)?\d{1,2}\s*[.):\-]?\s+/i, '').replace(/^\s*\d{1,2}[.)]/, '').replace(/[:\s]+$/, ''); }   // "3. PRESENT COMPLAINT" -> its words

  // "Pain type: Sharp" -> the field and "Sharp". Labels need a colon, dash, column gap or tick box, or a line of their own.
  function labelOf(text) {
    var m = text.match(/^\s*(?:[-•*]|\(?\d{1,2}[.)])?\s*([^:\t✓✔√☑☐□■○●]{2,60}?)\s*(?::|\t|\s[-–—=]\s|(?=[✓✔√☑☐□■○●])|$)\s*([\s\S]*)$/);
    if (!m) return null;
    var name = m[1].replace(/\([^)]*\)/g, ' ');
    for (var i = 0; i < FIELDS.length; i++) {
      var n = oneOf(name, FIELDS[i].names);
      if (n) return { field: FIELDS[i], rest: withName(FIELDS[i], n, m[1], m[2] || '') };
    }
    return null;
  }
  // "MRI: small tear" goes under Reports, where the word MRI still matters.
  function withName(field, name, printed, rest) { return rest && (field.keep || []).indexOf(name) >= 0 ? printed.trim() + ': ' + rest : rest; }

  // The reader often joins neighbouring printed words: "HypertensionDiabetes", "Post-TraumaDuration:".
  var PRINTED = LABELS.map(function (l) { return l.name; }).concat(['date', 'age', 'gender', 'phone', 'occupation', 'other'], AF.JOINTS);
  FIELDS.forEach(function (f) { PRINTED = PRINTED.concat(f.options || []); });
  var GLUED = new RegExp('([a-z.])(?=(?:' + Array.from(new Set(PRINTED.filter(function (n) { return n.length > 2 && /^[a-z]/i.test(n); }).map(function (n) {
    return n.split(/[ \\-]+/).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }).join('[ -]?').replace(/\//g, '\\/');
  }))).join('|') + '))', 'g');
  function unglue(text) { return text.replace(GLUED, function (_, a) { return a + ' '; }).replace(/ {2}(?=\S)/g, ' '); }

  // A sheet often prints two labels on one line: "Allergies: none   Medications: metformin".
  var INNER = new RegExp('(^|[\\s,;|])(' + LABELS.filter(function (l) { return l.name.length >= 3; }).map(function (l) { return l.name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, '[\\s/&]+'); }).join('|') + ')\\s*(\\([^)]{0,30}\\))?\\s*:', 'gi');
  function split(line) {
    var text = unglue(String(line.text || '')).replace(/(\S)\s+(pain since\s*[-–:])/i, '$1\t$2'), at = [], m;
    INNER.lastIndex = 0;
    while ((m = INNER.exec(text))) { if (m.index + m[1].length > 0 && text.slice(0, m.index).trim()) at.push(m.index + m[1].length); }
    if (!at.length) {
      var side = text.match(/^(.*\S)\t(pain since\s*[-–:].*)$/i);
      if (side) at.push(side[1].length + 1); else return text === line.text ? [line] : [{ text: text, conf: line.conf, low: line.low, y: line.y, h: line.h, cells: line.cells && line.cells.map(function (c) { return { text: unglue(c.text) }; }) }];
    }
    return [0].concat(at).map(function (from, i, all) { return { text: text.slice(from, all[i + 1]).trim(), conf: line.conf, low: line.low, y: line.y, h: line.h }; });
  }
  // The same, but for sheets written without a colon: "Chief complaint right knee pain". Exact words only.
  function labelStart(text) {
    var p = text.toLowerCase(), best = null;
    FIELDS.forEach(function (f) {
      f.names.forEach(function (n) {
        if (/^(limitations|medications|allergies|problems|findings|duration)$/.test(n)) return;      // also ordinary words in a sentence
        if (n.length < 8 && n !== 'c/o' && n !== 'vas' && n !== 'nprs') return;
        if (p.indexOf(n + ' ') === 0 && (!best || n.length > best.n)) best = { field: f, rest: text.slice(n.length).trim(), n: n.length };
      });
    });
    return best;
  }

  function doubt(lines) { return lines.some(function (l) { return (l.low == null ? l.conf : l.low) < SURE; }); }

  // What was written beside a printed list of choices
  function leftOver(body, options) {
    options.concat('Other').forEach(function (o) { body = body.replace(new RegExp('\\b' + o.replace(/[- ]/g, '[- ]?') + '\\b', 'gi'), ' '); });
    var starts = options.map(function (o) { return o.slice(0, 4).toLowerCase(); });      // and what is left of a misread choice
    body = body.split(/[\s,;:|\]\[]+/).filter(function (w) { return w && starts.indexOf(w.slice(0, 4).toLowerCase()) < 0; }).join(' ');
    return /[a-z]{3}/i.test(body) ? body : '';
  }

  function pickOptions(field, text, implicit) {
    var out = { values: [], check: false, why: '' };
    var options = field.options.concat(field.none ? ['None'] : []), single = field.type === 'one', body = text.replace(/\t/g, ', ');
    body = body.replace(/[,\s]*\bOther\s*:?\s*$/i, '');
    var present = options.filter(function (o) { return new RegExp('\\b' + o.replace(/[- ]/g, '[- ]?') + '\\b', 'i').test(body); });
    // A printed form lists every choice and the doctor ticks one. The words alone do not say which.
    if (BOX_ANY.test(body)) {
      var marked = [];
      body.replace(/([✓✔√☑☐□■○●])\s*([^✓✔√☑☐□■○●]*)/g, function (_, box, word) { if (BOX_ON.test(box) && word.trim()) marked.push(word.trim().replace(/[,;]+$/, '')); return ''; });
      return { values: marked.map(function (w) { return AF.option(field, w) || (oneOf(w, options.map(plain)) ? options[options.map(plain).indexOf(oneOf(w, options.map(plain)))] : w); }),
        check: true, why: marked.length ? 'Read from tick marks. Check them against the page.' : 'The page prints a list of choices. Tick the ones marked on the paper.' };
    }
    // Commas, "and", "+": somebody wrote it. Choices next to each other without them: the form printed it.
    var written = (text.match(/[,;&+]|\s\/\s|\band\b/gi) || []).length >= Math.max(1, present.length - 1) && present.length < options.length;
    var letters = body.toLowerCase().replace(/[^a-z]/g, ''), seen = field.options.filter(function (o) { return letters.indexOf(o.toLowerCase().replace(/[^a-z]/g, '').slice(0, 4)) >= 0; }).length;
    if ((single && present.length > 1) || (present.length > 1 && !written) || (seen >= 3 && !written) || (implicit && present.length && !written))
      return { values: [], check: true, left: leftOver(body, options), why: 'The page prints a list of choices. Tick the ones marked on the paper.' };
    var parts = single ? [body] : body.split(/\s*(?:[,;+&]|\s\/\s|\band\b)\s*/i);
    parts.map(function (s) { return s.replace(/^[\s.\-–•]+|[\s.\-–]+$/g, ''); }).filter(Boolean).forEach(function (part) {
      var p = plain(part).replace(/^(nature|type|onset) /, ''), hit = AF.option(field, part);
      options.forEach(function (o) { if (!hit && same(p, plain(o))) { hit = o; if (p !== plain(o)) out.check = true; } });
      out.values.push(hit || part);      // the paper's own words when it is not one of the form's choices ("no tingling")
    });
    if (single && out.values.length > 1) out.values = [body.trim()];
    return out;
  }

  function painScore(text) {
    var t = text.replace(/\t/g, ' ').replace(/\b0\s*(?:-|–|to)\s*10\b/gi, ' ').trim();
    var m = t.match(/^(\d{1,2})(?:\s*\/\s*10|\s+out of\s+10)?\b\s*(.*)$/i);
    if (!m || Number(m[1]) > 10 || /^[\/\d.\-–]/.test(m[2])) return null;    // "7//0", "4-6", "0 1 2 3..." are not one clear score
    return { value: Number(m[1]), rest: m[2] };
  }

  var MEASURE = '\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?|-{1,2}|n\\/?a|wfl|wnl|full|normal';
  var ROM_ROW = new RegExp('^((?:(?:left|right|lt|rt|l|r|bilateral|both|b\\/l)\\.?\\s+)?[a-z][a-z .\\-\\/]*?(?:\\s*\\((?:l|r|left|right|lt|rt)\\))?)\\s*[:\\-]?\\s+(' + MEASURE + ')(?:\\s+(' + MEASURE + '))?(?:\\s+(no|nil|none|mild|mod|moderate|severe)\\b\\.?)?(?:\\s+(\\S.*))?$', 'i');
  function cellsOf(line) { return (line.cells && line.cells.length ? line.cells.map(function (c) { return c.text; }) : [line.text]).join('\t').split('\t'); }
  // "IR-85", "Flex- 160.", "Shoulder: full": the dash after a name is not a minus sign
  function undash(text) { return text.replace(/([a-z)])\s*[-–—:]+\s*(?=\d|wfl\b|wnl\b|full\b|normal\b)/gi, '$1 ').replace(/([a-z])\s*[-–—]+\s+(?=[a-z])/gi, '$1 ').replace(/\s+/g, ' ').trim(); }
  function romRow(line, inTable) {
    var text = undash(cellsOf(line).join(' ').replace(/[°º"”“]/g, '')).replace(/\brom\b\s*/gi, '').replace(/[.,;]$/, '');
    var m = text.match(ROM_ROW);
    if (m && m[5] && !(inTable && (m[3] || m[4]) && !/^\d/.test(m[5]))) m = null;     // words after the numbers are the "Limitation" column of a table
    if (!m) return null;
    var name = m[1].replace(/\s+/g, ' ').trim(), words = plain(name.replace(/\((.*?)\)/, ' $1')).replace(/^(left|right|lt|rt|l|r|bilateral|both|b\/l) /, '').replace(/ (left|right|lt|rt|l|r)$/, '');
    var joint = JOINTS.filter(function (j) { return words.split(' ').some(function (w) { return same(w, j); }) || words === j; })[0];
    var move = MOVES.some(function (v) { return same(words, v) || words.slice(-v.length - 1) === ' ' + v; });
    if (!joint && !move) return null;
    if (!inTable && ((!m[3] && !move) || /^[a-z]/i.test(m[2]))) return null;    // "Knee 3" in the middle of notes is not a measurement
    var big = [m[2], m[3]].some(function (v) { return v && (v.match(/\d+/g) || []).some(function (n) { return Number(n) > 180; }); });
    var tidyVal = function (v) { return !v || /^-|^n\/?a$/i.test(v) ? '' : /^[a-z]/i.test(v) ? (/^wfl|^wnl/i.test(v) ? v.toUpperCase() : v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()) : v.replace(/\s+/g, ''); };
    return {
      joint: FORM_JOINTS[words] && words === plain(name) ? FORM_JOINTS[words] : name.charAt(0).toUpperCase() + name.slice(1),
      active: tidyVal(m[2]), passive: tidyVal(m[3]), pain: m[4] ? PAIN_WORDS[m[4].toLowerCase()] : '', limitation: m[5] || '',
      check: doubt([line]) || big || !m[3],
    };
  }
  // "Quadriceps  4/5  5/5", "Shoulder flexor 3+/5", "Deltoid left 3/5"
  var GRADE = '[0-5]\\s?[+-]?(?:\\s*\\/\\s*5)?|wfl|wnl|normal|-{1,2}|n\\/?a';
  var MMT_ROW = new RegExp('^([a-z][a-z .\\-\\/()]*?)\\s*[:\\-]?\\s+(' + GRADE + ')(?:\\s+(' + GRADE + '))?(?:\\s+(' + GRADE + '))?$', 'i');
  function mmtRow(line, inTable) {
    var read = undash(cellsOf(line).join(' ').replace(/\s+/g, ' ').replace(/([a-z)])(?=[0-5]\s?[+-]?\s*\/\s*5)/gi, '$1 ')), text = inTable ? read.replace(/\b([0-5]\s?[+-]?)[1lI|]5\b/g, '$1/5') : read;   // a slash is easily read as 1
    var m = text.match(MMT_ROW);
    if (!m || (!inTable && !/\d\s?[+-]?\s*\/\s*5/.test(text))) return null;
    var g = [m[2], m[3], m[4]].map(function (v) { return !v || /^-|^n\/?a$/i.test(v) ? '' : /^[a-z]/i.test(v) ? (/^w/i.test(v) ? v.toUpperCase() : 'Normal') : v.replace(/\s+/g, ''); });
    var name = m[1].trim(), side = name.match(/^(left|right|lt|rt|l|r)\.?\s+|\s*\(?\b(left|right|lt|rt|l|r)\)?$/i), row = { left: '', right: '', grade: '' };
    if (!m[3] && side) { row[/^l/i.test(side[1] || side[2]) ? 'left' : 'right'] = g[0]; name = name.replace(side[0], '').trim(); }
    else if (!m[3]) row.grade = g[0];
    else { row.left = g[0]; row.right = g[1]; row.grade = g[2]; }
    if (!name || (!row.left && !row.right && !row.grade)) return null;
    row.muscle = name.charAt(0).toUpperCase() + name.slice(1);
    row.check = doubt([line]) || text !== read || g.some(function (v) { return /^5\+/.test(v); });
    return row;
  }
  function mmtHeader(text) { return /\bmuscle\b/i.test(text) && /\b(left|right|grade)\b/i.test(text); }
  // Two joints printed side by side: "Neck -   Shoulder - 160"
  var JOINT_AT = new RegExp('\\b(?:' + AF.JOINTS.join('|') + ')\\s*[-–—:]', 'gi');
  function joints(line) {
    var text = String(line.text || ''), at = [], m;
    JOINT_AT.lastIndex = 0;
    while ((m = JOINT_AT.exec(text))) at.push(m.index);
    if (!at.length || text.slice(0, at[0]).trim() || (at.length < 2 && !/[-–—:]\s*$/.test(text))) return null;
    return at.map(function (from, i) { return { text: text.slice(from, at[i + 1]).trim(), conf: line.conf, low: line.low, y: line.y, h: line.h }; });
  }
  function romHeader(text) { return /\bactive\b/i.test(text) && /\bpassive\b/i.test(text) || /^\s*joint\b.*\b(rom|active|passive|pain)\b/i.test(text); }

  function spaced(text) { return text.replace(/\s*\t\s*/g, '   '); }
  /** Something is written there: not only lines, dots or empty boxes. */
  function filledIn(text) { return /[^\s\d_.\-–—:;,|\/()]|\d/.test(text) && !(BOX_ANY.test(text) && !BOX_ON.test(text)); }
  /** "Phone: ____" or "Signature" has a label only. */
  function answered(text) {
    return text.split(/\t|\s{2,}/).some(function (part) { return filledIn(/:/.test(part) ? part.replace(/^[^:]*:/, '') : part.replace(WHO, '')); });
  }
  var ADDRESS = /\b(road|rd|street|st|lane|nagar|society|soc|colony|apartments?|flat|floor|sector|near|opp|opposite|behind|village|dist|taluka|\d{3}\s?\d{3})\b/i;

  function parse(pages) {
    var fields = {}, rom = [], mmt = [], fine = [], notes = [], who = {}, current = null, table = '', inPlan = false, plan = false, inWho = false, medical = [], home = false, personal = [], planned = [];

    function take(field, line, page, text) {
      var f = fields[field.key];
      if (!f) f = fields[field.key] = { key: field.key, label: field.label, field: field, page: page, lines: [], text: '' };
      f.lines.push(line);
      if (text) f.text += (f.text ? (field.options ? ', ' : field.type === 'area' ? '\n' : '; ') : '') + text;
      return f;
    }
    function identity(text) {
      var m = text.match(/(?:patient'?s?\s*name|^\s*name)\s*[:\-]?\s*([A-Za-z][A-Za-z .']+?)(?=\s{2,}|\t|\s+(?:age|sex|gender|date|dob|phone|mobile|contact)\b|$)/i);
      if (m && !who.name) who.name = m[1].trim();
    }

    function labelPlan(text) { var m = text.match(/^\s*([^:\t]{4,40}?)\s*[:\t]/); return m && oneOf(untitled(m[1].replace(/\([^)]*\)/g, ' ')), PLAN); }

    pages.forEach(function (page, pi) {
      current = null;               // a page starts afresh: text is never glued onto the page before by guesswork
      var lastY = null;
      var lines = (page.lines || []).reduce(function (all, line) { return all.concat(split(line)); }, []);
      lines.forEach(function each(line) {
        var text = String(line.text || '').trim();
        if (!text) return;
        var pair = table !== 'mmt' && !inPlan && joints(line);
        if (pair) { table = 'rom'; current = null; if (pair.length > 1) { pair.forEach(each); return; } }
        var gap = lastY != null && line.y != null ? (line.y - lastY) / (line.h || 1) : 1;
        lastY = line.y == null ? null : line.y;

        var title = untitled(text), headed = oneOf(title, Object.keys(HEADED)), known = headed || oneOf(title, TITLES), numbered = title !== text.replace(/[:\s]+$/, '');
        var hit = labelOf(text) || labelStart(text);
        // The treatment plan is made on the Plan page. What the paper says about it is kept by itself.
        var ofPlan = labelPlan(text) && !hit;
        if (oneOf(title, PLAN) || ofPlan) { inPlan = plan = true; current = null; table = ''; if (ofPlan && answered(text)) planned.push(spaced(text)); return; }
        if (inPlan && !known && (!hit || /^(duration|affected_side)$/.test(hit.field.key))) { if (answered(text)) planned.push(spaced(text)); return; }
        inPlan = false;

        if (!hit && isWho(text)) { identity(text); home = /^\W*address/i.test(text); current = null; if (answered(text)) personal.push(spaced(text)); return; }
        if (home && !hit && !known && gap < 2.6 && ADDRESS.test(text)) { personal.push(spaced(text)); current = null; return; }
        if (inWho && /^[^:]{2,40}:/.test(text)) inWho = false;           // another heading ends the patient's details
        if ((!inWho || hit) && !(home && gap < 2.6 && !hit && !known && text.indexOf(':') < 0)) { medical.push(text); home = false; }
        if (known && (!headed || numbered || HEADED[headed])) {
          table = ''; inWho = /^patient (info|details)/.test(known);
          var under = headed && HEADED[headed] && AF.field(HEADED[headed]);
          if (under) take(under, line, pi, '').implicit = true;
          current = under ? { field: under, line: line } : null;
          return;
        }
        if (hit && (hit.field.type === 'rom' || hit.field.type === 'mmt')) {
          table = hit.field.type; current = null;
          if (!hit.rest) return;
          line = { text: hit.rest, conf: line.conf, low: line.low, y: line.y, h: line.h };
          hit = null;
        }
        if (hit) {
          table = ''; inWho = false;
          var got = take(hit.field, line, pi, hit.rest);
          if (!hit.rest && numbered) got.implicit = true;
          current = { field: hit.field, line: line };
          return;
        }
        if (!hit && /^\d{1,2}\s*[\/.-]\s*\d{1,2}(\s*[\/.-]\s*\d{2,4})?$/.test(text)) { personal.push('Date: ' + text); return; }
        var bp = text.match(/^(?:bp\s*)?(\d{2,3})\s*\/\s*(\d{2,3})(?:\s*mm\s*hg)?$/i);
        if (bp && +bp[1] >= 80 && +bp[1] <= 240 && +bp[2] >= 40 && +bp[2] <= 140) { take(AF.field('blood_pressure'), { y: line.y, h: line.h, low: 0 }, pi, bp[1] + '/' + bp[2]); return; }
        // Choices printed without their label, or under a title that could not be read
        var listed = !table && FIELDS.filter(function (f) { return f.options && f !== (current && current.field) && f.options.filter(function (o) { return new RegExp('\\b' + o.replace(/[- ]/g, '[- ]?') + '\\b', 'i').test(text); }).length >= 3; })[0];
        if (listed && !BOX_ANY.test(text)) { take(listed, line, pi, text).implicit = true; current = { field: listed, line: line }; inWho = false; return; }
        if (inWho) { if (answered(text)) personal.push(spaced(text)); return; }                  // the patient's details, with or without a readable label
        var inner = line.text.trim();
        if (mmtHeader(inner)) { table = 'mmt'; current = null; return; }
        if (romHeader(inner)) { table = 'rom'; current = null; return; }
        if (table && FINE.test(inner)) { fine.push({ table: table, page: pi, line: line }); return; }
        if (table === 'rom' && FORM_JOINTS[plain(inner.replace(/[-–—:]+\s*$/, ''))]) return;       // a printed row with nothing written in it
        var strong = table !== 'rom' && mmtRow(line, table === 'mmt'), row = !strong && romRow(line, table === 'rom');
        if (strong || row) {
          (strong ? mmt : rom).push(Object.assign(strong || row, { page: pi, source: text, at: [{ y: line.y, h: line.h }] }));
          current = null; return;
        }
        // Text under a label belongs to it until another label, unless there is a clear gap.
        if (current && gap < 2.6 && !/^[^:]{2,40}:/.test(text) && !BOX_ANY.test(text)) {
          var f = fields[current.field.key];
          f.lines.push(line);
          f.text += (f.text ? (f.field.type === 'area' && f.field.key !== 'chief_complaint' ? '\n' : ' ') : '') + text;
          return;
        }
        if (current && current.field.options && BOX_ANY.test(text)) { take(current.field, line, pi, text); return; }
        current = null;
        // Letterhead: a short line in capitals at the top of a page
        if (pi === 0 && !notes.length && !Object.keys(fields).length && /^[^a-z:\d]{4,60}$/.test(text)) return;
        notes.push({ text: line.text.trim().replace(/\t/g, '  '), page: pi, check: doubt([line]) });
      });
    });

    var out = [];
    FIELDS.forEach(function (def) {
      var f = fields[def.key];
      if (!f) return;
      var raw = f.text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim(), r = { key: def.key, label: def.label, page: f.page, at: f.lines.map(function (l) { return { y: l.y, h: l.h }; }), source: raw, check: doubt(f.lines), why: '' };
      if (def.key === 'duration') raw = raw.replace(/^[-–—\s]+/, '');
      if (def.key === 'special_tests' || def.key === 'findings') raw = raw.replace(/\btve\b/g, '+ve');      // how the reader sees a handwritten +ve
      if (!raw || /^[-–—_.\s]*[a-z]?[-–—_.\s]*$/i.test(raw)) return;       // label printed, nothing written
      if (def.type === 'score') {
        var p = painScore(f.text);
        if (p) { r.value = p.value; if (p.rest) notes.unshift({ text: def.label + ': ' + raw, page: f.page, check: r.check }); }
        else { r.value = null; r.check = true; r.why = 'Could not read one clear score. The page shows: ' + raw; }
      } else if (def.options) {
        var o = pickOptions(def, f.text, f.implicit);
        r.value = def.type === 'one' ? (o.values[0] || '') : o.values;
        r.check = r.check || o.check; r.why = o.why;
        if (o.left) notes.push({ text: o.left, page: f.page, check: true });
      } else r.value = raw;
      if (def.key === 'duration' && !/\d/.test(raw)) r.check = true;
      if (r.check && !r.why) r.why = 'Some letters were hard to read. Compare with the page.';
      out.push(r);
    });

    // "Normal" or "WFL" written across a whole table
    fine.forEach(function (x) {
      var f = AF.field(x.table + '_normal');
      if (!out.some(function (o) { return o.key === f.key; })) out.push({ key: f.key, label: f.label, value: true, page: x.page, at: [{ y: x.line.y, h: x.line.h }], source: x.line.text, check: doubt([x.line]), why: '' });
    });
    var has = function (d) {
      if (d.type === 'rom') return rom.length || out.some(function (f) { return f.key === 'rom_normal'; });
      if (d.type === 'mmt') return mmt.length || out.some(function (f) { return f.key === 'mmt_normal'; });
      return out.some(function (f) { return f.key === d.key && f.value !== null && String(f.value).length; });
    };

    // An address can run on to the next line, and the name can stand anywhere
    var words = who.name ? who.name.split(/[^A-Za-z]+/).filter(function (w) { return w.length > 2; }) : [];
    var medicalText = medical.join('\n');
    if (words.length) medicalText = medicalText.replace(new RegExp('\\b(' + words.join('|') + ')\\b', 'gi'), 'the patient');

    return { fields: out, rom: rom, mmt: mmt, notes: notes, plan: plan, planned: planned, personal: personal, text: medicalText, patientName: who.name || '',
      missing: FIELDS.filter(function (d) { return !d.beside && !has(d); }).map(function (d) { return { key: d.key, label: d.label }; }) };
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
