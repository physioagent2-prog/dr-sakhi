/**
 * auth.js — Move Better
 * Sign-in against the Move Better v1 backend, which uses Amazon Cognito for email verification links,
 * password reset emails and Google sign-in, and gives this app its own JWT.
 * The screens are unchanged; only the calls behind them moved off Firebase.
 */

var AUTH_TOKEN_KEY = window.AUTH_TOKEN_KEY = 'mb_token';
var AUTH_USER_KEY  = window.AUTH_USER_KEY  = 'mb_user';
var CLINIC_NAMES_KEY = 'mb_clinic_names';
var RESEND_COOLDOWN_S = 60;

var pendingVerificationCreds = null;   // { email, password } kept in memory only, never stored
var resetParams = null;                // { token, code } from the reset link
var POLL_MS = 3000;
var POLL_MAX_MS = 30 * 60 * 1000;
var PENDING_KEY = 'mb_pending_verify';  // sessionStorage: { email, token } so a refresh keeps waiting

var $ = function(id) { return document.getElementById(id); };

function showView(viewId) {
    document.querySelectorAll('.auth-view').forEach(function(v) {
        v.classList.remove('active');
        v.style.display = 'none';
    });
    var el = $(viewId);
    if (el) {
        el.classList.add('active');
        el.style.display = 'block';
    }
}

function setAlert(id, type, msg) {
    var el = $(id);
    if (!el) return;
    el.className = 'auth-alert ' + type + ' show';
    el.innerHTML = '<span>' + (type === 'error' ? '⚠' : type === 'success' ? '✓' : 'ℹ') + '</span><span>' + msg + '</span>';
}

function clearAlert(id) {
    var el = $(id);
    if (el) { el.className = 'auth-alert'; el.textContent = ''; }
}

function setFieldError(inputId, msgId, msg) {
    var inp = $(inputId);
    var msgEl = $(msgId);
    if (inp) { inp.classList.add('is-invalid'); inp.classList.remove('is-valid'); }
    if (msgEl) { msgEl.className = 'auth-field-msg error show'; msgEl.textContent = msg; }
}

function setFieldOk(inputId, msgId) {
    var inp = $(inputId);
    var msgEl = $(msgId);
    if (inp) { inp.classList.remove('is-invalid'); inp.classList.add('is-valid'); }
    if (msgEl) { msgEl.className = 'auth-field-msg show success'; msgEl.textContent = '✓'; }
}

function clearField(inputId, msgId) {
    var inp = $(inputId);
    var msgEl = $(msgId);
    if (inp) { inp.classList.remove('is-invalid', 'is-valid'); }
    if (msgEl) { msgEl.className = 'auth-field-msg'; msgEl.textContent = ''; }
}

function setButtonLoading(btnId, loading, label) {
    var btn = $(btnId);
    if (!btn) return;
    btn.disabled = loading;
    btn.classList.toggle('loading', loading);
    var lbl = btn.querySelector('.auth-btn-label');
    if (lbl && label) lbl.textContent = label;
}

var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
var M = window.AuthMessages;

/* ---------- Field checks (messages come from errorMessages.js) ---------- */

/** page: 'signup' uses the longer example message. Returns { ok, msg, val }. */
function validateEmail(val, page) {
    var v = (val || '').trim().toLowerCase();
    if (!v) return { ok: false, msg: M.FIELD.emailEmpty };
    if (!EMAIL_RE.test(v)) return { ok: false, msg: page === 'signup' ? M.FIELD.emailInvalidSignup : M.FIELD.emailInvalid };
    return { ok: true, val: v };
}

function validateStrongPassword(val) {
    // Same rules as the Cognito password policy and the server.
    var checks = {
        length: val.length >= 8,
        uppercase: /[A-Z]/.test(val),
        lowercase: /[a-z]/.test(val),
        number: /\d/.test(val),
        special: /[^A-Za-z0-9\s]/.test(val)
    };
    var spaces = /\s/.test(val);
    var ok = !spaces && Object.keys(checks).every(function(k) { return checks[k]; });
    return { ok: ok, checks: checks, spaces: spaces };
}

/** For a new password (sign up, reset): empty and spaces get a field message; the rules show in the checklist. */
function newPasswordProblem(val) {
    if (!val) return M.FIELD.passwordEmptySignup;
    if (/\s/.test(val)) return M.FIELD.passwordSpaces;
    return null;
}

function confirmProblem(pw, confirmVal, page) {
    if (!confirmVal) return page === 'reset' ? M.FIELD.confirmEmptyReset : M.FIELD.confirmEmpty;
    if (pw !== confirmVal) return M.FIELD.mismatch;
    return null;
}

function validateFullName(val) {
    var v = (val || '').trim();
    if (v.length < 2) return { ok: false, msg: M.FIELD.nameEmpty };
    return { ok: true, val: v };
}

function validateClinicName(val) {
    var v = (val || '').trim();
    if (v.length < 2) return { ok: false, msg: M.FIELD.clinicEmpty };
    return { ok: true, val: v };
}

/**
 * Live field check: shows the message in red under the field once the user has typed in it, and keeps it
 * updated while typing and on leaving the field. Turns green when valid. `check` returns a message or null.
 */
var fieldRegistry = {};
function bindField(inputId, msgId, check, onChange) {
    var inp = $(inputId);
    if (!inp) return;
    var state = fieldRegistry[inputId] = { touched: false, check: check, msgId: msgId };
    var show = function() {
        var problem = check(inp.value);
        if (problem) setFieldError(inputId, msgId, problem);
        else if (!inp.value && !inp.required) clearField(inputId, msgId);  // empty optional field: no tick
        else setFieldOk(inputId, msgId);
    };
    // Typing in a field, or entering and leaving it, counts as touching it. Nothing shows before that.
    inp.addEventListener('blur', function() { if (!inp.readOnly) { state.touched = true; show(); } });
    inp.addEventListener('input', function() { state.touched = true; show(); if (onChange) onChange(); });
}

/** Show every field's message (used when a hidden problem must be pointed out). */
function touchField(inputId) {
    var st = fieldRegistry[inputId], inp = $(inputId);
    if (!st || !inp) return;
    st.touched = true;
    var problem = st.check(inp.value);
    if (problem) setFieldError(inputId, st.msgId, problem);
    else if (!inp.value && !inp.required) clearField(inputId, st.msgId);
    else setFieldOk(inputId, st.msgId);
}

function resetFieldTouch(ids) {
    ids.forEach(function(id) { if (fieldRegistry[id]) fieldRegistry[id].touched = false; clearField(id, fieldRegistry[id] ? fieldRegistry[id].msgId : ''); });
}

/** Red message with inline action links, e.g. [Log in] [Forgot password?]. Built without innerHTML. */
function setFieldErrorWithLinks(inputId, msgId, text, links) {
    setFieldError(inputId, msgId, '');
    var msgEl = $(msgId);
    if (!msgEl) return;
    msgEl.textContent = text + ' ';
    (links || []).forEach(function(l) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'auth-inline-link';
        b.textContent = l.label;
        b.addEventListener('click', l.onClick);
        msgEl.appendChild(b);
    });
}

/* ---------- Toast (success) ---------- */

var toastTimer = null;
function authToast(msg) {
    var t = $('auth-toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function() { t.classList.remove('show'); }, 3500);
}


/* ---------- Live password checklist ---------- */

/** Ticks each rule as it is met (✗ red to ✓ green). Returns true when every rule and the match are met. */
function updateRules(prefix, password, confirmVal) {
    var res = validateStrongPassword(password || '');
    var checks = res.checks || {};
    var match = !!password && password === confirmVal;
    var map = { length: checks.length, upper: checks.uppercase, lower: checks.lowercase,
                number: checks.number, special: checks.special, match: match };
    Object.keys(map).forEach(function(k) {
        var el = $(prefix + 'ck-' + k);
        if (!el) return;
        var pass = !!map[k];
        el.classList.toggle('pass', pass);
        el.classList.toggle('fail', !pass);
        var icon = el.querySelector('.ck');
        if (icon) icon.textContent = pass ? '✓' : '✗';
    });
    return res.ok && match;
}

function updateStrengthBar(password) {
    var wrap = $('signup-strength-wrap');
    var fill = $('signup-strength-fill');
    var lbl  = $('signup-strength-label');
    if (!wrap || !fill || !lbl) return;
    wrap.classList.add('show');
    var checks = validateStrongPassword(password || '').checks || {};
    var score = Object.keys(checks).filter(function(k) { return checks[k]; }).length;
    var levels = [
        { pct: 10, color: '#dc2626', text: 'Very weak' },
        { pct: 30, color: '#dc2626', text: 'Weak' },
        { pct: 55, color: '#d97706', text: 'Fair' },
        { pct: 78, color: '#16a34a', text: 'Strong' },
        { pct: 100, color: '#16a34a', text: 'Very strong' }
    ];
    var level = password ? (levels[Math.max(0, score - 1)] || levels[0]) : { pct: 0, color: '#e2e8f0', text: '' };
    fill.style.width = level.pct + '%';
    fill.style.background = level.color;
    lbl.textContent = level.text;
    lbl.style.color = level.color;
}

function setupPasswordToggle(inputId, btnId) {
    var inp = $(inputId);
    var btn = $(btnId);
    if (!inp || !btn) return;
    btn.addEventListener('click', function() {
        var isText = inp.type === 'text';
        inp.type = isText ? 'password' : 'text';
        var ic = btn.querySelector('.pw-icon');
        if (ic) ic.textContent = isText ? '👁' : '🙈';
    });
}

function startResendCountdown(btnId, labelId) {
    var btn = $(btnId);
    var lbl = $(labelId);
    if (!btn) return;
    var secs = RESEND_COOLDOWN_S;
    btn.disabled = true;
    function tick() {
        if (lbl) lbl.textContent = 'Resend in ' + secs + 's';
        if (secs <= 0) {
            btn.disabled = false;
            if (lbl) lbl.textContent = '';
            return;
        }
        secs--;
        setTimeout(tick, 1000);
    }
    tick();
}

function clinicNameFor(email) {
    try { return (JSON.parse(localStorage.getItem(CLINIC_NAMES_KEY) || '{}'))[email] || ''; } catch (e) { return ''; }
}

function rememberClinicName(email, clinicName) {
    if (!email || !clinicName) return;
    var map = {};
    try { map = JSON.parse(localStorage.getItem(CLINIC_NAMES_KEY) || '{}') || {}; } catch (e) {}
    map[email] = clinicName;
    localStorage.setItem(CLINIC_NAMES_KEY, JSON.stringify(map));
}

function toSessionUser(u) {
    u = u || {};
    return {
        sub: u.id, id: u.id, uid: u.id, email: u.email || '', full_name: u.full_name || 'Doctor',
        clinic_name: u.clinic_name || clinicNameFor(u.email || ''), phone_number: u.phone || '',
        role: u.role || 'Admin', email_verified: true,
        clinic_id: u.clinic_id || '', clinic_role: u.clinic_role || '', access: u.access || null
    };
}

/** Keeps the signed-in user. The access token stays in memory (DrSakhiSession); only the non-secret
 *  profile goes to localStorage, and a different user than last time wipes the previous user's data first. */
function readStoredUser() { try { return JSON.parse(localStorage.getItem(AUTH_USER_KEY) || 'null'); } catch (e) { return null; } }
function storeSession(tokenResponse, user) {
    var previous = readStoredUser();
    // Another person, or another clinic of the same person: nothing of the last one stays on this device
    if (previous && previous.id && (previous.id !== user.id || (previous.clinic_id && previous.clinic_id !== user.clinic_id)) && window.wipeLocalData) {
        var chosen = null; try { chosen = sessionStorage.getItem('mb_welcome'); } catch (e) {}
        window.wipeLocalData();
        if (chosen) window.Clinics.welcomeTo(chosen);
    }
    try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch (e) {}   // tokens from older versions
    if (tokenResponse && window.DrSakhiSession) window.DrSakhiSession.set(tokenResponse);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    window.currentUser = user;
}

var OPEN_LIMIT_MS = 8000, DASHBOARD_LIMIT_MS = 2500;
function atMost(ms, work) { return Promise.race([work, new Promise(function(ok) { setTimeout(ok, ms); })]); }

/** Opens the app in one step. The clinic's look, its details, this person's profile and the dashboard are fetched first, while the
 *  sign-in page (or the opening screen) is still there, so the first thing seen of the app is already the finished one. A welcome
 *  covers the page before the app appears under it. A slow connection waits OPEN_LIMIT_MS at most. */
async function showApp(user) {
    var here = function() { return window.currentUser && window.currentUser.id === user.id && window.currentUser.clinic_id === user.clinic_id && !loggingOut; };
    var nameEl = $('current-user-name');
    if (nameEl) nameEl.textContent = user.full_name;
    var headerSub = document.querySelector('.header-info p');
    if (headerSub && user.clinic_name) headerSub.textContent = user.full_name + ' · ' + user.clinic_name;
    window.Access.onSignedIn(user);
    window.Notices.onSignedIn();
    var look = window.Brand.prepare();
    // First sign-in: opens clinic onboarding when the doctor has no completed clinic profile yet
    var clinic = window.ClinicProfile.onSignedIn(user);
    window.ProfileNotice.onSignedIn(Promise.all([look, clinic]));
    await atMost(OPEN_LIMIT_MS, Promise.all([look, clinic, window.StaffProfile.onSignedIn(), window.DSTour.prepare(),
        atMost(DASHBOARD_LIMIT_MS, prepareAuthenticatedUI())]).catch(function(err) { console.error('[auth] opening the app', err); }));
    if (!here()) return;

    window.Brand.reveal(user);
    var shown = false;
    var turn = function() {
        if (shown || !here()) return;
        shown = true;
        $('auth-page').style.display = 'none';
        $('app-section').style.display = 'block';
        window.scrollTo(0, 0);
        opened();
    };
    if (window.DSTour.greet(turn)) setTimeout(turn, 550);      // when the welcome covers the page, or at the first tap on its button
    else turn();
}
/** The app or the sign-in page is on the screen: the opening screen can go. */
function opened() { document.documentElement.classList.remove('opening', 'signin'); }

/** Signed in, but no clinic is open yet: they choose one of several, or no clinic added them so far (clinics.js). */
function chooseClinic(tokenResponse) {
    window.DrSakhiSession.set(tokenResponse);
    showAuthPage();
    window.Clinics.choose(tokenResponse.user);
}

/** Sign in with the v1 backend and open the app. */
async function finalizeLogin(tokenResponse) {
    if (tokenResponse.choose_clinic) { chooseClinic(tokenResponse); return; }
    var user = toSessionUser(tokenResponse.user);
    storeSession(tokenResponse, user);
    if (window.DrSakhiSession) window.DrSakhiSession.announce('login', user.id + ':' + user.clinic_id);
    await showApp(user);
}

function showAuthPage() {
    var authPage = $('auth-page');
    var appPage  = $('app-section');
    if (authPage) authPage.style.display = 'flex';
    if (appPage)  appPage.style.display  = 'none';
    if (window.Brand) window.Brand.onSignedOut();
    showView('view-login');
    opened();
}

function clearSession() {
    if (window.DrSakhiSession) window.DrSakhiSession.clear();
    if (window.wipeLocalData) window.wipeLocalData();
    else { localStorage.removeItem(AUTH_TOKEN_KEY); localStorage.removeItem(AUTH_USER_KEY); }
    window.currentUser = null;
}

var LOGOUT_REASON_KEY = 'drsakhi_logout_reason';
var SERVER_ENDED = { signed_out: 1, session_expired: 1, session_revoked: 1, access_revoked: 1, account_disabled: 1, switch_clinic: 1 };
var ENDED_ALONE = { signed_out: 1, session_expired: 1, session_revoked: 1 };

/** Sign out: ends the session on the server, wipes this device's copy of the clinic's data and reloads,
 *  so nothing from this account stays in memory for the next person who signs in. */
var loggingOut = false, switching = false;
async function doLogout(reason, about) {
    // The server ends the session when the clinic is switched: a request that was still on its way must not give another reason
    if (loggingOut || (switching && reason !== 'switch_clinic')) return;
    loggingOut = true;
    var userId = window.currentUser && window.currentUser.id;
    if (reason === 'access_revoked') about = { name: (window.currentUser || {}).clinic_name || (window.ClinicProfile && window.ClinicProfile.clinicName()) || '' };
    // The sign-in page is there at once, and everything of the clinic is off the screen before its name and colours are cleared
    document.documentElement.classList.add('leaving');
    showAuthPage();
    if (!SERVER_ENDED[reason] && typeof API !== 'undefined' && API.endSession) await atMost(OPEN_LIMIT_MS, API.endSession());
    clearSession();
    if (window.DrSakhiSession) window.DrSakhiSession.announce('logout', userId);
    if (window.ClinicProfile) window.ClinicProfile.onSignedOut();
    try { sessionStorage.setItem(LOGOUT_REASON_KEY, JSON.stringify({ reason: reason || '', about: about || null })); } catch (e) {}
    if (window.AndroidBridge && typeof window.AndroidBridge.logout === 'function') {
        try { window.AndroidBridge.logout(); } catch (e) {}
        loggingOut = false;
        return;
    }
    window.location.reload();
}

function takeLogoutReason() {
    var reason = null;
    try { reason = JSON.parse(sessionStorage.getItem(LOGOUT_REASON_KEY) || 'null'); sessionStorage.removeItem(LOGOUT_REASON_KEY); } catch (e) {}
    return reason;
}
function showLogoutReason(kept) {
    var reason = kept && kept.reason, about = kept && kept.about || {};
    if (reason === 'switch_clinic') {
        if (window.Clinics) window.Clinics.welcomeTo(about.clinic);
        goToLoginWithEmail(about.email);
        setAlert('login-alert', 'info', 'Sign in again to open <b>' + escapeHtml(about.name) + '</b>.');
        if ($('login-password')) $('login-password').focus({ preventScroll: true });
    } else if (reason === 'access_revoked') showRevoked(about.name);
    else if (reason && M.CODES[reason]) setAlert('login-alert', reason === 'clinic_updated' ? 'success' : 'warn', M.CODES[reason]);
}


/** The clinic removed this person: say so clearly. Their account and their other clinics are still there. */
function showRevoked(clinic) {
    setAlert('login-alert', 'warn', 'Your access to <b>' + escapeHtml(clinic || 'this clinic') + '</b> was removed by the clinic administrator. ' +
        'If you work with another clinic, sign in to open it.');
}


/* ---------- Session ---------- */

var reconnectTimer = null;

/** On page load or app restart: links from emails win; otherwise the HttpOnly refresh cookie restores the
 *  session without asking for the password (like WhatsApp or Instagram). */
async function checkSession() {
    var redirect = readAuthRedirect();
    if (redirect && redirect.forceAuth) { showAuthPage(); redirect.after(); return; }
    try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch (e) {}   // never keep tokens in storage
    var left = !redirect && takeLogoutReason();      // just signed out on this device: nothing to restore, straight to the sign-in page
    // A session that ended by itself may already have a successor: the same person signed in again in another tab
    if (left && !ENDED_ALONE[left.reason]) { clearSession(); showAuthPage(); showLogoutReason(left); return; }
    try {
        var res = await window.DrSakhiSession.refresh();
        clearTimeout(reconnectTimer);
        if (res.choose_clinic) { chooseClinic(res); return; }
        var user = toSessionUser(res.user);
        storeSession(res, user);
        await showApp(user);
    } catch (e) {
        if (e && e.code === 'network') {
            // Offline or the server is unreachable: keep the sign-in and try again shortly.
            showAuthPage();
            setAlert('login-alert', 'info', 'Can\u2019t reach the clinic server. Reconnecting\u2026');
            clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(checkSession, 5000);
            return;
        }
        var reason = left || takeLogoutReason(), last = (readStoredUser() || {}).clinic_name;   // before clearSession(), which empties the session storage
        clearSession();
        showAuthPage();
        // A session that ended (expired, signed out elsewhere, access removed) says why; a first visit says nothing.
        if (e && e.code === 'access_revoked') showRevoked(last || (reason && reason.about || {}).name);
        else if (e && e.code && e.code !== 'signed_out' && M.CODES[e.code]) setAlert('login-alert', 'warn', M.CODES[e.code]);
        else showLogoutReason(reason);
        if (redirect) redirect.after(); else resumePendingVerification();
    }
}

// Another tab signed out, or signed in as someone else: reload so this tab can't keep showing that data.
function listenToOtherTabs() {
    if (!window.DrSakhiSession || !window.DrSakhiSession._channel) return;
    window.DrSakhiSession._channel.onmessage = function(ev) {
        var msg = ev.data || {};
        var me = window.currentUser && window.currentUser.id;
        if (!me) return;
        me += ':' + window.currentUser.clinic_id;
        if (msg.type === 'logout' || (msg.type === 'login' && msg.userId && msg.userId !== me)) window.location.reload();
    };
}

/* ---------- Login ---------- */

function showLoginResend(show) {
    var row = $('login-resend-row');
    if (row) row.style.display = show ? 'flex' : 'none';
}

function loginEmailProblem(v) { var r = validateEmail(v, 'login'); return r.ok ? null : r.msg; }
function loginPasswordProblem(v) { return v ? null : M.FIELD.passwordEmpty; }

function refreshLoginButton() {
    var btn = $('login-btn');
    if (!btn || btn.classList.contains('loading')) return;
    btn.disabled = !!(loginEmailProblem($('login-email') ? $('login-email').value : '') ||
                      loginPasswordProblem($('login-password') ? $('login-password').value : ''));
}

async function resendVerificationFor(email, alertId, page) {
    try {
        await API.resendVerification(email);
        authToast(M.SUCCESS.resend);
        clearAlert(alertId);
    } catch (err) {
        setAlert(alertId, 'error', M.forError(err, page));
    }
}

function initLoginForm() {
    setupPasswordToggle('login-password', 'login-pw-toggle');
    bindField('login-email', 'login-email-msg', loginEmailProblem, function() { showLoginResend(false); refreshLoginButton(); });
    bindField('login-password', 'login-pw-msg', loginPasswordProblem, refreshLoginButton);
    refreshLoginButton();
    var form = $('login-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('login-alert');
        showLoginResend(false);
        var emailVal = ($('login-email') ? $('login-email').value : '').trim().toLowerCase();
        var pwVal = $('login-password') ? $('login-password').value : '';
        touchField('login-email'); touchField('login-password');
        if (loginEmailProblem(emailVal) || loginPasswordProblem(pwVal)) return;

        submitting = true;
        setButtonLoading('login-btn', true, 'Signing in…');
        try {
            var res = await API.login(emailVal, pwVal);
            if ($('login-password')) $('login-password').value = '';
            await finalizeLogin(res);
        } catch (err) {
            if (err && err.code === 'email_not_verified') {
                pendingVerificationCreds = { email: emailVal, password: pwVal };
                setFieldError('login-email', 'login-email-msg', 'Email not verified');
                setAlert('login-alert', 'warn', M.CODES.email_not_verified);
                showLoginResend(true);
            } else {
                // Same message whether the email or the password was wrong.
                setAlert('login-alert', 'error', M.forError(err, 'login'));
            }
        } finally {
            submitting = false;
            setButtonLoading('login-btn', false, 'Sign in');
            refreshLoginButton();
        }
    });

    var resend = $('login-resend-btn');
    if (resend) resend.addEventListener('click', async function() {
        var email = ($('login-email') ? $('login-email').value : '').trim().toLowerCase();
        if (!validateEmail(email).ok) return;
        startResendCountdown('login-resend-btn', 'login-resend-label');
        await resendVerificationFor(email, 'login-alert', 'login');
    });
}

function initGoogleSignIn() {
    var btn = $('google-login-btn');
    if (!btn) return;
    btn.addEventListener('click', function() {
        clearAlert('login-alert');
        if (window.AndroidAuth && typeof window.AndroidAuth.googleSignIn === 'function') {
            window.AndroidAuth.googleSignIn();
            return;
        }
        btn.disabled = true;
        btn.innerHTML = '<span>Connecting to Google…</span>';
        window.location.href = '/api/auth/google/start?client=web';
    });
}

/* ---------- Sign up ---------- */

// Result of the server-side email check (domain accepts mail, not a throwaway inbox).
var signupEmailState = { value: '', ok: true, message: '', checked: false };

function signupEmailProblem(v) {
    var basic = validateEmail(v, 'signup');
    if (!basic.ok) return basic.msg;
    if (signupEmailState.checked && signupEmailState.value === basic.val && !signupEmailState.ok) return signupEmailState.message;
    return null;
}

async function checkSignupEmail() {
    var input = $('signup-email');
    var v = (input ? input.value : '').trim().toLowerCase();
    if (!validateEmail(v, 'signup').ok) return false;
    if (signupEmailState.checked && signupEmailState.value === v) return signupEmailState.ok;
    try {
        var r = await API.checkEmail(v);
        signupEmailState = { value: v, ok: !!r.ok, message: r.ok ? '' : M.CODES.email_invalid, checked: true };
    } catch (e) {
        // Can't reach the check: the server checks again on submit.
        signupEmailState = { value: v, ok: true, message: '', checked: false };
    }
    if ((input ? input.value : '').trim().toLowerCase() === v) { touchField('signup-email'); refreshSignupButton(); }
    return signupEmailState.ok;
}

function signupPhoneProblem(v) {
    var n = (v || '').replace(/[\s\-()]/g, '');
    return n && !/^\d{7,15}$/.test(n) ? M.FIELD.phoneInvalid : null;
}

/** Who creates the account: "own" = a clinic owner, "team" = somebody their clinic added: the clinic already
 *  wrote their name, and they have no clinic name to give.
 *  The rest of the form comes after this choice. */
var signupFor = '';
function chooseSignupFor(who) {
    signupFor = who;
    document.querySelectorAll('#signup-who [data-who]').forEach(function(b) {
        b.setAttribute('aria-checked', b.dataset.who === who);
        b.tabIndex = !who || b.dataset.who === who ? 0 : -1;
    });
    $('signup-form').hidden = !who;
    ['name', 'clinic'].forEach(function(f) { $('signup-' + f + '-field').hidden = $('signup-' + f).disabled = who === 'team'; });
    $('signup-team-note').hidden = who !== 'team';
    $('signup-email').placeholder = who === 'team' ? 'The email you gave to your clinic' : 'you@clinic.com';
    refreshSignupButton();
}
function initSignupChoice() {
    var box = $('signup-who');
    box.addEventListener('click', function(e) { var b = e.target.closest('[data-who]'); if (b) chooseSignupFor(b.dataset.who); });
    box.addEventListener('keydown', function(e) {      // the arrow keys, as in any group of choices
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(e.key) < 0) return;
        e.preventDefault();
        var other = box.querySelector('[data-who="' + (e.target.dataset.who === 'own' ? 'team' : 'own') + '"]');
        chooseSignupFor(other.dataset.who); other.focus();
    });
    chooseSignupFor('');
}

function signupFormValid() {
    var val = function(id) { return $(id) ? $(id).value : ''; };
    var pw = val('signup-password');
    var rules = updateRules('', pw, val('signup-confirm'));
    return rules && !!signupFor &&
        (signupFor === 'team' || (!validateFullName(val('signup-name')).msg && !validateClinicName(val('signup-clinic')).msg)) &&
        !signupEmailProblem(val('signup-email')) && !signupPhoneProblem(val('signup-phone-num')) &&
        !confirmProblem(pw, val('signup-confirm')) && !!($('signup-consent') && $('signup-consent').checked);
}

function refreshSignupButton() {
    var btn = $('signup-btn');
    if (btn && !btn.classList.contains('loading')) btn.disabled = !signupFormValid();
}

function goToLoginWithEmail(email) {
    stopPolling();
    clearAlert('login-alert');
    showLoginResend(false);
    showView('view-login');
    if ($('login-email')) $('login-email').value = email || '';
    refreshLoginButton();
}

function initSignupForm() {
    setupPasswordToggle('signup-password', 'signup-pw-toggle');
    setupPasswordToggle('signup-confirm', 'signup-confirm-toggle');
    var refresh = refreshSignupButton;
    var val = function(id) { return $(id) ? $(id).value : ''; };

    bindField('signup-name', 'signup-name-msg', function(v) { return validateFullName(v).msg || null; }, refresh);
    bindField('signup-clinic', 'signup-clinic-msg', function(v) { return validateClinicName(v).msg || null; }, refresh);
    bindField('signup-phone-num', 'signup-phone-msg', signupPhoneProblem, refresh);
    bindField('signup-email', 'signup-email-msg', signupEmailProblem, refresh);
    bindField('signup-password', 'signup-pw-msg', newPasswordProblem, function() {
        updateStrengthBar(val('signup-password'));
        if (val('signup-confirm') && fieldRegistry['signup-confirm']) touchField('signup-confirm');
        refresh();
    });
    bindField('signup-confirm', 'signup-confirm-msg', function(v) { return confirmProblem(val('signup-password'), v); }, refresh);
    var emailInput = $('signup-email');
    if (emailInput) emailInput.addEventListener('blur', function() { if (emailInput.value.trim()) checkSignupEmail(); });
    var consent = $('signup-consent');
    if (consent) consent.addEventListener('change', refresh);
    initSignupChoice();
    var pwInput = $('signup-password');
    if (pwInput) pwInput.addEventListener('focus', function() { updateStrengthBar(pwInput.value); });
    refresh();

    var form = $('signup-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('signup-alert');
        ['signup-name', 'signup-clinic', 'signup-phone-num', 'signup-email', 'signup-password', 'signup-confirm'].forEach(touchField);
        var pwVal = val('signup-password');
        if (!validateStrongPassword(pwVal).ok && !newPasswordProblem(pwVal)) {
            setFieldError('signup-password', 'signup-pw-msg', M.FIELD.passwordWeak);
        }
        if (!(consent && consent.checked)) setAlert('signup-alert', 'warn', 'Please accept the Terms of Service and Privacy Policy.');

        submitting = true;
        setButtonLoading('signup-btn', true, 'Checking…');
        var emailOk = await checkSignupEmail();
        if (!emailOk || !signupFormValid()) {
            if (!emailOk && $('signup-email')) $('signup-email').focus();
            submitting = false;
            setButtonLoading('signup-btn', false, 'Create account');
            refresh();
            return;
        }

        var emailVal = validateEmail(val('signup-email')).val;
        var joining = signupFor === 'team', nameVal = joining ? '' : validateFullName(val('signup-name')).val, clinicVal = joining ? '' : validateClinicName(val('signup-clinic')).val;
        var phoneNum = val('signup-phone-num').replace(/[\s\-()]/g, '');
        var fullPhone = phoneNum ? ($('signup-phone-code') ? $('signup-phone-code').value : '+91') + phoneNum : '';
        setButtonLoading('signup-btn', true, 'Creating account…');
        try {
            rememberClinicName(emailVal, clinicVal);
            var res = await API.signup(emailVal, pwVal, nameVal, fullPhone, clinicVal, joining);
            if (res && res.access_token) {
                await finalizeLogin(res);
            } else {
                form.reset();
                updateStrengthBar('');
                resetFieldTouch(['signup-name', 'signup-clinic', 'signup-phone-num', 'signup-email', 'signup-password', 'signup-confirm']);
                authToast(M.SUCCESS.signup.replace('{email}', emailVal));
                startVerificationWait(emailVal, res.pending_token, pwVal);
            }
        } catch (err) {
            var code = err && err.code;
            if (code === 'email_invalid') {
                signupEmailState = { value: emailVal, ok: false, message: M.CODES.email_invalid, checked: true };
                touchField('signup-email');
            } else if (code === 'account_exists') {
                setFieldErrorWithLinks('signup-email', 'signup-email-msg', M.CODES.account_exists, [
                    { label: 'Log in', onClick: function() { goToLoginWithEmail(emailVal); } },
                    { label: 'Forgot password?', onClick: function() { openForgot(emailVal); } }
                ]);
            } else if (code === 'account_unverified') {
                setFieldErrorWithLinks('signup-email', 'signup-email-msg', M.CODES.account_unverified, [
                    { label: 'Resend verification link', onClick: function() { resendVerificationFor(emailVal, 'signup-alert', 'signup'); } }
                ]);
            } else if (code === 'password_weak' || code === 'password_spaces') {
                setFieldError('signup-password', 'signup-pw-msg', M.CODES[code]);
            } else {
                setAlert('signup-alert', 'error', M.forError(err, 'signup'));
            }
        } finally {
            submitting = false;
            setButtonLoading('signup-btn', false, 'Create account');
            refresh();
        }
    });
}

/* ---------- Waiting for the verify link ---------- */

var pollTimer = null;

function setVerifyState(state, email) {
    var icon = $('verify-wait-icon'), title = $('verify-wait-title'), text = $('verify-wait-text');
    var field = $('verify-email-field'), msg = $('verify-email-field-msg');
    if (field) field.value = email || '';
    if (state === 'waiting') {
        if (icon) { icon.className = 'auth-wait-icon'; icon.innerHTML = '<span class="auth-wait-spinner"></span>'; }
        if (title) title.textContent = M.SUCCESS.waiting;
        if (text) text.innerHTML = 'Check your inbox and click the verify link we sent to<br><strong style="color:#0f172a;"></strong>.<br>This page continues by itself once your email is verified.';
        if (text && text.querySelector('strong')) text.querySelector('strong').textContent = email || '';
        if (field) { field.classList.add('is-invalid'); field.classList.remove('is-valid'); }
        if (msg) { msg.className = 'auth-field-msg error show'; msg.textContent = 'Email not verified'; }
    } else {
        if (icon) { icon.className = 'auth-wait-icon done'; icon.textContent = '✓'; }
        if (title) title.textContent = M.SUCCESS.verified;
        if (text) text.textContent = 'Taking you to sign in…';
        if (field) { field.classList.remove('is-invalid'); field.classList.add('is-valid'); }
        if (msg) { msg.className = 'auth-field-msg show success'; msg.textContent = M.SUCCESS.verified; }
    }
}

function stopPolling() { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } }

function startVerificationWait(email, pendingToken, password) {
    pendingVerificationCreds = password ? { email: email, password: password } : null;
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ email: email, token: pendingToken })); } catch (e) {}
    clearAlert('verify-email-alert');
    var manual = $('verify-email-submit-btn');
    if (manual) manual.style.display = 'none';
    setVerifyState('waiting', email);
    showView('view-verify-email');
    stopPolling();
    var started = Date.now();
    var tick = async function() {
        if (!$('view-verify-email').classList.contains('active')) { stopPolling(); return; }
        try {
            var r = await API.verificationStatus(pendingToken);
            if (r && r.verified) { onVerified(email); return; }
        } catch (err) {
            if (err && err.code === 'verify_link_invalid') {
                setAlert('verify-email-alert', 'error', M.CODES.verify_link_invalid);
                try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
                return;
            }
        }
        if (Date.now() - started > POLL_MAX_MS) {
            if (manual) manual.style.display = '';
            setAlert('verify-email-alert', 'info', 'Still waiting. After clicking the link, tap "I\'ve Verified — Sign In".');
            return;
        }
        pollTimer = setTimeout(tick, POLL_MS);
    };
    pollTimer = setTimeout(tick, POLL_MS);
}

function onVerified(email) {
    stopPolling();
    try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
    setVerifyState('verified', email);
    setTimeout(function() {
        goToLoginWithEmail(email);
        setFieldOk('login-email', 'login-email-msg');
        var m = $('login-email-msg');
        if (m) m.textContent = M.SUCCESS.verified;
        authToast(M.SUCCESS.verified);
        var lp = $('login-password');
        if (lp) lp.focus();
    }, 1800);
}

function resumePendingVerification() {
    try {
        var p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
        if (p && p.email && p.token) startVerificationWait(p.email, p.token, null);
    } catch (e) {}
}

/* ---------- Forgot password ---------- */

function forgotStep(step) {
    var opts = $('forgot-options'), form = $('forgot-form'), sent = $('forgot-sent'), resend = $('forgot-resend-wrap'), sub = $('forgot-subtext');
    if (opts) opts.style.display = step === 'choose' ? 'flex' : 'none';
    if (form) form.style.display = step === 'email' ? 'block' : 'none';
    if (sent) sent.style.display = step === 'sent' ? 'block' : 'none';
    if (resend) resend.style.display = step === 'sent' ? 'flex' : 'none';
    if (sub) {
        sub.style.display = step === 'sent' ? 'none' : '';
        sub.textContent = step === 'email' ? "Enter your account email and we'll send you a link to reset your password."
                                          : "Choose how you'd like to reset your password.";
    }
    if (step === 'email') refreshForgotButton();
}

function openForgot(email) {
    clearAlert('forgot-alert');
    showView('view-forgot-password');
    forgotStep('email');
    var fe = $('forgot-email');
    if (fe && email) fe.value = email;
    refreshForgotButton();
    if (fe) fe.focus();
}

function forgotEmailProblem(v) { var r = validateEmail(v, 'forgot'); return r.ok ? null : r.msg; }

function refreshForgotButton() {
    var btn = $('forgot-btn');
    if (btn && !btn.classList.contains('loading')) btn.disabled = !!forgotEmailProblem($('forgot-email') ? $('forgot-email').value : '');
}

var lastForgotEmail = '';

async function sendResetLink(email) {
    var res = await API.forgotPassword(email);
    lastForgotEmail = email;
    if ($('forgot-sent-email')) $('forgot-sent-email').textContent = email;
    if ($('forgot-sent-text')) $('forgot-sent-text').textContent = M.SUCCESS.forgotSent;
    forgotStep('sent');
    startResendCountdown('forgot-resend-btn', 'forgot-resend-label');
    return res;
}

function initForgotPasswordForm() {
    var optEmail = $('forgot-opt-email');
    if (optEmail) optEmail.addEventListener('click', function() {
        var le = $('login-email'), fe = $('forgot-email');
        openForgot(fe && !fe.value && le ? le.value : '');
    });
    var optPhone = $('forgot-opt-phone');
    if (optPhone) optPhone.addEventListener('click', function() { setAlert('forgot-alert', 'info', M.SUCCESS.phoneSoon); });

    bindField('forgot-email', 'forgot-email-msg', forgotEmailProblem, refreshForgotButton);
    var form = $('forgot-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('forgot-alert');
        touchField('forgot-email');
        var emailCheck = validateEmail($('forgot-email') ? $('forgot-email').value : '', 'forgot');
        if (!emailCheck.ok) return;
        submitting = true;
        setButtonLoading('forgot-btn', true, 'Sending…');
        try {
            await sendResetLink(emailCheck.val);
            form.reset();
            resetFieldTouch(['forgot-email']);
        } catch (err) {
            setAlert('forgot-alert', 'error', M.forError(err, 'forgot'));
        } finally {
            submitting = false;
            setButtonLoading('forgot-btn', false, 'Send reset link');
            refreshForgotButton();
        }
    });
    var resend = $('forgot-resend-btn');
    if (resend) resend.addEventListener('click', async function() {
        if (!lastForgotEmail) return;
        clearAlert('forgot-alert');
        try {
            await sendResetLink(lastForgotEmail);
            authToast(M.SUCCESS.forgotSent);
        } catch (err) {
            setAlert('forgot-alert', 'error', M.forError(err, 'forgot'));
        }
    });
}

/* ---------- Link problems (expired or invalid links from emails) ---------- */

var linkProblemEmail = '';
var linkProblemPending = '';

function showLinkProblem(kind, email, pendingToken) {
    linkProblemEmail = email || '';
    linkProblemPending = pendingToken || '';
    var title = $('link-expired-title'), text = $('link-expired-text'), btn = $('link-expired-btn');
    var lbl = btn ? btn.querySelector('.auth-btn-label') : null;
    if (kind === 'verify') {
        if (title) title.textContent = M.CODES.verify_link_invalid;
        if (text) text.textContent = linkProblemEmail
            ? 'Tap below and we will email a fresh link to ' + linkProblemEmail + '. Open the newest email and tap Verify.'
            : 'Verification links work for 7 days. Sign in and tap "Resend link" to get a new one.';
        if (lbl) lbl.textContent = 'Send a new link';
        if (btn) btn.dataset.target = 'verify';
    } else {
        if (title) title.textContent = M.CODES.reset_link_invalid;
        if (text) text.textContent = 'For your security, reset links work once and only for 1 hour.';
        if (lbl) lbl.textContent = 'Request a new link';
        if (btn) btn.dataset.target = 'forgot';
    }
    showView('view-link-expired');
}

var verifiedEmail = '';

function escapeHtml(t) {
    return String(t).replace(/[&<>"']/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

/** After "Send a new link" when the page can't watch for the click: same waiting page, with a sign-in button. */
function showResentWait(email) {
    stopPolling();
    pendingVerificationCreds = null;
    clearAlert('verify-email-alert');
    setVerifyState('waiting', email);
    var text = $('verify-wait-text');
    if (text) {
        text.innerHTML = 'We sent a new verify link to<br><strong style="color:#0f172a;"></strong>.<br>Open the newest email, tap Verify, then come back and sign in.';
        if (text.querySelector('strong')) text.querySelector('strong').textContent = email || '';
    }
    var manual = $('verify-email-submit-btn');
    if (manual) manual.style.display = '';
    showView('view-verify-email');
}

/* ---------- Reset password (from the emailed link) ---------- */

function resetFormValid() {
    var pw = $('reset-password') ? $('reset-password').value : '';
    var c = $('reset-confirm') ? $('reset-confirm').value : '';
    return updateRules('reset-', pw, c) && !confirmProblem(pw, c, 'reset');
}

function initResetPasswordForm() {
    setupPasswordToggle('reset-password', 'reset-pw-toggle');
    setupPasswordToggle('reset-confirm', 'reset-confirm-toggle');
    var btn = $('reset-btn');
    var refresh = function() { if (btn && !btn.classList.contains('loading')) btn.disabled = !resetFormValid(); };
    var val = function(id) { return $(id) ? $(id).value : ''; };
    bindField('reset-password', 'reset-pw-msg', newPasswordProblem, function() {
        if (val('reset-confirm')) touchField('reset-confirm');
        refresh();
    });
    bindField('reset-confirm', 'reset-confirm-msg', function(v) { return confirmProblem(val('reset-password'), v, 'reset'); }, refresh);
    refresh();

    var form = $('reset-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('reset-alert');
        touchField('reset-password'); touchField('reset-confirm');
        if (!resetFormValid()) {
            if (!newPasswordProblem(val('reset-password'))) setFieldError('reset-password', 'reset-pw-msg', M.FIELD.passwordWeak);
            return;
        }
        if (!resetParams) { showLinkProblem('reset'); return; }
        submitting = true;
        setButtonLoading('reset-btn', true, 'Saving…');
        try {
            await API.confirmResetPassword(resetParams.token, resetParams.code, val('reset-password'));
            resetParams = null;
            form.reset();
            resetFieldTouch(['reset-password', 'reset-confirm']);
            showView('view-password-updated');
            setTimeout(function() {
                goToLoginWithEmail('');
                authToast(M.SUCCESS.reset);
            }, 2500);
        } catch (err) {
            var code = err && err.code;
            if (code === 'reset_link_invalid') showLinkProblem('reset');
            else if (code === 'password_reused' || code === 'password_weak' || code === 'password_spaces') {
                setFieldError('reset-password', 'reset-pw-msg', M.CODES[code]);
            } else setAlert('reset-alert', 'error', M.forError(err, 'forgot'));
        } finally {
            submitting = false;
            setButtonLoading('reset-btn', false, 'Set new password');
            refresh();
        }
    });
}

async function openResetLink(token, code) {
    // Show the verified step while the link is checked, then move to the new password form.
    if ($('verified-title')) $('verified-title').textContent = M.SUCCESS.verified;
    if ($('verified-text')) $('verified-text').textContent = 'Checking your reset link…';
    var btn = $('verified-continue-btn');
    if (btn) { btn.style.display = 'none'; btn.dataset.target = 'reset'; }
    showView('view-email-verified');
    try {
        var info = await API.resetLinkCheck(token);
        resetParams = { token: token, code: code };
        if ($('reset-email-hint')) $('reset-email-hint').textContent = info.email_hint || 'your account';
        if ($('verified-text')) $('verified-text').textContent = 'Now choose a new password.';
        setTimeout(function() { showView('view-reset-password'); if ($('reset-password')) $('reset-password').focus(); }, 1500);
    } catch (err) {
        // Any 4xx means the link itself is bad (expired, already used, or cut short by the mail app).
        if (err && err.status >= 400 && err.status < 500) showLinkProblem('reset');
        else {
            showView('view-login');
            setAlert('login-alert', 'error', M.forError(err, 'forgot'));
        }
    }
}

/** Links from emails and Google sign-in come back to this page with details in the address. */
function readAuthRedirect() {
    var q = new URLSearchParams(window.location.search);
    var h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (!h.toString() && !q.toString()) return null;
    // Remove codes and tokens from the address bar and history right away.
    history.replaceState(null, '', window.location.pathname);
    if (q.has('signedout') && !h.toString()) return null;      // the Android app opens the page like this after signing out
    // Google sign-in (#sso=1) leaves the session in the HttpOnly cookie; checkSession picks it up.
    var mode = q.get('mode');
    var forceAuth = mode === 'reset' || mode === 'verified' || mode === 'verify_failed';
    var after = function() {
        if (h.get('sso_error')) {
            // Google sign-in did not finish: say why (the text comes from our server; shown as plain text).
            var why = h.get('sso_error');
            setAlert('login-alert', 'error', why && why.length < 200 ? escapeHtml(why) : M.GENERIC);
        }
        if (mode === 'verified') {
            if ($('verified-title')) $('verified-title').textContent = "You're all set!";
            if ($('verified-text')) $('verified-text').textContent = 'Your email is verified. Sign in to continue (in the Dr. Sakhi app too).';
            var b = $('verified-continue-btn');
            if (b) { b.style.display = ''; b.dataset.target = 'login'; }
            verifiedEmail = q.get('email') || '';
            try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
            showView('view-email-verified');
        } else if (mode === 'verify_failed') {
            showLinkProblem('verify', q.get('email') || '', q.get('p') || '');
        } else if (mode === 'reset') {
            if (q.get('t') && q.get('code')) openResetLink(q.get('t'), q.get('code'));
            else showLinkProblem('reset');
        }
    };
    return { after: after, forceAuth: forceAuth };
}

/* ---------- Wiring ---------- */

function initAuth() {
    var wire = function(id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); };
    var toLogin = function() { goToLoginWithEmail($('login-email') ? $('login-email').value : ''); };
    wire('goto-signup',            function() { clearAlert('login-alert'); showView('view-signup'); refreshSignupButton(); });
    wire('goto-login-from-signup', function() { clearAlert('signup-alert'); toLogin(); });
    wire('goto-forgot',            function() { clearAlert('login-alert'); clearAlert('forgot-alert'); forgotStep('choose'); showView('view-forgot-password'); });
    wire('goto-login-from-forgot', function() { clearAlert('forgot-alert'); forgotStep('choose'); toLogin(); });
    wire('goto-login-from-verify', function() { try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {} toLogin(); });
    wire('goto-login-from-phone',  toLogin);
    wire('goto-login-from-expired', toLogin);
    wire('logout-btn',             function() { doLogout(); });
    wire('verified-continue-btn',  function() {
        if (!verifiedEmail) { toLogin(); return; }
        goToLoginWithEmail(verifiedEmail);
        setFieldOk('login-email', 'login-email-msg');
        if ($('login-email-msg')) $('login-email-msg').textContent = M.SUCCESS.verified;
        if ($('login-password')) $('login-password').focus();
    });
    wire('link-expired-btn', async function() {
        var btn = $('link-expired-btn');
        if (btn && btn.dataset.target === 'verify') {
            if (linkProblemEmail) {
                setButtonLoading('link-expired-btn', true, 'Sending…');
                try {
                    await API.resendVerification(linkProblemEmail);
                    authToast(M.SUCCESS.resend);
                    // Wait here for the new link: with a pending token the page moves on by itself once it is
                    // clicked; without one, "I've Verified — Sign In" takes them to sign in.
                    if (linkProblemPending) startVerificationWait(linkProblemEmail, linkProblemPending, null);
                    else showResentWait(linkProblemEmail);
                } catch (err) {
                    goToLoginWithEmail(linkProblemEmail);
                    setAlert('login-alert', 'error', M.forError(err, 'signup'));
                } finally {
                    setButtonLoading('link-expired-btn', false, 'Send a new link');
                }
            } else {
                toLogin();
                setAlert('login-alert', 'info', 'Sign in with your email and password, then tap "Resend link" to get a new verification link.');
            }
        } else {
            openForgot('');
        }
    });

    wire('clinics-other', function() { doLogout(); });
    listenToOtherTabs();
    initLoginForm();
    initGoogleSignIn();
    initSignupForm();
    initForgotPasswordForm();
    initResetPasswordForm();

    wire('signup-phone-verify-btn', function() {
        var m = $('signup-phone-msg');
        if (m) { m.className = 'auth-field-msg hint show'; m.textContent = '🔒 SMS verification is coming soon. You can sign up without it.'; }
    });

    // Fallback after long waits: try signing in with the details typed at sign up.
    wire('verify-email-submit-btn', async function() {
        clearAlert('verify-email-alert');
        if (!pendingVerificationCreds) { goToLoginWithEmail($('verify-email-field') ? $('verify-email-field').value : ''); return; }
        setButtonLoading('verify-email-submit-btn', true, 'Checking…');
        try {
            var res = await API.login(pendingVerificationCreds.email, pendingVerificationCreds.password);
            pendingVerificationCreds = null;
            stopPolling();
            try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
            await finalizeLogin(res);
        } catch (err) {
            if (err && err.code === 'email_not_verified') setAlert('verify-email-alert', 'warn', M.CODES.email_not_verified);
            else setAlert('verify-email-alert', 'error', M.forError(err, 'login'));
        } finally {
            setButtonLoading('verify-email-submit-btn', false, "I've Verified — Sign In");
        }
    });

    wire('verify-resend-btn', async function() {
        clearAlert('verify-email-alert');
        var field = $('verify-email-field');
        var email = field ? field.value : '';
        if (!email) return;
        startResendCountdown('verify-resend-btn', 'verify-resend-label');
        await resendVerificationFor(email, 'verify-email-alert', 'signup');
    });
}

document.addEventListener('DOMContentLoaded', initAuth);
window.AuthModule = { doLogout: doLogout, set switching(on) { switching = on; }, checkSession: checkSession, finalizeLogin: finalizeLogin, showView: showView };
