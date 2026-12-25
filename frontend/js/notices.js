/* The bell in the header: news, updates that still have to be written, and questions with their answers. One place for doctors and
 * staff (backend/app/routes/notices.py, recovery.py). Asking for news is one tiny request a minute while the app is on the screen. */
(function () {
  'use strict';
  const { E, I, when } = window.Page, can = (...k) => window.Access.can(...k);
  const ICON = { concern: 'triangle-alert', question: 'circle-help', feedback: 'message-square-text', instruction: 'clipboard-list', observation: 'stethoscope', reassessment: 'refresh-cw',
    reply: 'message-square-text', reviewed: 'circle-check', done: 'circle-check', assigned: 'user-plus', patient_feedback: 'star' };
  let unread = 0, due = 0, bell = null, page = null, tab = 'news';

  function draw() {
    const header = document.querySelector('#app-section .header'), help = document.getElementById('a-help');
    if (!bell && header && help) {
      bell = document.createElement('button'); bell.id = 'a-bell'; bell.type = 'button'; bell.innerHTML = I('bell', 20) + '<i hidden></i>';
      bell.addEventListener('click', () => open()); header.insertBefore(bell, help);
    }
    if (!bell) return;
    const n = unread + due, dot = bell.querySelector('i');
    dot.hidden = !n; dot.textContent = n > 99 ? '99+' : n;
    bell.setAttribute('aria-label', n ? `Notifications, ${n} to look at` : 'Notifications');
  }

  /** What is new. The answer also carries the number of the last change of access (js/access.js). */
  async function look() {
    if (!window.currentUser) return;
    const uid = window.currentUser.id;
    try {
      const s = await API._fetch('/notifications/summary', 'GET');
      if (!window.currentUser || window.currentUser.id !== uid) return;
      if (s.unread > unread && page && page.open && tab === 'news') load();
      unread = s.unread;
    } catch (_) { /* offline: the next look comes in a minute */ }
    draw();
  }
  /** The updates still to be written change with the appointments, so they are counted when the dashboard is loaded. */
  async function countDue() {
    if (!window.currentUser || !can('recovery.submit')) { due = 0; draw(); return; }
    try { due = (await API._fetch('/recovery/due', 'GET')).length; } catch (_) { /* as above */ }
    draw();
  }

  async function open(on) {
    tab = on || (due && !unread ? 'write' : 'news');
    page = window.Page.open({ title: 'Notifications', sub: 'News, updates to write, and questions', cls: 'nt-page', act: {
      ...window.Recovery.actions(() => load()), load, tab: b => { tab = b.dataset.id; load(); }, go,
      new: async () => { if (await window.Recovery.note({})) load(); },
      everyone: b => { everyone = b.value === 'all'; load(); },
    }, onClose: () => { look(); countDue(); } });
    page.el.page = page;
    await load();
  }
  let everyone = false, list = [];

  async function load() {
    const p = page, now = tab, treats = can('recovery.view');
    p.tabs([['news', 'News', unread], ...(can('recovery.submit') ? [['write', 'To write', due]] : []), ...(treats ? [['notes', 'Questions and notes', 0]] : [])], now);
    if (!p.body.children.length || p.shown !== now) p.wait();
    let d;
    try { d = await API._fetch(now === 'news' ? '/notifications' : now === 'write' ? '/recovery/due' + (everyone ? '?everyone=true' : '') : '/recovery/notes', 'GET'); }
    catch (e) { if (p.open) p.fail(e, 'load'); return; }
    if (!p.open || now !== tab) return;
    p.shown = now;
    if (now === 'news') {
      list = d;
      p.body.innerHTML = d.length ? `<div class="nt-list">${d.map((n, i) => `<button type="button" class="nt-row ${n.new ? 'new' : ''} ${n.urgent ? 'urgent' : ''}" data-act="go" data-i="${i}"><span class="rc-ni">${I(ICON[n.kind] || 'bell', 17)}</span>
        <span><b>${E(n.title)}</b>${n.text ? `<span class="nt-t">${E(n.text)}</span>` : ''}<small>${n.new ? '<em>New</em>' : ''}${E(when(n.at))}</small></span>${I('chevron-right', 17)}</button>`).join('')}</div>`
        : window.DS.empty({ icon: 'bell', title: 'Nothing new', text: 'Questions, answers, concerns about a patient and patient feedback appear here.' });
      if (unread && d.length) { unread = (await API._fetch('/notifications/seen', 'POST', { last: d[0].id }).catch(() => ({ unread }))).unread; draw(); if (p.open && tab === 'news') p.tabs([['news', 'News', unread], ...(can('recovery.submit') ? [['write', 'To write', due]] : []), ...(treats ? [['notes', 'Questions and notes', 0]] : [])], now); }
    } else if (now === 'write') {
      if (!everyone) { due = d.length; draw(); }
      p.body.innerHTML = `${can('monitoring.recovery') ? `<label class="pg-f nt-who"><span>Show</span><select data-change="everyone"><option value="">My sessions</option><option value="all" ${everyone ? 'selected' : ''}>Sessions of everyone</option></select></label>` : ''}
        <div class="nt-list">${d.map(s => `<div class="nt-row ${s.late ? 'urgent' : ''}"><span class="rc-ni">${I('pencil', 17)}</span><span><b>${E(s.patient_name)}</b><span class="nt-t">${E(window.Recovery.session(s))}${everyone && s.staff_name ? `, with ${E(s.staff_name)}` : ''}</span>
          ${s.late ? '<small><em>Late</em>More than a day ago</small>' : ''}</span><button type="button" class="ds-btn ds-btn-primary" data-act="write" data-id="${E(s.appointment_id)}">Write update</button></div>`).join('')}</div>${d.length ? '' : window.DS.empty({ icon: 'circle-check', title: 'All updates are written', text: 'After a session of a treatment plan, the patient appears here until the recovery update is written.' })}`;
    } else {
      p.body.innerHTML = `<button type="button" class="ds-btn ds-btn-primary nt-new" data-act="new">${I('message-square-text', 16)}<span>${can('monitoring.review') ? 'Write to a colleague' : 'Ask a doctor'}</span></button>${d.map(window.Recovery.noteCard).join('') || window.DS.empty({ icon: 'message-square-text', title: 'No questions yet', text: 'Questions, feedback and instructions between doctors and staff are kept here with their answers.' })}`;
    }
  }

  function go(b) {
    const n = list[b.dataset.i]; if (!n) return;
    if (n.kind === 'patient_feedback' && can('monitoring.feedback')) return window.Monitoring.open('feedback');
    if (n.patient_id && can('recovery.view')) return window.Recovery.open(n.patient_id, { focus: n.target });
    if (can('recovery.view')) { tab = 'notes'; load(); }
  }

  function onSignedIn() { unread = due = 0; draw(); look(); countDue(); }
  window.Notices = { open, look, countDue, onSignedIn };
})();
