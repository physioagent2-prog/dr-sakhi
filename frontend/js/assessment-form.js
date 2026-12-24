/* Dr. Sakhi: draws, reads and fills the assessment form from the list in js/assessment-fields.js.
 * Used for the Assess page, "Edit here" and the medical history in the patient's record, so they always match.
 *
 *   var form = AssessmentForm.create(element, { prefix, only });   only(field) leaves fields out
 *   form.read() -> { key: value }    form.fill(values)    form.clear()    form.hint(key, text)
 */
(function () {
  'use strict';
  var AF = window.AssessmentFields, OTHER = 'Other';

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function cell(cls, label, attrs) { return '<td class="af-' + cls + '"><input type="text" class="' + cls + '" aria-label="' + label + '" ' + (attrs || '') + '></td>'; }
  var REMOVE = '<td class="af-x"><button type="button" class="rom-delete-btn" data-af="remove" aria-label="Remove this row">×</button></td>';

  function romRow(joint) {
    var who = joint ? esc(joint) + ' ' : '';
    return '<tr class="' + (joint ? 'rom-fixed-row' : 'rom-custom-row') + '"' + (joint ? ' data-joint="' + esc(joint) + '"' : '') + '>' +
      (joint ? '<th scope="row" class="af-name">' + esc(joint) + '</th>' : cell('rom-joint-name', 'Joint and movement', 'placeholder="e.g. Shoulder flexion, right"')) +
      cell('rom-active', who + 'active', 'placeholder="Active" inputmode="text"') + cell('rom-passive', who + 'passive', 'placeholder="Passive"') +
      '<td class="af-rom-pain"><select class="rom-pain" aria-label="' + who + 'pain"><option value="">Pain</option>' + AF.ROM_PAIN.map(function (p) { return '<option>' + p + '</option>'; }).join('') + '</select></td>' +
      cell('rom-limit', who + 'limitation', 'placeholder="Limitation"') + (joint ? '<td class="af-x"></td>' : REMOVE) + '</tr>';
  }
  function mmtRow() {
    return '<tr class="mmt-row">' + cell('mmt-muscle', 'Muscle group', 'list="af-muscles" placeholder="Muscle group"') +
      cell('mmt-left', 'Left grade', 'list="af-grades" placeholder="Left"') + cell('mmt-right', 'Right grade', 'list="af-grades" placeholder="Right"') + cell('mmt-grade', 'Grade', 'list="af-grades" placeholder="Grade"') + REMOVE + '</tr>';
  }

  function control(f, prefix) {
    var id = prefix + f.key, body, group = true;
    var choice = function (type, value) { return '<label class="check-item-mini"><input type="' + type + '" name="' + id + '" value="' + esc(value) + '"> ' + esc(value) + '</label>'; };
    if (f.type === 'one' || f.type === 'many') {
      var type = f.type === 'one' ? 'radio' : 'checkbox';
      body = '<div class="af-opts">' + f.options.concat(f.none ? ['None'] : [], [OTHER]).map(function (o) { return choice(type, o); }).join('') + '</div>' +
        '<input type="text" class="reg-input af-other" id="' + id + '-other" placeholder="Write it here" aria-label="' + esc(f.label) + ', other" hidden>';
    } else if (f.type === 'score') {
      body = '<div class="af-score">' + Array.from({ length: 11 }, function (_, n) { return '<label class="check-item-mini"><input type="radio" name="' + id + '" value="' + n + '"><span>' + n + '</span></label>'; }).join('') + '</div>' +
        '<div class="af-ends"><span>No pain</span><span>Worst possible</span></div>';
    } else if (f.type === 'flag') {
      return '<div class="form-group af-flag" data-f="' + f.key + '"><label class="check-item-mini"><input type="checkbox" id="' + id + '"> ' + esc(f.label) + '</label></div>';
    } else if (f.type === 'rom' || f.type === 'mmt') {
      var rom = f.type === 'rom';
      body = '<table class="af-table af-' + f.type + '-table"><thead><tr>' + (rom ? ['Joint', 'Active', 'Passive', 'Pain', 'Limitation'] : ['Muscle group', 'Left', 'Right', 'Grade']).map(function (h) { return '<th scope="col">' + h + '</th>'; }).join('') + '<th></th></tr></thead><tbody' +
        (prefix === 'as-' && rom ? ' id="as-rom-tbody"' : '') + '></tbody></table><button type="button" class="add-row-btn" data-af="add-' + f.type + '">+ ' + (rom ? 'Add joint or movement' : 'Add muscle') + '</button>';
      return '<div class="form-group" data-f="' + f.key + '" role="group" aria-label="' + esc(f.label) + '">' + body + '</div>';
    } else {
      group = false;
      body = f.type === 'text' ? '<input type="text" class="reg-input" id="' + id + '" placeholder="' + esc(f.ph || '') + '">' : '<textarea class="reg-input" id="' + id + '" rows="2" placeholder="' + esc(f.ph || '') + '"></textarea>';
    }
    return '<div class="form-group" data-f="' + f.key + '"' + (group ? ' role="group" aria-label="' + esc(f.label) + '"' : '') + '>' +
      (group ? '<div class="af-label">' + esc(f.label) + '</div>' : '<label for="' + id + '">' + esc(f.label) + '</label>') + body + '<p class="af-hint" hidden></p></div>';
  }

  function sectionHtml(s, fields, prefix) {
    return '<section class="af-section" data-section="' + s.id + '"><h4 class="ds-as-h"><span data-ds-icon="' + s.icon + '" data-size="18"></span>' + esc(s.title) + '</h4>' +
      (s.note ? '<p class="af-note">' + esc(s.note) + '</p>' : '') + fields.map(function (f) { return control(f, prefix); }).join('') + '</section>';
  }

  // The lists of muscles and grades offered while typing
  function lists() {
    if (document.getElementById('af-muscles')) return;
    var box = document.createElement('div');
    box.innerHTML = [['af-muscles', AF.MUSCLES], ['af-grades', AF.GRADES]].map(function (l) { return '<datalist id="' + l[0] + '">' + l[1].map(function (o) { return '<option value="' + esc(o) + '">'; }).join('') + '</datalist>'; }).join('');
    document.body.appendChild(box);
  }

  function create(root, options) {
    var prefix = options.prefix, only = options.only || function () { return true; };
    var fields = AF.FIELDS.filter(only);
    var parts = AF.SECTIONS.map(function (s) { return { s: s, fields: s.fields.filter(only) }; }).filter(function (p) { return p.fields.length; });
    lists();
    if (options.plain) root.innerHTML = fields.map(function (f) { return control(f, prefix); }).join('');
    else [1, 2].forEach(function (side) {
      var html = parts.filter(function (p) { return p.s.side === side; }).map(function (p) { return sectionHtml(p.s, p.fields, prefix); }).join('');
      if (html) root.insertAdjacentHTML('beforeend', '<div class="af-col">' + html + '</div>');
    });
    if (window.DS) DS.hydrate(root);

    function row(key) { return root.querySelector('[data-f="' + key + '"]'); }
    function inputs(key) { return Array.from(row(key).querySelectorAll('input[type=radio], input[type=checkbox]')); }
    function syncOther(el) {
      var other = el.querySelector('.af-other'), on = other && el.querySelector('input[value="' + OTHER + '"]').checked;
      if (other) other.hidden = !on;
      return other;
    }
    function hint(key, text) {
      var p = row(key) && row(key).querySelector('.af-hint');
      if (p) { p.textContent = text || ''; p.hidden = !text; }
    }

    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-af]'), t = e.target;
      if (b) {
        if (b.dataset.af === 'remove') b.closest('tr').remove();
        else { var body = b.closest('[data-f]').querySelector('tbody'); body.insertAdjacentHTML('beforeend', b.dataset.af === 'add-rom' ? romRow() : mmtRow()); body.lastElementChild.querySelector('input').focus(); }
        return;
      }
      if (t.type !== 'radio') return;
      // Tapping the chosen answer again takes it back
      var g = t.closest('[data-f]');
      if (g.dataset.was === t.value) { t.checked = false; g.dataset.was = ''; } else g.dataset.was = t.value;
      syncOther(g);
    });
    root.addEventListener('change', function (e) {
      var t = e.target, g = t.closest('[data-f]');
      if (!g || !/^(radio|checkbox)$/.test(t.type)) return;
      // "None" and "Normal" cannot stand next to a finding
      if (t.type === 'checkbox' && t.checked) {
        var alone = /^(None|Normal)$/;
        inputs(g.dataset.f).forEach(function (i) { if (i !== t && (alone.test(t.value) || alone.test(i.value))) i.checked = false; });
      }
      var other = syncOther(g);
      if (other && !other.hidden && t.value === OTHER && t.checked) other.focus();
    });
    root.addEventListener('input', function (e) { var g = e.target.closest('[data-f]'); if (g) hint(g.dataset.f, ''); });

    function clear() {
      fields.forEach(function (f) {
        var el = row(f.key);
        hint(f.key, ''); el.dataset.was = '';
        if (f.type === 'rom' || f.type === 'mmt') { el.querySelector('tbody').innerHTML = f.type === 'rom' ? AF.JOINTS.map(romRow).join('') : mmtRow() + mmtRow(); return; }
        el.querySelectorAll('input, textarea').forEach(function (i) { if (/^(radio|checkbox)$/.test(i.type)) i.checked = false; else i.value = ''; });
        syncOther(el);
      });
    }

    function set(f, v) {
      var el = row(f.key);
      if (f.type === 'text' || f.type === 'area') { document.getElementById(prefix + f.key).value = AF.bare(Array.isArray(v) ? v.join(', ') : v); return; }
      if (f.type === 'flag') { document.getElementById(prefix + f.key).checked = v === true; return; }
      if (f.type === 'score') { var n = parseInt(v, 10); inputs(f.key).forEach(function (i) { i.checked = Number(i.value) === n; }); el.dataset.was = isNaN(n) ? '' : String(n); return; }
      if (f.type === 'one' || f.type === 'many') {
        var rest = [];
        (f.type === 'one' ? [v] : AF.list(v)).filter(Boolean).forEach(function (x) {
          var o = AF.option(f, x), i = o && inputs(f.key).filter(function (n) { return n.value === o; })[0];
          if (i) { i.checked = true; el.dataset.was = o; } else rest.push(AF.bare(x));
        });
        if (rest.length) {
          el.querySelector('input[value="' + OTHER + '"]').checked = true; el.dataset.was = f.type === 'one' ? OTHER : '';
          el.querySelector('.af-other').value = rest.join(', ');
        }
        syncOther(el); return;
      }
      var body = el.querySelector('tbody');
      if (f.type === 'rom') (typeof v === 'string' && v ? [{ joint: 'Other', limitation: v }] : AF.romRows(v)).forEach(function (r) {
        var tr = Array.from(body.querySelectorAll('.rom-fixed-row')).filter(function (x) { return x.dataset.joint.toLowerCase() === String(r.joint || '').toLowerCase() && !x.dataset.used; })[0];
        if (tr) tr.dataset.used = '1';
        else { body.insertAdjacentHTML('beforeend', romRow()); tr = body.lastElementChild; tr.querySelector('.rom-joint-name').value = r.joint || ''; }
        tr.querySelector('.rom-active').value = r.active || ''; tr.querySelector('.rom-passive').value = r.passive || '';
        tr.querySelector('.rom-pain').value = AF.ROM_PAIN.indexOf(r.pain) >= 0 ? r.pain : ''; tr.querySelector('.rom-limit').value = r.limitation || '';
      });
      else {
        var rows = AF.mmtRows(v);
        while (body.children.length < rows.length) body.insertAdjacentHTML('beforeend', mmtRow());
        rows.forEach(function (r, i) { ['muscle', 'left', 'right', 'grade'].forEach(function (k) { body.children[i].querySelector('.mmt-' + k).value = r[k] || ''; }); });
      }
    }
    /** Shows an assessment (or an object with some answers); everything it does not have is empty. */
    function fill(a) { clear(); fields.forEach(function (f) { var v = AF.value(a, f.key); if (v !== '') set(f, v); }); }

    function get(f) {
      var el = row(f.key), val = function (tr, cls) { var i = tr.querySelector('.' + cls); return i ? i.value.trim() : ''; };
      if (f.type === 'text' || f.type === 'area') return document.getElementById(prefix + f.key).value.trim();
      if (f.type === 'flag') return document.getElementById(prefix + f.key).checked;
      if (f.type === 'rom') return Array.from(el.querySelectorAll('tbody tr')).map(function (tr) {
        return { joint: tr.dataset.joint || val(tr, 'rom-joint-name') || 'Other', active: val(tr, 'rom-active'), passive: val(tr, 'rom-passive'), pain: val(tr, 'rom-pain'), limitation: val(tr, 'rom-limit') };
      }).filter(function (r) { return r.active || r.passive || r.pain || r.limitation; });
      if (f.type === 'mmt') return AF.mmtRows(Array.from(el.querySelectorAll('tbody tr')).map(function (tr) { return { muscle: val(tr, 'mmt-muscle'), left: val(tr, 'mmt-left'), right: val(tr, 'mmt-right'), grade: val(tr, 'mmt-grade') }; }));
      var on = inputs(f.key).filter(function (i) { return i.checked; }).map(function (i) { return i.value; });
      if (f.type === 'score') return on.length ? Number(on[0]) : '';
      var typed = el.querySelector('.af-other').value.trim();
      on = on.map(function (v) { return v === OTHER ? (typed ? 'Other: ' + typed : '') : v; }).filter(Boolean);
      return f.type === 'one' ? on[0] || '' : on;
    }
    function read() { var out = {}; fields.forEach(function (f) { out[f.key] = get(f); }); return out; }

    clear();
    return { read: read, fill: fill, clear: clear, hint: hint, root: root };
  }

  function empty(v) { return v === '' || v == null || v === false || (Array.isArray(v) && !v.length); }

  /** Adds answers to a form without losing any: lists and texts grow, a single answer already given stays.
   *  Returns the new answers with the names of the fields that were filled, and of those that were kept as they were. */
  function merge(have, add) {
    var out = Object.assign({}, have), filled = [], kept = [];
    AF.FIELDS.forEach(function (f) {
      var was = have[f.key], now = add[f.key];
      if (empty(now)) return;
      if (empty(was)) { out[f.key] = now; filled.push(f.label); return; }
      if (AF.text(f, was).toLowerCase() === AF.text(f, now).toLowerCase()) return;
      if (f.single) { kept.push(f.label); return; }
      if (f.type === 'text' || f.type === 'area') {
        if (was.toLowerCase().indexOf(String(now).toLowerCase()) >= 0) return;
        out[f.key] = was + (f.type === 'area' ? '\n' : ', ') + now;
      } else if (f.type === 'many') out[f.key] = was.filter(function (x) { return x !== 'None' && x !== 'Normal'; }).concat(AF.list(now).filter(function (x) { return was.indexOf(x) < 0; }));
      else if (f.type === 'rom' || f.type === 'mmt') {
        var name = f.type === 'rom' ? 'joint' : 'muscle', id = function (r) { return String(r[name]).toLowerCase(); }, had = was.map(id);
        var fresh = now.filter(function (r) { return had.indexOf(id(r)) < 0; });
        if (fresh.length < now.length) kept.push(f.label);
        if (!fresh.length) return;
        out[f.key] = was.concat(fresh);
      } else { kept.push(f.label); return; }
      filled.push(f.label);
    });
    return { values: out, filled: filled, kept: kept };
  }

  /** An assessment to read: only what was recorded, under its section titles. */
  function view(a) {
    var table = function (heads, rows) { return '<table class="vp-as-rom"><tr>' + heads.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c || '-') + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>'; };
    return AF.SECTIONS.map(function (s) {
      var rows = s.fields.filter(function (f) { return !f.patient; }).map(function (f) {
        var v = AF.value(a, f.key), html;
        if (f.type === 'rom' && Array.isArray(v)) { v = AF.romRows(v); html = v.length && table(['Joint', 'Active', 'Passive', 'Pain', 'Limitation'], v.map(function (r) { return [r.joint, r.active, r.passive, r.pain === 'Not noted' ? '' : r.pain, r.limitation]; })); }
        else if (f.type === 'mmt' && Array.isArray(v)) { v = AF.mmtRows(v); html = v.length && table(['Muscle group', 'Left', 'Right', 'Grade'], v.map(function (r) { return [r.muscle, r.left, r.right, r.grade]; })); }
        else html = esc(AF.text(f, v));
        return html ? '<div class="vp-as-row"><div class="vp-field-lbl">' + esc(f.label) + '</div><div class="vp-field-val">' + html + '</div></div>' : '';
      }).join('');
      return rows ? '<div class="vp-as-sec">' + esc(s.title) + '</div>' + rows : '';
    }).join('');
  }

  window.AssessmentForm = { create: create, merge: merge, view: view };
})();
