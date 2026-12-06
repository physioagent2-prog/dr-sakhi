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

var pendingVerificationCreds = null;
var resetParams = null;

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
    var checks = {
        length: val.length >= 8,
        uppercase: /[A-Z]/.test(val),
        lowercase: /[a-z]/.test(val),
        number: /\d/.test(val),
        special: /[!@#$%^&*(),.?":{}|<>_\-\[\]\\\/\'\`;~+=]/.test(val)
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

function updateStrengthMeter(password) {
    var wrap = $('signup-strength-wrap');
    var fill = $('signup-strength-fill');
    var lbl  = $('signup-strength-label');
    if (!wrap || !fill || !lbl) return;
    if (!password) { wrap.classList.remove('show'); return; }
    wrap.classList.add('show');

    var res = validateStrongPassword(password);
    var checks = res.checks || {};
    var score = Object.keys(checks).filter(function(k) { return checks[k]; }).length;
    var levels = [
        { pct: 10, color: '#dc2626', text: 'Very weak' },
        { pct: 30, color: '#dc2626', text: 'Weak' },
        { pct: 55, color: '#d97706', text: 'Fair' },
        { pct: 78, color: '#16a34a', text: 'Strong' },
        { pct: 100, color: '#16a34a', text: 'Very strong' }
    ];
    var level = levels[Math.max(0, score - 1)] || levels[0];
    fill.style.width = level.pct + '%';
    fill.style.background = level.color;
    lbl.textContent = level.text;
    lbl.style.color = level.color;

    var map = { 'ck-length': checks.length, 'ck-upper': checks.uppercase, 'ck-lower': checks.lowercase, 'ck-number': checks.number, 'ck-special': checks.special };
    Object.keys(map).forEach(function(id) {
        var el = $(id);
        if (!el) return;
        var pass = !!map[id];
        el.classList.toggle('pass', pass);
        el.classList.toggle('fail', !pass);
        var icon = el.querySelector('.ck');
        if (icon) icon.textContent = pass ? '✓' : '○';
    });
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

/** On page load: if a saved token is still valid, go straight into the app. */
async function checkSession() {
    var afterRedirect = readAuthRedirect();
    var token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) { showAuthPage(); if (afterRedirect) afterRedirect(); return; }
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
        if (afterRedirect) afterRedirect();
    }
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

function initLoginForm() {
    setupPasswordToggle('login-password', 'login-pw-toggle');
    var form = $('login-form');
    if (!form) return;
    var submitting = false;

    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('login-alert');
        clearField('login-email', 'login-email-msg');
        clearField('login-password', 'login-pw-msg');

        var emailVal = ($('login-email') ? $('login-email').value : '').trim().toLowerCase();
        var pwVal = $('login-password') ? $('login-password').value : '';

        var emailCheck = validateEmail(emailVal);
        if (!emailCheck.ok) { setFieldError('login-email', 'login-email-msg', emailCheck.msg); return; }
        var pwCheck = validatePassword(pwVal);
        if (!pwCheck.ok) { setFieldError('login-password', 'login-pw-msg', pwCheck.msg); return; }

        submitting = true;
        setButtonLoading('login-btn', true, 'Signing in…');
        try {
            var res = await API.login(emailVal, pwVal);
            await finalizeLogin(res);
        } catch (err) {
            if (err && err.code === 'email_not_verified') {
                showVerifyEmail(emailVal, pwVal, 'warn', 'Please verify your email first! Click the verification link sent to your inbox.');
                return;
            }
            var msg = (err && err.message) || 'Incorrect email or password.';
            if (err && err.status === 401) msg = 'Incorrect email or password.';
            setAlert('login-alert', 'error', msg);
        } finally {
            submitting = false;
            setButtonLoading('login-btn', false, 'Sign in');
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

function showVerifyEmail(email, password, type, msg) {
    pendingVerificationCreds = { email: email, password: password };
    if ($('verify-email-addr')) $('verify-email-addr').textContent = email;
    clearAlert('verify-email-alert');
    showView('view-verify-email');
    if (msg) setAlert('verify-email-alert', type, msg);
}

function initSignupForm() {
    setupPasswordToggle('signup-password', 'signup-pw-toggle');
    setupPasswordToggle('signup-confirm', 'signup-confirm-toggle');

    var pwInput = $('signup-password');
    if (pwInput) pwInput.addEventListener('input', function() { updateStrengthMeter(pwInput.value); });

    var confirmInput = $('signup-confirm');
    if (confirmInput) {
        confirmInput.addEventListener('input', function() {
            var pw = $('signup-password') ? $('signup-password').value : '';
            if (!confirmInput.value) { clearField('signup-confirm', 'signup-confirm-msg'); return; }
            if (confirmInput.value === pw) setFieldOk('signup-confirm', 'signup-confirm-msg');
            else setFieldError('signup-confirm', 'signup-confirm-msg', 'Passwords do not match.');
        });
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

        var emailCheck = validateEmail($('signup-email') ? $('signup-email').value : '');
        if (!emailCheck.ok) { setFieldError('signup-email', 'signup-email-msg', emailCheck.msg); valid = false; }
        else setFieldOk('signup-email', 'signup-email-msg');

        var phoneCode = $('signup-phone-code') ? $('signup-phone-code').value : '+91';
        var phoneNum = ($('signup-phone-num') ? $('signup-phone-num').value : '').replace(/[\s\-()]/g, '');
        if (!phoneNum || phoneNum.length < 7) {
            setFieldError('signup-phone-num', 'signup-phone-msg', 'Valid mobile number is required.');
            valid = false;
        } else {
            setFieldOk('signup-phone-num', 'signup-phone-msg');
        }
        var fullPhone = phoneCode + phoneNum;

        var clinicCheck = validateClinicName($('signup-clinic') ? $('signup-clinic').value : '');
        if (!clinicCheck.ok) { setFieldError('signup-clinic', 'signup-clinic-msg', clinicCheck.msg); valid = false; }
        else setFieldOk('signup-clinic', 'signup-clinic-msg');

        var pwVal = $('signup-password') ? $('signup-password').value : '';
        var pwCheck = validateStrongPassword(pwVal);
        if (!pwCheck.ok) { setFieldError('signup-password', 'signup-pw-msg', pwCheck.msg); valid = false; }

        var confirmVal = $('signup-confirm') ? $('signup-confirm').value : '';
        if (!confirmVal || confirmVal !== pwVal) {
            setFieldError('signup-confirm', 'signup-confirm-msg', 'Passwords do not match.');
            valid = false;
        }

        var consent = $('signup-consent') ? $('signup-consent').checked : false;
        if (!consent) {
            setAlert('signup-alert', 'warn', 'Please accept the Terms of Service and Privacy Policy.');
            valid = false;
        }

        if (!valid) return;

        submitting = true;
        setButtonLoading('signup-btn', true, 'Creating account…');
        try {
            rememberClinicName(emailCheck.val, clinicCheck.val);
            var res = await API.signup(emailCheck.val, pwVal, nameCheck.val, fullPhone, clinicCheck.val);
            if (res && res.access_token) {
                await finalizeLogin(res);
            } else {
                showVerifyEmail(emailCheck.val, pwVal, 'success',
                    'Verification link sent! Click the link in your inbox, then click "I\'ve Verified — Sign In".');
            }
        } catch (err) {
            setAlert('signup-alert', 'error', (err && err.message) || 'Registration failed.');
        } finally {
            submitting = false;
            setButtonLoading('signup-btn', false, 'Create account');
        }
    });
}

function initForgotPasswordForm() {
    var form = $('forgot-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('forgot-alert');
        var emailCheck = validateEmail($('forgot-email') ? $('forgot-email').value : '');
        if (!emailCheck.ok) { setFieldError('forgot-email', 'forgot-email-msg', emailCheck.msg); return; }
        submitting = true;
        setButtonLoading('forgot-btn', true, 'Sending…');
        try {
            var res = await API.forgotPassword(emailCheck.val);
            setAlert('forgot-alert', 'success', (res && res.message) || ('Password reset link sent to ' + emailCheck.val + '! Check your inbox.'));
            form.reset();
            startResendCountdown('forgot-resend-btn', 'forgot-resend-label');
        } catch (err) {
            setAlert('forgot-alert', 'error', (err && err.message) || 'Could not send reset email.');
        } finally {
            submitting = false;
            setButtonLoading('forgot-btn', false, 'Send reset link');
        }
    });
}

function initResetPasswordForm() {
    setupPasswordToggle('reset-password', 'reset-pw-toggle');
    setupPasswordToggle('reset-confirm', 'reset-confirm-toggle');
    var form = $('reset-form');
    if (!form) return;
    var submitting = false;
    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (submitting) return;
        clearAlert('reset-alert');
        var pw = $('reset-password') ? $('reset-password').value : '';
        var confirmVal = $('reset-confirm') ? $('reset-confirm').value : '';
        var pwCheck = validateStrongPassword(pw);
        if (!pwCheck.ok) { setFieldError('reset-password', 'reset-pw-msg', pwCheck.msg); return; }
        clearField('reset-password', 'reset-pw-msg');
        if (pw !== confirmVal) { setFieldError('reset-confirm', 'reset-confirm-msg', 'Passwords do not match.'); return; }
        if (!resetParams) { showView('view-forgot-password'); return; }
        submitting = true;
        setButtonLoading('reset-btn', true, 'Saving…');
        try {
            await API.confirmResetPassword(resetParams.email, resetParams.code, pw);
            var email = resetParams.email;
            resetParams = null;
            form.reset();
            showView('view-login');
            if ($('login-email')) $('login-email').value = email;
            setAlert('login-alert', 'success', 'Password changed! Sign in with your new password.');
        } catch (err) {
            setAlert('reset-alert', 'error', (err && err.message) || 'Could not change the password.');
        } finally {
            submitting = false;
            setButtonLoading('reset-btn', false, 'Set new password');
        }
    });
}

/** Links from emails and Google sign-in come back to this page with details in the address. */
function readAuthRedirect() {
    var q = new URLSearchParams(window.location.search);
    var h = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    var handled = false;
    if (h.get('sso_token')) {
        localStorage.setItem(AUTH_TOKEN_KEY, h.get('sso_token'));
        handled = true;
    }
    var after = function() {
        if (h.get('sso_error')) setAlert('login-alert', 'error', h.get('sso_error'));
        if (q.get('verified') === '1') {
            if ($('login-email') && q.get('email')) $('login-email').value = q.get('email');
            setAlert('login-alert', 'success', 'Email verified! You can sign in now.');
        }
        if (q.get('verify_error')) setAlert('login-alert', 'error', q.get('verify_error'));
        if (q.get('mode') === 'reset' && q.get('email') && q.get('code')) {
            resetParams = { email: q.get('email'), code: q.get('code') };
            showView('view-reset-password');
        }
    };
    if (h.toString() || q.toString()) {
        handled = true;
        history.replaceState(null, '', window.location.pathname);
    }
    return handled ? after : null;
}

function initAuth() {
    var wire = function(id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); };
    wire('goto-signup',            function() { clearAlert('login-alert');  showView('view-signup'); });
    wire('goto-login-from-signup', function() { clearAlert('signup-alert'); showView('view-login'); });
    wire('goto-forgot',            function() { clearAlert('login-alert');  showView('view-forgot-password'); });
    wire('goto-login-from-forgot', function() { clearAlert('forgot-alert'); showView('view-login'); });
    wire('goto-login-from-verify', function() { showView('view-login'); });
    wire('goto-login-from-phone',  function() { showView('view-login'); });
    wire('logout-btn',             doLogout);

    initLoginForm();
    initGoogleSignIn();
    initSignupForm();
    initForgotPasswordForm();
    initResetPasswordForm();

    wire('signup-phone-verify-btn', function() {
        var m = $('signup-phone-msg');
        if (m) { m.className = 'auth-field-msg hint show'; m.textContent = 'SMS verification is coming soon. You can sign up without it.'; }
    });

    wire('verify-email-submit-btn', async function() {
        clearAlert('verify-email-alert');
        if (!pendingVerificationCreds) {
            showView('view-login');
            setAlert('login-alert', 'info', 'Please sign in with your email and password.');
            return;
        }
        setButtonLoading('verify-email-submit-btn', true, 'Checking…');
        try {
            var res = await API.login(pendingVerificationCreds.email, pendingVerificationCreds.password);
            pendingVerificationCreds = null;
            await finalizeLogin(res);
        } catch (err) {
            if (err && err.code === 'email_not_verified') {
                setAlert('verify-email-alert', 'warn', 'Email not verified yet. Please click the link in your email inbox first.');
            } else {
                setAlert('verify-email-alert', 'error', (err && err.message) || 'Verification failed.');
            }
        } finally {
            setButtonLoading('verify-email-submit-btn', false, "I've Verified — Sign In");
        }
    });

    wire('verify-resend-btn', async function() {
        clearAlert('verify-email-alert');
        if (!pendingVerificationCreds) return;
        startResendCountdown('verify-resend-btn', 'verify-resend-label');
        try {
            var res = await API.resendVerification(pendingVerificationCreds.email);
            setAlert('verify-email-alert', 'success', (res && res.message) || 'Verification link resent!');
        } catch (err) {
            setAlert('verify-email-alert', 'error', (err && err.message) || 'Could not resend link.');
        }
    });
}

document.addEventListener('DOMContentLoaded', initAuth);
window.AuthModule = { doLogout: doLogout, checkSession: checkSession };
