/* Move Better: the box with everything that was recorded, or read from a scanned sheet.
 *
 * One plain text box. Every recording or scan is added below what is already there, and the doctor can change the words.
 * Proceed sorts the whole text under the headings of the assessment form (js/assessment-fields.js), out of sight, and
 * shows what was not mentioned: a reminder only, nothing is required. The form itself is never filled from here.
 * Saved with the assessment: the words of the recordings as `transcript`, and `note`:
 *   { source: 'voice' | 'scan', rows: { field key: text }, sheet: the box of a scan, check: [keys that were hard to read], paper: every line on the pages }
 * backend/app/treatment/context.py (with_note) reads the same rows for the AI plan.
 */
(function () {
  'use strict';
  var AF = window.AssessmentFields;
  var mode = 'voice';                        // which text the box shows
  var texts = { voice: '', scan: '' };
  var heard = { text: null, rows: {} };      // the recorded text that was sorted last
  var sorted = { text: null, rows: {} };     // the box of a scan that was sorted last, and what the headings in it did not show
  var loaded = null;                         // as it was opened: { voice, scan, note }
  var check = {};                            // key -> the text that was hard to read on the paper
  var paper = '';                            // every line on the scanned pages
  var have = {};                             // answers that are already in the form or the patient's record, as text

  var MIN = 100;                             // characters of a recording, so that there is enough to work with
  var HINT = { voice: 'Tap the microphone and speak. Your words appear here. You can also type.', scan: 'The text from your paper appears here.' };

  function $(id) { return document.getElementById(id); }
  function esc(v) { return window.DS.esc(String(v == null ? '' : v)); }
  function flat(v) { return ' ' + String(v).toLowerCase().replace(/\s+/g, ' ').trim() + ' '; }

  /** A form answer as the text of a row: a table gets one line per joint or muscle. */
  function toText(key, value) {
    var f = AF.field(key), t = AF.text(f, value);
    return f.type === 'flag' ? (t ? f.label : '') : f.type === 'rom' || f.type === 'mmt' ? t.replace(/; /g, '\n') : t;
  }
  /** Adds rows to rows. Nothing is replaced: a different answer goes on the next line. */
  function merge(into, more) {
    var out = Object.assign({}, into);
    Object.keys(more).forEach(function (key) {
      var now = String(more[key] || '').trim(), was = out[key] || '';
      if (now && flat(was).indexOf(flat(now)) < 0) out[key] = was ? was + '\n' + now : now;      // whole words: "0/10" is not part of "10/10"
    });
    return out;
  }

  /* The box of a scan is "Heading: text", in the form's order, so it can be read, changed and sorted again without AI. */
  function sheetOut(rows) {
    return AF.FIELDS.filter(function (f) { return rows[f.key]; }).map(function (f) { return f.type === 'flag' ? f.label : f.label + ': ' + rows[f.key]; }).join('\n');
  }
  function sheetIn(text) {
    var rows = {}, key = 'doctor_notes';                    // a line without a heading belongs to the one above; the first ones to the notes
    text.split('\n').forEach(function (line) {
      var f = AF.FIELDS.filter(function (x) { return (line.trim() + ':').toLowerCase().indexOf(x.label.toLowerCase() + ':') === 0; })[0];
      if (f && f.type === 'flag') { rows[f.key] = f.label; return; }
      if (f) { key = f.key; line = line.trim().slice(f.label.length + 1); }
      if (!line.trim() && !f) key = 'doctor_notes';         // so does what is written after an empty line
      else if (line.trim()) rows[key] = rows[key] ? rows[key] + '\n' + line.trim() : line.trim();
    });
    return rows;
  }

  function changed() { return !loaded || texts.voice !== loaded.voice || texts.scan !== loaded.scan; }
  function rowsNow() {
    if (!changed() && loaded.note) return loaded.note.rows;
    var rows = merge(heard.text === texts.voice ? heard.rows : {}, sheetIn(texts.scan));
    return sorted.text === texts.scan ? Object.assign({}, sorted.rows, rows) : rows;
  }
  function hardToRead(rows) { return Object.keys(check).filter(function (k) { return rows[k] === check[k]; }); }

  /* ---------- the box ---------- */

  function draw() {
    var box = $('an-text');
    box.value = texts[mode]; box.placeholder = HINT[mode];
    closeMissing(); grow(); count();
  }
  /** How many characters a recording has; spaces and empty lines in a row count once. */
  function spoken() { return texts.voice.replace(/\s+/g, ' ').trim().length; }
  function count() {
    var el = $('an-count'), n = spoken();
    el.hidden = mode !== 'voice';
    el.classList.toggle('ok', n >= MIN);
    el.textContent = !n ? 'At least ' + MIN + ' characters' : n < MIN ? n + ' of ' + MIN + ' characters' : n + ' characters';
  }
  /** How many characters are still missing before a recording can be finished. An assessment that was finished before the
   *  limit can be saved again as it is, and words next to a scanned sheet have no limit. */
  function missingCharacters() {
    if (mode !== 'voice' || texts.scan.trim() || loaded && loaded.done && !changed()) return 0;
    return Math.max(0, MIN - spoken());
  }
  function grow() {
    var box = $('an-text');
    box.style.height = 'auto';
    if (box.scrollHeight) box.style.height = Math.min(box.scrollHeight + 4, Math.round(window.innerHeight * 0.55)) + 'px';
  }
  function show(which) { mode = which; draw(); }
  function closeMissing() { $('an-missing').hidden = true; $('an-proceed').disabled = false; }

  /** Shows a saved assessment's text, or an empty box. `known`: what the form and the patient's record hold. */
  function load(a, known) {
    var note = a && a.note && a.note.rows ? a.note : null;
    texts = { voice: (a && a.transcript) || '', scan: (note && note.sheet) || '' };
    loaded = { voice: texts.voice, scan: texts.scan, note: note, done: !!a && a.status !== 'draft' };
    heard = { text: note && !texts.scan ? texts.voice : null, rows: note && !texts.scan ? note.rows : {} };
    sorted = { text: null, rows: {} };
    paper = (note && note.paper) || ''; have = known || {}; check = {};
    ((note && note.check) || []).forEach(function (k) { check[k] = note.rows[k]; });
    draw();
  }
  function addWords(text) {
    texts.voice = texts.voice.trim() ? texts.voice.trimEnd() + '\n' + text : text;
    show('voice');
    $('an-text').scrollTop = $('an-text').scrollHeight;
  }
  /** more: { rows, check: [keys], pages: all text on the paper, sorted: true when it was already sorted by meaning } */
  function addSheet(more) {
    var rows = merge(sheetIn(texts.scan), more.rows);
    texts.scan = sheetOut(rows);
    var read = sheetIn(texts.scan);
    more.check.forEach(function (k) { check[k] = read[k]; });
    if (more.sorted) sorted = { text: texts.scan, rows: {} };
    if (more.pages) paper = paper ? paper + '\n\n' + more.pages : more.pages;
    show('scan');
  }

  /* ---------- sorting, and what was not mentioned ---------- */

  /** The text sorted by meaning, as rows; null when that is not possible now. source: 'voice' or 'scan' */
  async function sort(patientId, text, source) {
    var fields = {}, rows = {};
    try { fields = await API.organiseNotes(patientId, text, source); } catch (e) { console.warn('Could not sort the notes', e); }
    Object.keys(fields).forEach(function (key) { var t = AF.field(key) && toText(key, fields[key]); if (t) rows[key] = t; });
    return Object.keys(rows).length ? rows : null;
  }

  /** Sorts everything recorded so far, all together. False when that was not possible now; the words are kept either way. */
  async function organise(patientId) {
    if (!changed() && loaded.note) return true;
    var said = texts.voice, sheet = texts.scan, open = sheetIn(sheet);
    delete open.personal_details; delete open.paper_plan;             // stay in the clinic
    var got = await Promise.all([
      said.trim() && heard.text !== said ? sort(patientId, said, 'voice') : true,
      sheet.trim() && sorted.text !== sheet && Object.keys(open).length ? sort(patientId, sheetOut(open), 'scan') : true]);
    if (got[0] && got[0] !== true) heard = { text: said, rows: got[0] };
    // The box of a scan has headings already. Only what they do not cover is taken; without it the box is good as it is.
    if (got[1] && got[1] !== true) { delete got[1].doctor_notes; delete got[1].personal_details; sorted = { text: sheet, rows: got[1] }; }
    return !!got[0];
  }

  /** The answers of the paper form that are nowhere yet, by section. */
  function missing() {
    var rows = rowsNow();
    return AF.SECTIONS.map(function (s) {
      return { title: s.title, labels: s.fields.filter(function (f) {
        if (f.beside || f.away || f.type === 'flag' || rows[f.key] || have[f.key]) return false;
        return !((f.type === 'rom' || f.type === 'mmt') && (rows[f.key + '_normal'] || have[f.key + '_normal']));
      }).map(function (f) { return f.label; }) };
    }).filter(function (s) { return s.labels.length; });
  }

  function showMissing(sorted) {
    var el = $('an-missing'), left = sorted ? missing() : [], look = hardToRead(rowsNow());
    el.innerHTML = '<h3>' + (!sorted ? 'Your words are safe' : left.length ? 'A few more details about the patient' : 'Everything is covered') + '</h3>' +
      '<p>' + (!sorted ? 'They could not be compared with the form just now. You can still continue.' : left.length ? 'Add any of these if you like, or just continue.' : 'You can continue.') + '</p>' +
      (left.length ? '<ul>' + left.map(function (s) { var same = s.labels.length === 1 && s.title.indexOf(s.labels[0]) === 0;      // "Diagnosis" once is enough
        return '<li>' + (same ? '' : '<b>' + esc(s.title) + '</b>') + '<span>' + esc(s.labels.join(', ')) + '</span></li>'; }).join('') + '</ul>' : '') +
      (look.length ? '<p class="an-look">' + (look.length > 6 ? 'Some of the paper was hard to read, so please compare the text with it once.' : 'Hard to read on the paper, so please compare: ' + esc(look.map(function (k) { return AF.field(k).label; }).join(', ')) + '.') + '</p>' : '') +
      '<div class="an-go"><button type="button" class="btn btn-primary" data-an="save">Continue</button><button type="button" class="btn btn-outline" data-an="more">Add more</button></div>';
    el.hidden = false; $('an-proceed').disabled = true;
    el.focus({ preventScroll: true }); el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---------- used by the page ---------- */

  /** What to save. `note` is null when nothing is sorted yet; the recorded words are in `transcript` either way. */
  function read() {
    var rows = rowsNow(), any = Object.keys(rows).length > 0;
    if (!changed() && loaded.note) return { note: loaded.note, transcript: texts.voice };
    return { note: any ? { source: texts.scan.trim() && (mode === 'scan' || !texts.voice.trim()) ? 'scan' : 'voice', rows: rows, sheet: texts.scan, check: hardToRead(rows), paper: paper } : null,
      transcript: texts.voice };
  }
  function filled() { return !!texts[mode].trim(); }

  /** The sorted text of a saved assessment, to read in the patient's record. */
  function view(a) {
    var note = a && a.note;
    if (!note || !note.rows) return '';
    return AF.SECTIONS.map(function (s) {
      var rows = s.fields.filter(function (f) { return note.rows[f.key]; }).map(function (f) {
        return '<div class="vp-as-row"><div class="vp-field-lbl">' + esc(f.label) + '</div><div class="vp-field-val">' + esc(note.rows[f.key]) + '</div></div>'; }).join('');
      return rows ? '<div class="vp-as-sec">' + esc(s.title) + '</div>' + rows : '';
    }).join('') + (note.paper ? '<details class="an-words"><summary>Everything on the paper</summary><div>' + esc(note.paper) + '</div></details>' : '');
  }

  /** Answers of a form as text, for `load`. */
  function known(values) {
    var out = {};
    AF.FIELDS.forEach(function (f) { var t = toText(f.key, AF.value(values, f.key)); if (t) out[f.key] = t; });
    return out;
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('an-text').addEventListener('input', function () { texts[mode] = this.value; closeMissing(); grow(); count(); });
    $('an-missing').addEventListener('click', function (e) {
      var b = e.target.closest('[data-an]');
      if (!b) return;
      if (b.dataset.an === 'save') { saveAssessment(); return; }
      closeMissing();
      $('as-note').scrollIntoView({ behavior: 'smooth', block: 'center' });
      (mode === 'voice' ? $('inline-record-btn') : $('an-text')).focus({ preventScroll: true });
    });
  });

  window.AssessmentNote = { load: load, show: show, addWords: addWords, addSheet: addSheet, sort: sort, organise: organise, showMissing: showMissing,
    changed: changed, filled: filled, missingCharacters: missingCharacters, read: read, view: view, toText: toText, known: known };
})();
