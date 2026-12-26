/* Full pages that open over the app: Staff Access, Staff Profile, Monitoring, Notifications.
 *
 *   const p = Page.open({ title, sub, icon, act: { save(button, event) {...} }, leave: async () => true });
 *   p.body.innerHTML = ...   p.foot(html)   p.close()
 *
 * Any element with data-act="save" calls act.save. Pages stack: "back" (the arrow, Esc, Android's back button) closes the top
 * one, after `leave` said yes. Page.ask() is the small window for a question or a short form. */
(function () {
  'use strict';
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const I = (name, size) => window.DS.icon(name, size || 18);
  const stack = [];

  function run(fn, ...args) {
    return Promise.resolve().then(() => fn(...args)).catch(err => {
      if (err && (err.code === 'cancelled' || err.status === 401)) return;
      console.error(err);
      window.showToast(E((err && err.message) || 'Something went wrong. Please try again.'), 'error');
    });
  }

  function listen(el, act) {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true' || !el.contains(b) || !act[b.dataset.act] || /^(SELECT|INPUT|TEXTAREA)$/.test(b.tagName)) return;
      if (b.dataset.busy) return;               // a second tap while the first is still working
      b.dataset.busy = '1';
      run(act[b.dataset.act], b, e).finally(() => { delete b.dataset.busy; });
    });
    el.addEventListener('change', e => { const b = e.target.closest('[data-change]'); if (b && act[b.dataset.change]) run(act[b.dataset.change], b, e); });
    el.addEventListener('input', e => { const b = e.target.closest('[data-input]'); if (b && act[b.dataset.input]) run(act[b.dataset.input], b, e); });
  }

  function open(o) {
    const el = document.createElement('div'), before = document.activeElement;
    el.className = 'pg ' + (o.cls || ''); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', o.title);
    el.innerHTML = `<header class="pg-top"><button type="button" class="pg-x" data-act="page-back" aria-label="Back">${I('arrow-left', 20)}</button>
        <div class="pg-tt"><b>${E(o.title)}</b><small>${E(o.sub || '')}</small></div><div class="pg-acts">${o.actions || ''}</div></header>
      <div class="pg-tabs" role="tablist" hidden></div><main class="pg-body" tabindex="-1"><div class="pg-in"></div></main><footer class="pg-foot" hidden></footer>`;
    const page = {
      el, body: el.querySelector('.pg-in'), scroll: el.querySelector('.pg-body'), leave: o.leave, onClose: o.onClose, open: true,
      $: s => el.querySelector(s), $$: s => [...el.querySelectorAll(s)],
      title(t, sub) { el.querySelector('.pg-tt b').textContent = t; if (sub !== undefined) el.querySelector('.pg-tt small').textContent = sub; },
      actions(html) { el.querySelector('.pg-acts').innerHTML = html; },
      foot(html) { const f = el.querySelector('.pg-foot'); f.hidden = !html; f.innerHTML = html || ''; },
      tabs(list, on) {
        const t = el.querySelector('.pg-tabs'); t.hidden = !list || list.length < 2;
        t.innerHTML = (list || []).map(([id, label, n]) => `<button type="button" role="tab" data-act="tab" data-id="${id}" aria-selected="${id === on}" class="${id === on ? 'on' : ''}">${E(label)}${n ? `<i>${n}</i>` : ''}</button>`).join('');
        const b = t.querySelector('.on'); if (b) b.scrollIntoView({ block: 'nearest', inline: 'center' });
      },
      wait(text) { this.body.innerHTML = `<div class="pg-wait"><div class="cp-spin"></div>${E(text || 'Loading…')}</div>`; },
      fail(err, act) { this.body.innerHTML = `<div class="pg-wait"><p>${E((err && err.message) || 'This could not be loaded.')}</p><button type="button" class="ds-btn ds-btn-soft" data-act="${act}">Try again</button></div>`; },
      close() {
        if (!this.open) return;
        this.open = false; el.remove(); stack.splice(stack.indexOf(this), 1);
        if (!stack.length) document.body.classList.remove('pg-open');
        if (before && before.isConnected) before.focus({ preventScroll: true });
        if (this.onClose) run(this.onClose);
      },
    };
    page.act = { ...o.act, 'page-back': () => back() };
    listen(el, page.act);
    document.body.appendChild(el); document.body.classList.add('pg-open'); stack.push(page);
    page.scroll.focus({ preventScroll: true });
    return page;
  }

  /** Closes what is on top. False when nothing of ours is open. */
  let leaving = false;
  function back() {
    const q = document.querySelector('.pg-ask'); if (q) { q.cancel(); return true; }
    const p = stack[stack.length - 1]; if (!p) return false;
    if (leaving) return true;
    leaving = true;
    run(async () => { if (!p.leave || await p.leave()) p.close(); }).finally(() => { leaving = false; });
    return true;
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || document.querySelector('.ac-bg')) return;
    if (document.querySelector('.pg-ask') || stack.length) { e.preventDefault(); e.stopPropagation(); back(); }
  }, true);

  /** A question, or a short form. Resolves with the values of the named fields, or null when cancelled.
   *  `check(values, box)` may return a text: it is shown and the window stays. `act` as in open(). */
  function ask(o) {
    return new Promise(ok => {
      const el = document.createElement('div'), before = document.activeElement;
      el.className = 'pg-ask'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', o.title);
      el.innerHTML = `<form class="pg-card ${o.wide ? 'wide' : ''}" novalidate><div class="pg-ah"><h3>${E(o.title)}</h3><button type="button" class="pg-ax" data-act="no" aria-label="Close">${I('x', 18)}</button></div>
        <div class="pg-ab">${o.html || ''}</div><p class="pg-err" role="alert" hidden></p>
        <div class="pg-af">${o.cancel === '' ? '' : `<button type="button" class="ds-btn ds-btn-soft" data-act="no">${E(o.cancel || 'Cancel')}</button>`}
        ${o.ok === '' ? '' : `<button type="submit" class="ds-btn ${o.danger ? 'pg-danger' : 'ds-btn-primary'}">${E(o.ok || 'OK')}</button>`}</div></form>`;
      const form = el.querySelector('form'), err = el.querySelector('.pg-err');
      const done = v => { if (el.isConnected) { el.remove(); if (before && before.isConnected) before.focus({ preventScroll: true }); ok(v); } };
      const values = () => Object.fromEntries([...form.querySelectorAll('[name]')].filter(f => f.type !== 'radio' || f.checked).map(f => [f.name, f.type === 'checkbox' ? f.checked : f.value.trim()]));
      el.cancel = () => done(null); el.done = done; el.values = values;
      listen(el, { ...(o.act || {}), no: () => done(null) });
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const b = form.querySelector('[type=submit]'); if (!b || b.disabled) return;
        b.disabled = true; err.hidden = true;
        try {
          const v = values(), no = o.check && await o.check(v, el);
          if (no) { err.textContent = no; err.hidden = false; } else done(v);
        } catch (x) { if (x.code !== 'cancelled') { err.textContent = x.message || 'Something went wrong. Please try again.'; err.hidden = false; } }
        finally { b.disabled = false; }
      });
      document.body.appendChild(el);
      if (o.ready) o.ready(el);
      const first = el.querySelector('[autofocus]') || el.querySelector('input:not([type=radio]):not([type=checkbox]), textarea, select') || el.querySelector('[type=submit], [data-act]');
      if (first) first.focus({ preventScroll: true });
    });
  }

  const when = iso => {
    if (!iso) return '';
    const d = new Date(iso), days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5);
    const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return days === 0 ? `Today, ${t}` : days === 1 ? `Yesterday, ${t}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}, ${t}`;
  };
  const day = d => d ? new Date(d + 'T00:00').toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  /** The letters of a person: Simran = S, Simran Patel = SP, and three at most. "Dr." is a title, not a name. */
  const initials = n => {
    const words = String(n || '').split('@')[0].replace(/^\s*(dr|mr|mrs|ms|prof)\b\.?\s*/i, '').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'\u2019]*/gu) || [];
    return words.slice(0, 3).map(w => Array.from(w)[0]).join('').toUpperCase() || '?';
  };
  /** The round picture of a person. Pictures need the sign-in, so they are fetched and put in when they arrive. */
  const face = (m, size) => `<span class="pg-face" style="--s:${size || 44}px" ${m.photo ? `data-photo="${E(m.user_id)}" data-v="${E(m.photo)}"` : ''} aria-hidden="true">${E(initials(m.full_name || m.name || m.email))}</span>`;
  const photos = new Map();
  async function faces(root) {
    for (const el of root.querySelectorAll('[data-photo]')) {
      const key = el.dataset.photo + ':' + el.dataset.v; delete el.dataset.photo;
      if (!photos.has(key)) photos.set(key, (async () => {
        const r = await fetch(`${API_BASE_URL}/staff/${key.split(':')[0]}/photo`, { headers: { Authorization: `Bearer ${await API.getAccessToken()}` }, credentials: 'same-origin' });
        return r.ok ? URL.createObjectURL(await r.blob()) : '';
      })().catch(() => ''));
      photos.get(key).then(url => { if (url) { el.style.backgroundImage = `url("${url}")`; el.textContent = ''; } else photos.delete(key); });
    }
  }

  /** Sends a text with the phone's own share window, or WhatsApp where there is none. Links outside open outside the Android app. */
  async function share(text) {
    if (navigator.share) { try { await navigator.share({ text }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
    const url = 'https://wa.me/?text=' + encodeURIComponent(text);
    if (window.AndroidBridge) location.href = url; else window.open(url, '_blank', 'noopener');
    return true;
  }

  /** Fetches a PDF and saves it: into the phone's Downloads in the Android app, as a download everywhere else. */
  async function download(path, name) {
    const res = await fetch(API_BASE_URL + path, { headers: { Authorization: `Bearer ${await API.getAccessToken()}` }, credentials: 'same-origin' });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))).detail || {}).message || 'The PDF could not be made. Please try again.');
    const blob = await res.blob();
    if (window.AndroidBridge && typeof window.AndroidBridge.savePdf === 'function') {
      const b64 = await new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
      if (!String(window.AndroidBridge.savePdf(b64, name) || '').startsWith('saved')) throw new Error('The PDF could not be saved on this phone.');
      window.showToast('Saved in Downloads.', 'success'); return;
    }
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    window.showToast('The PDF is ready.', 'success');
  }

  window.Page = { share, download, open, back, listen, ask, run, E, I, when, day, face, faces, initials, get top() { return stack[stack.length - 1] || null; },
    closeAll() { document.querySelectorAll('.pg-ask').forEach(q => q.cancel()); [...stack].reverse().forEach(p => p.close()); } };
})();
