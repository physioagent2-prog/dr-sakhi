/**
 * auth.js — DoctorSakhi / Move Better Physiotherapy Clinic
 * Sign-in against the Dr. Sakhi v1 backend, which uses Amazon Cognito for email verification links,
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

function validateEmail(val) {
    var v = val.trim().toLowerCase();
    if (!v) return { ok: false, msg: 'Email address is required.' };
    if (!EMAIL_RE.test(v)) return { ok: false, msg: 'Please enter a valid email address.' };
    return { ok: true, val: v };
}

function validatePassword(val) {
    if (!val) return { ok: false, msg: 'Password is required.' };
    if (val.length < 6) return { ok: false, msg: 'Password must be at least 6 characters.' };
    return { ok: true };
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
    var failed = Object.keys(checks).filter(function(k) { return !checks[k]; });
    if (failed.length > 0) {
        var labels = { length: '8+ characters', uppercase: 'uppercase', lowercase: 'lowercase', number: 'number', special: 'special character' };
        return { ok: false, checks: checks, msg: 'Missing: ' + failed.map(function(f) { return labels[f]; }).join(', ') + '.' };
    }
    return { ok: true, checks: checks };
}

function validateFullName(val) {
    var v = val.trim();
    if (!v || v.length < 2) return { ok: false, msg: 'Full name is required (min 2 chars).' };
    return { ok: true, val: v };
}

function validateClinicName(val) {
    var v = val.trim();
    if (!v || v.length < 2) return { ok: false, msg: 'Clinic name is required (min 2 chars).' };
    return { ok: true, val: v };
}


/* ---------- Live password checklist ---------- */

/** Ticks each rule as it is met. Returns true when every rule and the match are met. */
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
        if (icon) icon.textContent = pass ? '✓' : '○';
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
        role: u.role || 'Admin', email_verified: true
    };
}

function storeSession(token, user) {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    window.currentUser = user;
}

function showApp(user) {
    var nameEl = $('current-user-name');
    if (nameEl) nameEl.textContent = user.full_name;
    var headerSub = document.querySelector('.header-info p');
    if (headerSub && user.clinic_name) headerSub.textContent = user.full_name + ' · ' + user.clinic_name;
    var authPage = $('auth-page');
    if (authPage) authPage.style.display = 'none';
    if (typeof setupAuthenticatedUI === 'function') setupAuthenticatedUI();
}

/** Sign in with the v1 backend and open the app. */
async function finalizeLogin(tokenResponse) {
    var user = toSessionUser(tokenResponse.user);
    storeSession(tokenResponse.access_token, user);
    if (window.AndroidBridge && typeof window.AndroidBridge.onLogin === 'function') {
        try { window.AndroidBridge.onLogin(tokenResponse.access_token, JSON.stringify(user)); } catch (e) {}
    }
    showApp(user);
}

function showAuthPage() {
    var authPage = $('auth-page');
    var appPage  = $('app-section');
    if (authPage) authPage.style.display = 'flex';
    if (appPage)  appPage.style.display  = 'none';
    showView('view-login');
}

function clearSession() {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    window.currentUser = null;
}

var loggingOut = false;
async function doLogout() {
    if (loggingOut) return;
    loggingOut = true;
    clearSession();
    if (window.AndroidBridge && typeof window.AndroidBridge.logout === 'function') {
        try { window.AndroidBridge.logout(); } catch (e) {}
    }
    showAuthPage();
    loggingOut = false;
}


/* ---------- Session ---------- */

/** On page load: links from emails win; otherwise a saved, still valid token goes straight into the app. */
async function checkSession() {
    var redirect = readAuthRedirect();
    var token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (redirect && redirect.forceAuth) { showAuthPage(); redirect.after(); return; }
    if (!token) {
        showAuthPage();
        if (redirect) redirect.after(); else resumePendingVerification();
        return;
    }
    try {
        var me = await API.me();
        var user = toSessionUser(me);
        storeSession(token, user);
        if (window.AndroidBridge && typeof window.AndroidBridge.onLogin === 'function') {
            try { window.AndroidBridge.onLogin(token, JSON.stringify(user)); } catch (e) {}
        }
        showApp(user);
    } catch (e) {
        clearSession();
        showAuthPage();
        if (redirect) redirect.after();
    }
}

/* ---------- Login ---------- */

function showLoginResend(show) {
    var row = $('login-resend-row');
    if (row) row.style.display = show ? 'flex' : 'none';
}

function initLoginForm() {
    setupPasswordToggle('login-password', 'login-pw-toggle');
    var form = $('login-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('login-alert');
        showLoginResend(false);
        clearField('login-email', 'login-email-msg');
        clearField('login-password', 'login-pw-msg');

        var emailVal = ($('login-email') ? $('login-email').value : '').trim().toLowerCase();
        var pwVal = $('login-password') ? $('login-password').value : '';
        var emailCheck = validateEmail(emailVal);
        if (!emailCheck.ok) { setFieldError('login-email', 'login-email-msg', emailCheck.msg); return; }
        if (!pwVal) { setFieldError('login-password', 'login-pw-msg', 'Password is required.'); return; }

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
                setAlert('login-alert', 'warn', 'Please verify your email first. Click the link we emailed you, or get a new one.');
                showLoginResend(true);
            } else if (err && err.status === 401) {
                setAlert('login-alert', 'error', 'Incorrect email or password. Please try again.');
            } else if (err && err.status === 429) {
                setAlert('login-alert', 'error', err.message);
            } else {
                setAlert('login-alert', 'error', (err && err.message) || 'Could not sign in. Please try again.');
            }
        } finally {
            submitting = false;
            setButtonLoading('login-btn', false, 'Sign in');
        }
    });

    var resend = $('login-resend-btn');
    if (resend) resend.addEventListener('click', async function() {
        var email = ($('login-email') ? $('login-email').value : '').trim().toLowerCase();
        if (!validateEmail(email).ok) return;
        startResendCountdown('login-resend-btn', 'login-resend-label');
        try {
            await API.resendVerification(email);
            setAlert('login-alert', 'success', 'A new verification link is on its way to ' + email + '. Check your inbox (and spam folder).');
        } catch (err) {
            setAlert('login-alert', 'error', (err && err.message) || 'Could not resend the link.');
        }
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

var signupEmailState = { value: '', ok: false, message: '' };

async function checkSignupEmail(force) {
    var input = $('signup-email');
    var v = (input ? input.value : '').trim().toLowerCase();
    var basic = validateEmail(v);
    if (!basic.ok) {
        signupEmailState = { value: v, ok: false, message: 'Please fill a correct email ID.' };
        if (v || force) setFieldError('signup-email', 'signup-email-msg', signupEmailState.message);
        return false;
    }
    if (signupEmailState.value === v && signupEmailState.checked) {
        if (!signupEmailState.ok) setFieldError('signup-email', 'signup-email-msg', signupEmailState.message);
        return signupEmailState.ok;
    }
    var msgEl = $('signup-email-msg');
    if (msgEl) { msgEl.className = 'auth-field-msg hint show'; msgEl.textContent = 'Checking email…'; }
    try {
        var r = await API.checkEmail(v);
        signupEmailState = { value: v, ok: !!r.ok, message: r.message || 'Please fill a correct email ID.', checked: true };
    } catch (e) {
        // Can't reach the check: let the server decide on submit.
        signupEmailState = { value: v, ok: true, message: '', checked: false };
    }
    if (($('signup-email') ? $('signup-email').value : '').trim().toLowerCase() !== v) return false;  // changed meanwhile
    if (signupEmailState.ok) setFieldOk('signup-email', 'signup-email-msg');
    else setFieldError('signup-email', 'signup-email-msg', signupEmailState.message);
    return signupEmailState.ok;
}

function signupRulesMet() {
    return updateRules('', $('signup-password') ? $('signup-password').value : '', $('signup-confirm') ? $('signup-confirm').value : '');
}

function refreshSignupButton() {
    var btn = $('signup-btn');
    if (btn && !btn.classList.contains('loading')) btn.disabled = !signupRulesMet();
}

function initSignupForm() {
    setupPasswordToggle('signup-password', 'signup-pw-toggle');
    setupPasswordToggle('signup-confirm', 'signup-confirm-toggle');

    var pwInput = $('signup-password');
    var confirmInput = $('signup-confirm');
    var onPw = function() {
        updateStrengthBar(pwInput ? pwInput.value : '');
        refreshSignupButton();
        if (confirmInput && confirmInput.value) {
            if (confirmInput.value === pwInput.value) setFieldOk('signup-confirm', 'signup-confirm-msg');
            else setFieldError('signup-confirm', 'signup-confirm-msg', 'Passwords do not match.');
        } else {
            clearField('signup-confirm', 'signup-confirm-msg');
        }
    };
    if (pwInput) { pwInput.addEventListener('input', onPw); pwInput.addEventListener('focus', function() { updateStrengthBar(pwInput.value); }); }
    if (confirmInput) confirmInput.addEventListener('input', onPw);
    refreshSignupButton();

    var emailInput = $('signup-email');
    if (emailInput) {
        emailInput.addEventListener('blur', function() { if (emailInput.value.trim()) checkSignupEmail(false); });
        emailInput.addEventListener('input', function() { clearField('signup-email', 'signup-email-msg'); });
    }

    var form = $('signup-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('signup-alert');
        var valid = true;

        var nameCheck = validateFullName($('signup-name') ? $('signup-name').value : '');
        if (!nameCheck.ok) { setFieldError('signup-name', 'signup-name-msg', nameCheck.msg); valid = false; }
        else setFieldOk('signup-name', 'signup-name-msg');

        var phoneCode = $('signup-phone-code') ? $('signup-phone-code').value : '+91';
        var phoneNum = ($('signup-phone-num') ? $('signup-phone-num').value : '').replace(/[\s\-()]/g, '');
        if (phoneNum && !/^\d{7,15}$/.test(phoneNum)) {
            setFieldError('signup-phone-num', 'signup-phone-msg', 'Enter a valid mobile number, or leave it empty.');
            valid = false;
        }
        var fullPhone = phoneNum ? phoneCode + phoneNum : '';

        var clinicCheck = validateClinicName($('signup-clinic') ? $('signup-clinic').value : '');
        if (!clinicCheck.ok) { setFieldError('signup-clinic', 'signup-clinic-msg', clinicCheck.msg); valid = false; }
        else setFieldOk('signup-clinic', 'signup-clinic-msg');

        var pwVal = $('signup-password') ? $('signup-password').value : '';
        if (!signupRulesMet()) { setFieldError('signup-password', 'signup-pw-msg', 'Meet every password rule below.'); valid = false; }
        else clearField('signup-password', 'signup-pw-msg');

        var consent = $('signup-consent') ? $('signup-consent').checked : false;
        if (!consent) { setAlert('signup-alert', 'warn', 'Please accept the Terms of Service and Privacy Policy.'); valid = false; }

        submitting = true;
        setButtonLoading('signup-btn', true, 'Checking…');
        var emailOk = await checkSignupEmail(true);
        if (!emailOk) {
            valid = false;
            if ($('signup-email')) $('signup-email').focus();
        }
        if (!valid) {
            submitting = false;
            setButtonLoading('signup-btn', false, 'Create account');
            refreshSignupButton();
            return;
        }

        var emailVal = signupEmailState.value;
        setButtonLoading('signup-btn', true, 'Creating account…');
        try {
            rememberClinicName(emailVal, clinicCheck.val);
            var res = await API.signup(emailVal, pwVal, nameCheck.val, fullPhone, clinicCheck.val);
            if (res && res.access_token) {
                await finalizeLogin(res);
            } else {
                form.reset();
                updateStrengthBar('');
                startVerificationWait(emailVal, res.pending_token, pwVal);
            }
        } catch (err) {
            if (err && err.code === 'bad_email') {
                setFieldError('signup-email', 'signup-email-msg', err.message);
            } else if (err && err.status === 409) {
                setFieldError('signup-email', 'signup-email-msg', 'An account with this email already exists.');
                setAlert('signup-alert', 'info', 'This email already has an account. Sign in instead, or use "Forgot password?".');
            } else {
                setAlert('signup-alert', 'error', (err && err.message) || 'Registration failed. Please try again.');
            }
        } finally {
            submitting = false;
            setButtonLoading('signup-btn', false, 'Create account');
            refreshSignupButton();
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
        if (title) title.textContent = 'Check your inbox';
        if (text) text.innerHTML = 'Check your inbox and click the verify link we sent to<br><strong style="color:#0f172a;"></strong>.<br>This page continues by itself once your email is verified.';
        if (text && text.querySelector('strong')) text.querySelector('strong').textContent = email || '';
        if (field) { field.classList.add('is-invalid'); field.classList.remove('is-valid'); }
        if (msg) { msg.className = 'auth-field-msg error show'; msg.textContent = 'Email not verified'; }
    } else {
        if (icon) { icon.className = 'auth-wait-icon done'; icon.textContent = '✓'; }
        if (title) title.textContent = 'Email verified!';
        if (text) text.textContent = 'Taking you to sign in…';
        if (field) { field.classList.remove('is-invalid'); field.classList.add('is-valid'); }
        if (msg) { msg.className = 'auth-field-msg show success'; msg.textContent = '✓ Email verified'; }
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
            if (err && err.status === 400) {
                setAlert('verify-email-alert', 'error', err.message);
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
        showView('view-login');
        showLoginResend(false);
        var le = $('login-email');
        if (le) le.value = email;
        setFieldOk('login-email', 'login-email-msg');
        var m = $('login-email-msg');
        if (m) m.textContent = '✓ Email verified';
        setAlert('login-alert', 'success', 'Your email is verified. Sign in with your password.');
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
}

var lastForgotEmail = '';

async function sendResetLink(email) {
    var res = await API.forgotPassword(email);
    lastForgotEmail = email;
    if ($('forgot-sent-email')) $('forgot-sent-email').textContent = email;
    forgotStep('sent');
    startResendCountdown('forgot-resend-btn', 'forgot-resend-label');
    return res;
}

function initForgotPasswordForm() {
    var optEmail = $('forgot-opt-email');
    if (optEmail) optEmail.addEventListener('click', function() {
        clearAlert('forgot-alert');
        forgotStep('email');
        var le = $('login-email'), fe = $('forgot-email');
        if (fe && le && !fe.value) fe.value = le.value;
        if (fe) fe.focus();
    });
    var form = $('forgot-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('forgot-alert');
        clearField('forgot-email', 'forgot-email-msg');
        var emailCheck = validateEmail($('forgot-email') ? $('forgot-email').value : '');
        if (!emailCheck.ok) { setFieldError('forgot-email', 'forgot-email-msg', 'Please fill a correct email ID.'); return; }
        submitting = true;
        setButtonLoading('forgot-btn', true, 'Sending…');
        try {
            await sendResetLink(emailCheck.val);
            form.reset();
        } catch (err) {
            setAlert('forgot-alert', 'error', (err && err.message) || 'Could not send the reset link. Please try again.');
        } finally {
            submitting = false;
            setButtonLoading('forgot-btn', false, 'Send reset link');
        }
    });
    var resend = $('forgot-resend-btn');
    if (resend) resend.addEventListener('click', async function() {
        if (!lastForgotEmail) return;
        clearAlert('forgot-alert');
        try {
            await sendResetLink(lastForgotEmail);
            setAlert('forgot-alert', 'success', 'Sent again. Check your inbox and spam folder.');
        } catch (err) {
            setAlert('forgot-alert', 'error', (err && err.message) || 'Could not resend.');
        }
    });
}

/* ---------- Reset password (from the emailed link) ---------- */

function showLinkProblem(kind) {
    var title = $('link-expired-title'), text = $('link-expired-text'), btn = $('link-expired-btn');
    var lbl = btn ? btn.querySelector('.auth-btn-label') : null;
    if (kind === 'verify-expired' || kind === 'verify-invalid') {
        if (title) title.textContent = kind === 'verify-expired' ? 'This verification link has expired' : 'This verification link is not valid';
        if (text) text.textContent = 'No problem. Sign in with your email and password, then tap "Resend link" to get a new one.';
        if (lbl) lbl.textContent = 'Go to sign in';
        if (btn) btn.dataset.target = 'login';
    } else {
        if (title) title.textContent = kind === 'reset-invalid' ? 'This reset link is not valid' : 'This reset link has expired';
        if (text) text.textContent = 'For your security, reset links work once and only for 1 hour. Request a new link and use it within the hour.';
        if (lbl) lbl.textContent = 'Request a new link';
        if (btn) btn.dataset.target = 'forgot';
    }
    showView('view-link-expired');
}

function resetRulesMet() {
    return updateRules('reset-', $('reset-password') ? $('reset-password').value : '', $('reset-confirm') ? $('reset-confirm').value : '');
}

function initResetPasswordForm() {
    setupPasswordToggle('reset-password', 'reset-pw-toggle');
    setupPasswordToggle('reset-confirm', 'reset-confirm-toggle');
    var btn = $('reset-btn');
    var refresh = function() { if (btn && !btn.classList.contains('loading')) btn.disabled = !resetRulesMet(); };
    ['reset-password', 'reset-confirm'].forEach(function(id) { var el = $(id); if (el) el.addEventListener('input', refresh); });
    refresh();

    var form = $('reset-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('reset-alert');
        if (!resetRulesMet()) { setAlert('reset-alert', 'warn', 'Meet every password rule first.'); return; }
        if (!resetParams) { showLinkProblem('reset-invalid'); return; }
        submitting = true;
        setButtonLoading('reset-btn', true, 'Saving…');
        try {
            await API.confirmResetPassword(resetParams.token, resetParams.code, $('reset-password').value);
            resetParams = null;
            form.reset();
            refresh();
            showView('view-password-updated');
            setTimeout(function() {
                showView('view-login');
                setAlert('login-alert', 'success', 'Password updated 🎉 Sign in with your new password.');
            }, 2500);
        } catch (err) {
            if (err && (err.status === 410 || err.status === 400) && /link/.test(err.code || '')) {
                showLinkProblem(err.code === 'link_invalid' ? 'reset-invalid' : 'reset-expired');
            } else {
                setAlert('reset-alert', 'error', (err && err.message) || 'Could not change the password.');
            }
        } finally {
            submitting = false;
            setButtonLoading('reset-btn', false, 'Set new password');
            refresh();
        }
    });
}

async function openResetLink(token, code) {
    // Show the verified step while the link is checked, then move to the new password form.
    if ($('verified-title')) $('verified-title').textContent = 'Email verified ✅';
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
        showLinkProblem(err && err.code === 'link_invalid' ? 'reset-invalid' : 'reset-expired');
    }
}

/** Links from emails and Google sign-in come back to this page with details in the address. */
function readAuthRedirect() {
    var q = new URLSearchParams(window.location.search);
    var h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (!h.toString() && !q.toString()) return null;
    // Remove codes and tokens from the address bar and history right away.
    history.replaceState(null, '', window.location.pathname);
    if (h.get('sso_token')) localStorage.setItem(AUTH_TOKEN_KEY, h.get('sso_token'));
    var mode = q.get('mode');
    var forceAuth = mode === 'reset' || mode === 'verified' || mode === 'verify_failed';
    var after = function() {
        if (h.get('sso_error')) setAlert('login-alert', 'error', h.get('sso_error'));
        if (mode === 'verified') {
            if ($('verified-title')) $('verified-title').textContent = "You're all set!";
            if ($('verified-text')) $('verified-text').textContent = 'Your email is verified. You can return to the app.';
            var b = $('verified-continue-btn');
            if (b) { b.style.display = ''; b.dataset.target = 'login'; }
            showView('view-email-verified');
        } else if (mode === 'verify_failed') {
            showLinkProblem(q.get('reason') === 'expired' ? 'verify-expired' : 'verify-invalid');
        } else if (mode === 'reset') {
            if (q.get('t') && q.get('code')) openResetLink(q.get('t'), q.get('code'));
            else showLinkProblem('reset-invalid');
        }
    };
    return { after: after, forceAuth: forceAuth };
}

/* ---------- Wiring ---------- */

function initAuth() {
    var wire = function(id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); };
    var toLogin = function() { stopPolling(); clearAlert('login-alert'); showLoginResend(false); showView('view-login'); };
    wire('goto-signup',            function() { clearAlert('login-alert'); showView('view-signup'); refreshSignupButton(); });
    wire('goto-login-from-signup', function() { clearAlert('signup-alert'); toLogin(); });
    wire('goto-forgot',            function() { clearAlert('login-alert'); clearAlert('forgot-alert'); forgotStep('choose'); showView('view-forgot-password'); });
    wire('goto-login-from-forgot', function() { clearAlert('forgot-alert'); forgotStep('choose'); toLogin(); });
    wire('goto-login-from-verify', function() { try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {} toLogin(); });
    wire('goto-login-from-phone',  toLogin);
    wire('goto-login-from-expired', toLogin);
    wire('logout-btn',             doLogout);
    wire('verified-continue-btn',  function() { toLogin(); });
    wire('link-expired-btn', function() {
        var btn = $('link-expired-btn');
        if (btn && btn.dataset.target === 'forgot') { clearAlert('forgot-alert'); forgotStep('email'); showView('view-forgot-password'); }
        else toLogin();
    });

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
        if (!pendingVerificationCreds) { toLogin(); return; }
        setButtonLoading('verify-email-submit-btn', true, 'Checking…');
        try {
            var res = await API.login(pendingVerificationCreds.email, pendingVerificationCreds.password);
            pendingVerificationCreds = null;
            stopPolling();
            try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
            await finalizeLogin(res);
        } catch (err) {
            if (err && err.code === 'email_not_verified') setAlert('verify-email-alert', 'warn', 'Email not verified yet. Please click the link in your email first.');
            else setAlert('verify-email-alert', 'error', (err && err.message) || 'Could not sign in.');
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
        try {
            await API.resendVerification(email);
            setAlert('verify-email-alert', 'success', 'New link sent. Check your inbox (and spam folder).');
        } catch (err) {
            setAlert('verify-email-alert', 'error', (err && err.message) || 'Could not resend the link.');
        }
    });
}

document.addEventListener('DOMContentLoaded', initAuth);
window.AuthModule = { doLogout: doLogout, checkSession: checkSession };
