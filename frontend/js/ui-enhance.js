/* Move Better screen enhancements: greeting, animated stats, the week chart and other
   presentation-only touches. Reads data the screens already loaded; makes no API calls
   and changes no feature. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function ready(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }

  function firstName() {
    var u = window.currentUser || {};
    var n = (u.full_name || '').trim();
    if (!n) return '';
    var dr = /^dr\.?\s+/i.test(n);
    var parts = n.replace(/^dr\.?\s+/i, '').split(/\s+/);
    return dr ? 'Dr. ' + parts[parts.length > 1 ? parts.length - 1 : 0] : parts[0];
  }


  /* ---------- Patient profile: recovery journey strip ----------
     Built only from what the profile already loaded (appointments + saved assessments).
     The plan step opens the existing Treatment Plan screen for the latest completed assessment. */
  function journey(data) {
    var body = document.querySelector('#view-panel .view-panel-body'); if (!body || !data || !data.patient) return;
    var box = document.getElementById('ds-journey');
    if (!box) { box = document.createElement('div'); box.id = 'ds-journey'; box.className = 'ds-journey'; body.insertBefore(box, body.firstChild); }
    var p = data.patient, appts = (data.appointments || []).filter(function (a) { return a.status !== 'Cancelled'; });
    var done = appts.filter(function (a) { return a.status === 'Completed'; }).length;
    var as = [];
    try { as = (typeof vpAssessments !== 'undefined' && vpAssessments) || []; } catch (e) { as = []; }  // eslint-disable-line no-undef
    var loading = box.dataset.pid !== p.id || box.dataset.ready !== '1';
    var completed = as.filter(function (a) { return a.status !== 'draft'; });
    var drafts = as.length - completed.length;
    var latest = completed.length ? completed.reduce(function (m, a) { return (a.session_number || 0) > (m.session_number || 0) ? a : m; }, completed[0]) : null;
    var I = window.DS ? DS.icon : function () { return ''; }, E = window.DS ? DS.esc : String;
    var can = function (k) { return !window.Access || window.Access.can(k); };
    var planned = appts.some(function (a) { return a.plan_id; });
    var steps = [
      { ic: 'user-plus', t: 'Registered', s: p.created_at ? new Date(p.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '', on: true },
      { ic: 'calendar-days', t: 'Sessions', s: appts.length ? appts.length + ' booked' + (done ? ' · ' + done + ' done' : '') : 'None yet', on: appts.length > 0 },
      { ic: 'clipboard-check', t: 'Assessment', s: loading && !as.length ? '…' : completed.length ? completed.length + ' completed' + (drafts ? ' · ' + drafts + ' draft' : '') : drafts ? drafts + ' draft' : 'Not yet', on: completed.length > 0, warn: !completed.length && drafts > 0 },
      { ic: 'sparkles', t: 'Treatment plan', s: planned ? 'Started' : latest ? 'Ready to plan' : 'After assessment', on: planned, cta: !!latest && !planned }
    ].filter(function (st) { return (st.t !== 'Assessment' || can('assessments.view')) && (st.t !== 'Treatment plan' || can('plans.view')); });
    box.innerHTML = '<div class="ds-journey-h">' + I('route', 16) + 'Recovery journey</div><ol class="ds-journey-steps">' + steps.map(function (st, i) {
      return '<li class="' + (st.on ? 'on' : '') + (st.warn ? ' warn' : '') + (st.cta ? ' cta' : '') + '"><span class="dot">' + I(st.on ? 'check' : st.ic, 15) + '</span><b>' + E(st.t) + '</b><small>' + E(st.s) + '</small></li>';
    }).join('') + '</ol>' +
      (latest && can('plans.view') ? '<button type="button" class="ds-btn ds-btn-soft ds-journey-cta" data-pid="' + E(p.id) + '" data-sn="' + (latest.session_number || 1) + '">' + I('sparkles', 16) + 'Open treatment plan (session ' + (latest.session_number || 1) + ')</button>' : '');
    box.dataset.pid = p.id;
    var cta = box.querySelector('.ds-journey-cta');
    if (cta) cta.onclick = function () {
      var pid = cta.dataset.pid, sn = parseInt(cta.dataset.sn, 10) || 1;
      if (typeof closeViewPanel === 'function') closeViewPanel();  // eslint-disable-line no-undef
      if (typeof openTreatmentPlanFromAssessment === 'function') openTreatmentPlanFromAssessment(pid, sn);  // eslint-disable-line no-undef
    };
  }
  var lastProfile = null;
  function hookPatientPanel() {
    if (typeof window.renderPatientView === 'function' && !window.renderPatientView.__ds) {
      var origView = window.renderPatientView;
      window.renderPatientView = function (data) {
        var r = origView.apply(this, arguments);
        lastProfile = data;
        var box = document.getElementById('ds-journey'); if (box) box.dataset.ready = '0';
        journey(data);
        return r;
      };
      window.renderPatientView.__ds = true;
    }
    if (typeof window.renderPatientAssessments === 'function' && !window.renderPatientAssessments.__ds) {
      var origAs = window.renderPatientAssessments;
      window.renderPatientAssessments = async function () {
        var r = await origAs.apply(this, arguments);
        var box = document.getElementById('ds-journey'); if (box) box.dataset.ready = '1';
        if (lastProfile) journey(lastProfile);
        return r;
      };
      window.renderPatientAssessments.__ds = true;
    }
  }


  /* ---------- Admin: staff list (same data the Team screen shows) ---------- */
  async function loadAdminStaff() {
    var box = document.getElementById('admin-user-list'); if (!box || typeof API === 'undefined' || !API.getStaff) return;
    box.innerHTML = DS.skeleton(2, 'card');
    try {
      var res = await API.getStaff();
      var rows = (res.members || []).map(function (m) {
        var n = m.full_name || m.email || '';
        var ini = n.replace(/^dr\.?\s*/i, '').split(/\s+/).map(function (w) { return w[0] || ''; }).join('').slice(0, 2).toUpperCase();
        return '<div class="ds-staff-row"><span class="ds-staff-av">' + DS.esc(ini) + '</span><span class="ds-staff-t"><b>' + DS.esc(n) + (m.you ? ' <em>You</em>' : '') +
          '</b><small>' + DS.esc(m.email || '') + '</small></span><span class="ds-pill ' + (m.role === 'owner' || m.role === 'admin' ? 'ok' : 'info') + '">' + DS.esc(m.designation_label) + '</span></div>';
      }).concat((res.invites || []).map(function (i) {
        return '<div class="ds-staff-row"><span class="ds-staff-av inv">' + DS.icon('user-plus', 16) + '</span><span class="ds-staff-t"><b>' + DS.esc(i.full_name || i.email) +
          '</b><small>Invited · waiting for them to sign in</small></span><span class="ds-pill warn">' + DS.esc(i.designation_label) + '</span></div>';
      }));
      box.innerHTML = rows.join('') || DS.empty({ icon: 'users', title: 'No team members yet', text: 'Invite a colleague from Team.' });
    } catch (e) {
      box.innerHTML = DS.empty({ icon: 'triangle-alert', title: 'Could not load the team', text: (e && e.message) || 'Please try again.' });
    }
  }
  function hookAdmin() {
    if (typeof window.show !== 'function' || window.show.__dsAdmin) return;
    var orig = window.show;
    window.show = function (id) { var r = orig.apply(this, arguments); if (id === 'admin') loadAdminStaff(); return r; };
    window.show.__dsAdmin = true;
  }

  /* ---------- Dashboard hero ---------- */
  function paintHero() {
    var d = new Date(), h = d.getHours();
    var hi = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    var name = firstName();
    var el = $('#ds-hero-hi'); if (el) el.textContent = hi + (name ? ', ' + name : '');
    var dt = $('#ds-hero-date');
    if (dt) dt.textContent = d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  }

  /* ---------- Animated stat numbers (count up once when real numbers arrive) ---------- */
  function watchStats() {
    ['stat-patients', 'stat-pending', 'stat-appointments', 'stat-sessions'].forEach(function (id) {
      var el = document.getElementById(id); if (!el || !window.DS) return;
      var busy = false, last = el.textContent;
      new MutationObserver(function () {
        if (busy) return;
        var v = el.textContent.trim();
        if (v === last || !/^\d+$/.test(v)) { last = v; return; }
        last = v; busy = true;
        el.closest('.ds-kpi') && el.closest('.ds-kpi').classList.add('ds-loaded');
        DS.countUp(el, v, 650);
        setTimeout(function () { busy = false; last = el.textContent; }, 800);
      }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }

  /* ---------- Sessions this week (single series bar chart) ---------- */
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function drawWeek() {
    var box = document.getElementById('ds-week-chart'); if (!box) return;
    var list = null;
    try { list = typeof schedAllAppointments !== 'undefined' ? schedAllAppointments : null; } catch (e) { list = null; }  // eslint-disable-line no-undef
    if (!Array.isArray(list)) { box.innerHTML = window.DS ? DS.skeleton(3) : ''; return; }
    var now = new Date(), mon = new Date(now); mon.setHours(0, 0, 0, 0);
    mon.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    var days = [], todayKey = ymd(now);
    for (var i = 0; i < 7; i++) {
      var d = new Date(mon); d.setDate(mon.getDate() + i);
      days.push({ key: ymd(d), label: d.toLocaleDateString(undefined, { weekday: 'short' }), full: d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }), n: 0 });
    }
    list.forEach(function (a) {
      if ((a.status || '') === 'Cancelled') return;
      var k = String(a.date || '').substring(0, 10);
      days.forEach(function (d) { if (d.key === k) d.n++; });
    });
    var max = Math.max(1, Math.max.apply(null, days.map(function (d) { return d.n; })));
    var total = days.reduce(function (s, d) { return s + d.n; }, 0);
    var W = 308, H = 150, base = 120, top = 18, bw = 22, gap = (W - 7 * bw) / 7;
    var bars = days.map(function (d, i) {
      var x = gap / 2 + i * (bw + gap), h = d.n ? Math.max(6, (base - top) * d.n / max) : 0, y = base - h;
      var today = d.key === todayKey, r = Math.min(4, h / 2);
      var path = h ? 'M' + x + ' ' + base + ' V' + (y + r) + ' Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + ' H' + (x + bw - r) + ' Q' + (x + bw) + ' ' + y + ' ' + (x + bw) + ' ' + (y + r) + ' V' + base + ' Z' : '';
      var tip = d.full + ': ' + d.n + (d.n === 1 ? ' session' : ' sessions');
      return '<g class="ds-bar' + (today ? ' today' : '') + '" tabindex="0" role="img" aria-label="' + tip + '" data-tip="' + tip + '">' +
        '<rect x="' + (x - gap / 2) + '" y="0" width="' + (bw + gap) + '" height="' + (base + 24) + '" fill="transparent"/>' +
        (h ? '<path d="' + path + '" class="ds-bar-fill" style="animation-delay:' + (i * 40) + 'ms"/>' : '<rect x="' + x + '" y="' + (base - 2) + '" width="' + bw + '" height="2" rx="1" class="ds-bar-zero"/>') +
        (d.n ? '<text x="' + (x + bw / 2) + '" y="' + (y - 6) + '" text-anchor="middle" class="ds-bar-val">' + d.n + '</text>' : '') +
        '<text x="' + (x + bw / 2) + '" y="' + (base + 18) + '" text-anchor="middle" class="ds-bar-lbl">' + d.label + '</text></g>';
    }).join('');
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ds-week-svg" aria-label="Sessions booked per day this week">' +
      '<line x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '" class="ds-axis"/>' + bars + '</svg>' +
      '<table class="ds-sr"><caption>Sessions this week</caption><tr>' + days.map(function (d) { return '<th>' + d.label + '</th>'; }).join('') + '</tr><tr>' +
      days.map(function (d) { return '<td>' + d.n + '</td>'; }).join('') + '</tr></table>';
    var sub = document.getElementById('ds-week-sub');
    if (sub) sub.textContent = total ? total + (total === 1 ? ' session' : ' sessions') + ' booked this week. Today is highlighted.' : 'No sessions booked this week yet.';
  }

  function watchBoard() {
    var list = document.getElementById('appointments-board-list'); if (!list) return;
    new MutationObserver(function () { drawWeek(); }).observe(list, { childList: true });
    var pend = document.getElementById('pending-patients-list');
    if (pend && !pend.children.length && window.DS) pend.innerHTML = DS.skeleton(2, 'card');
    if (!list.children.length && window.DS) list.innerHTML = DS.skeleton(3, 'card');
    drawWeek();
  }

  ready(function () {
    paintHero(); watchStats(); watchBoard(); hookPatientPanel(); hookAdmin();
    // greet by name once the signed-in user is known
    var app = document.getElementById('app-section');
    if (app) new MutationObserver(paintHero).observe(app, { attributes: true, attributeFilter: ['style'] });
    setInterval(paintHero, 60000);
  });
  window.DSEnhance = { drawWeek: drawWeek, paintHero: paintHero };
})();
