/* Dr. Sakhi: the notes made from a recording or a scanned sheet.
 *
 * The same sections and headings as the assessment form (js/assessment-fields.js), as plain text the doctor can tap and
 * change. The form itself is never filled from a recording or a scan. What was not said or not found is marked as
 * pending; the doctor adds it, or taps "Not needed" for that section. Saved with the assessment as `note`:
 *   { source: 'voice' | 'scan', rows: { field key: text }, check: [keys to compare with the paper], skip: [section ids], paper: every line read from the pages }
 * A section's own note is the row "note_<section id>". The words of a recording are saved next to it as `transcript`.
 * backend/app/treatment/context.py (with_note) reads the same shape for the AI plan.
 */
(function () {
  'use strict';
  var AF = window.AssessmentFields;
  var N = null;            // the note on the page, as it is saved
  var raw = '';            // every word of the recordings
  var have = {};           // answers that are already in the form or the patient's record, as text
  var paper = {};          // key -> { blob, height, at, why }: the strip of the scanned page, until the page is left
  var editing = '';        // the row that is open
  var alerts = '';

  function esc(v) { return window.DS.esc(String(v == null ? '' : v)); }
  function icon(n, s) { return window.DS.icon(n, s || 16); }
  function box() { return document.getElementById('as-note-body'); }
  function flat(v) { return ' ' + String(v).toLowerCase().replace(/\s+/g, ' ').trim() + ' '; }
  function empty() { return { source: '', rows: {}, check: [], skip: [], paper: '' }; }
  function without(list, x) { return list.filter(function (y) { return y !== x; }); }

  /** A form answer as the text of a row: a table gets one line per joint or muscle. */
  function toText(key, value) {
    var f = AF.field(key), t = AF.text(f, value);
    return f.type === 'flag' ? (t ? f.label : '') : f.type === 'rom' || f.type === 'mmt' ? t.replace(/; /g, '\n') : t;
  }
  function noteKey(s) { return s.id === 'reports' ? 'doctor_notes' : 'note_' + s.id; }
  function rowsOf(s) {
    var rows = s.fields.map(function (f) { return { key: f.key, label: f.label, field: f }; });
    return s.id === 'reports' ? rows : rows.concat({ key: noteKey(s), label: 'Note' });
  }
  function labelOf(key) { var f = AF.field(key); return f ? f.label : 'Note'; }

  /** The answers of the paper form that a section still misses. `known` has what the form or the record already holds. */
  function pending(s, note, known) {
    if (note.skip.indexOf(s.id) >= 0) return [];
    return s.fields.filter(function (f) {
      if (f.beside || f.type === 'flag' || note.rows[f.key] || known[f.key]) return false;
      return !((f.type === 'rom' || f.type === 'mmt') && (note.rows[f.key + '_normal'] || known[f.key + '_normal']));
    });
  }

  /* ---------- drawing ---------- */

  function editor(key) {
    var f = AF.field(key), p = paper[key], options = !f ? [] : f.type === 'score' ? Array.from({ length: 11 }, function (_, n) { return n + '/10'; })
      : f.options ? f.options.concat(f.none ? ['None'] : []) : [];
    return '<div class="an-edit" data-key="' + key + '"><label for="an-text">' + esc(labelOf(key)) + '</label>' +
      (p && p.at.length ? '<canvas class="an-strip" role="img" aria-label="This part of the paper"></canvas>' : '') + (p && p.why ? '<p class="an-why">' + esc(p.why) + '</p>' : '') +
      (options.length ? '<div class="an-options">' + options.map(function (o) { return '<button type="button" data-an="option" data-v="' + esc(o) + '">' + esc(o) + '</button>'; }).join('') + '</div>' : '') +
      '<textarea id="an-text" class="reg-input" rows="' + Math.min(8, Math.max(2, String(N.rows[key] || '').split('\n').length)) + '" placeholder="' + esc((f && f.ph) || 'Write here') + '">' + esc(N.rows[key] || '') + '</textarea>' +
      '<button type="button" class="btn btn-primary an-done" data-an="done">Done</button></div>';
  }

  function savedRow(r) { return '<div class="an-row saved"><span class="an-label">' + esc(r.label) + '</span><span class="an-text">' + esc(have[r.key]) + '</span><small>Already saved</small></div>'; }

  function section(s) {
    var open = pending(s, N, have), skipped = N.skip.indexOf(s.id) >= 0, own = noteKey(s), any = false;
    var rows = rowsOf(s).map(function (r) {
      if (editing === r.key) { any = true; return editor(r.key); }
      var text = N.rows[r.key];
      if (text) {
        any = true;
        var unsure = N.check.indexOf(r.key) >= 0;
        // The record's own history stays in sight next to what was said now
        var saved = r.field && r.field.patient && have[r.key] && flat(text).indexOf(flat(have[r.key])) < 0 ? savedRow(r) : '';
        return saved + '<button type="button" class="an-row' + (unsure ? ' check' : '') + '" data-an="edit" data-key="' + r.key + '"><span class="an-label">' + esc(r.label) + (unsure ? ' <em>' + icon('triangle-alert', 13) + 'Check</em>' : '') +
          '</span><span class="an-text">' + esc(text) + '</span>' + icon('pencil', 15) + '</button>';
      }
      if (have[r.key]) { any = true; return savedRow(r); }
      return '';
    }).join('');
    var state = open.length ? '<span class="an-state wait">' + icon('triangle-alert', 14) + open.length + ' pending</span>' : skipped ? '<span class="an-state">Not needed</span>' : any ? '<span class="an-state ok">' + icon('check', 14) + 'Done</span>' : '';
    return '<section class="an-section" data-section="' + s.id + '"><h4 class="ds-as-h"><span>' + icon(s.icon, 18) + '</span>' + esc(s.title) + state + '</h4>' + rows +
      (open.length ? '<div class="an-pending" role="group" aria-label="Pending in ' + esc(s.title) + '">' + open.filter(function (f) { return f.key !== editing; }).map(function (f) {
        return '<button type="button" data-an="edit" data-key="' + f.key + '">' + icon('triangle-alert', 14) + esc(f.label) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="an-foot">' + (N.rows[own] || editing === own ? '' : '<button type="button" data-an="edit" data-key="' + own + '">' + icon('plus', 15) + 'Add note</button>') +
      (open.length ? '<button type="button" data-an="skip">Not needed</button>' : skipped ? '<button type="button" data-an="unskip">Undo</button>' : '') + '</div></section>';
  }

  function draw() {
    var el = box();
    if (!el) return;
    if (!N) { el.innerHTML = raw ? words(true) : ''; return; }
    var left = AF.SECTIONS.reduce(function (n, s) { return n + pending(s, N, have).length; }, 0);
    el.innerHTML = alerts + '<p class="an-sum">' + (left ? icon('triangle-alert', 16) + '<b>' + left + ' pending.</b> Tap to add, or tap Not needed.' : icon('circle-check', 16) + '<b>Nothing pending.</b>') + '</p>' +
      '<div class="an-grid">' + [1, 2].map(function (side) { return '<div class="af-col">' + AF.SECTIONS.filter(function (s) { return s.side === side; }).map(section).join('') + '</div>'; }).join('') + '</div>' + words(false);
    var strip = el.querySelector('.an-strip');
    if (strip) drawStrip(strip, paper[editing]);
  }
  // Everything, word for word, so nothing is lost when it is sorted
  function fold(title, text, open) { return text ? '<details class="an-words"' + (open ? ' open' : '') + '><summary>' + title + '</summary><div>' + esc(text) + '</div></details>' : ''; }
  function words(open) { return fold('Everything that was said', raw, open) + fold('Everything on the paper', N && N.paper); }

  // The part of the scanned page a row came from.
  function drawStrip(canvas, p) {
    createImageBitmap(p.blob).then(function (img) {
      var k = img.height / p.height, ys = p.at;
      var top = Math.max(0, Math.min.apply(null, ys.map(function (l) { return l.y - l.h * 0.9; })) * k), bottom = Math.min(img.height, Math.max.apply(null, ys.map(function (l) { return l.y + l.h * 0.9; })) * k);
      canvas.width = Math.min(1400, img.width); canvas.height = Math.max(1, Math.round((bottom - top) * canvas.width / img.width));
      canvas.getContext('2d').drawImage(img, 0, top, img.width, bottom - top, 0, 0, canvas.width, canvas.height);
      img.close();
    }).catch(function () { canvas.remove(); });
  }

  /* ---------- changing ---------- */

  function setRow(key, text) {
    if (text.trim()) N.rows[key] = text.trim(); else delete N.rows[key];
    N.check = without(N.check, key);
  }
  function onClick(e) {
    var b = e.target.closest('[data-an]');
    if (!b || !N) return;
    var text = document.getElementById('an-text'), s = b.closest('[data-section]').dataset.section;
    switch (b.dataset.an) {
      case 'edit': editing = b.dataset.key; draw(); document.getElementById('an-text').focus(); return;
      case 'done': setRow(editing, text.value); editing = ''; break;
      case 'skip': N.skip = without(N.skip, s).concat(s); break;
      case 'unskip': N.skip = without(N.skip, s); break;
      case 'option':
        var f = AF.field(editing), v = b.dataset.v, alone = /^(None|Normal)$/;
        var now = f.type === 'many' ? text.value.split(/,\s*/).filter(Boolean) : [];
        now = now.indexOf(v) >= 0 ? without(now, v) : (alone.test(v) ? [] : now.filter(function (x) { return !alone.test(x); })).concat(v);
        text.value = now.join(', ');
        setRow(editing, text.value); return;
    }
    draw();
  }
  function onInput(e) { if (e.target.id === 'an-text' && N) setRow(editing, e.target.value); }      // so Save never misses an open row

  /* ---------- used by the page ---------- */

  /** Shows a saved assessment's note, or nothing. `known`: what the form and the patient's record hold. */
  function load(a, known) {
    var saved = a && a.note;
    N = saved && saved.rows ? { source: saved.source || 'voice', rows: Object.assign({}, saved.rows), check: (saved.check || []).slice(), skip: (saved.skip || []).slice(), paper: saved.paper || '' } : null;
    raw = (a && a.transcript) || ''; have = known || {}; paper = {}; editing = ''; alerts = '';
    draw();
  }
  /** Adds what was heard or read. Nothing that is already there is replaced: a different answer goes on the next line.
   *  add: { source, rows, check, paper: strips of the page, pages: all text on the paper, words: all that was said, alerts } */
  function add(more) {
    if (!N) N = empty();
    N.source = more.source;
    Object.keys(more.rows).forEach(function (key) {
      var now = String(more.rows[key] || '').trim(), was = N.rows[key] || '';
      if (!now || flat(was).indexOf(flat(now)) >= 0) return;          // whole words: "0/10" is not part of "10/10"
      N.rows[key] = was ? was + '\n' + now : now;
    });
    (more.check || []).forEach(function (key) { if (N.rows[key] && N.check.indexOf(key) < 0) N.check.push(key); });
    Object.assign(paper, more.paper || {});
    if (more.pages) N.paper = N.paper ? N.paper + '\n\n' + more.pages : more.pages;
    if (more.words) raw = raw ? raw + '\n\n' + more.words : more.words;
    alerts = more.alerts || ''; editing = '';
    draw();
  }
  /** What to save, or null when there are no notes. */
  function read() { return N ? { note: { source: N.source, rows: Object.assign({}, N.rows), check: N.check.slice(), skip: N.skip.slice(), paper: N.paper }, transcript: raw } : { note: null, transcript: raw }; }

  /** The note of a saved assessment, to read in the patient's record. */
  function view(a) {
    var note = a && a.note;
    if (!note || !note.rows) return '';
    note = { rows: note.rows, skip: note.skip || [] };
    var known = known_(a);
    return AF.SECTIONS.map(function (s) {
      var rows = rowsOf(s).filter(function (r) { return note.rows[r.key]; }).map(function (r) {
        return '<div class="vp-as-row"><div class="vp-field-lbl">' + esc(r.label) + '</div><div class="vp-field-val">' + esc(note.rows[r.key]) + '</div></div>'; }).join('');
      var open = pending(s, note, known).filter(function (f) { return !f.patient; }).map(function (f) { return f.label; });
      return rows || open.length ? '<div class="vp-as-sec">' + esc(s.title) + '</div>' + rows + (open.length ? '<p class="an-left">' + icon('triangle-alert', 14) + '<span>Pending: ' + esc(open.join(', ')) + '</span></p>' : '') : '';
    }).join('') + fold('Everything on the paper', a.note.paper);
  }
  /** Every answer of a form (or a saved assessment) that is not empty, as text. */
  function known_(a) {
    var out = {};
    AF.FIELDS.forEach(function (f) { var t = toText(f.key, AF.value(a, f.key)); if (t) out[f.key] = t; });
    return out;
  }

  document.addEventListener('DOMContentLoaded', function () { box().addEventListener('click', onClick); box().addEventListener('input', onInput); });
  window.AssessmentNote = { load: load, add: add, read: read, view: view, toText: toText, known: known_ };
})();
