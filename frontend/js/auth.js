/**
 * auth.js — DoctorSakhi / Move Better Physiotherapy Clinic
 * Complete Firebase Auth + Cloud Firestore + Local Welcome Email
 */

var AUTH_TOKEN_KEY = window.AUTH_TOKEN_KEY = 'mb_token';
var AUTH_USER_KEY  = window.AUTH_USER_KEY  = 'mb_user';
var RESEND_COOLDOWN_S = 60;
var pendingVerificationCreds = null;

var firebaseConfig = {
    apiKey: "AIzaSyApqRvVaVGGICpaxzVuIeOkuM44ywoAtIo",
    authDomain: "movebetterphysio-81990.firebaseapp.com",
    projectId: "movebetterphysio-81990",
    storageBucket: "movebetterphysio-81990.firebasestorage.app",
    messagingSenderId: "211694677119",
    appId: "1:211694677119:android:11ff3777b00428922da34a"
};

var fbAuth = null;
var fbDb   = null;

function ensureFirebase() {
    if (typeof firebase === 'undefined') {
        throw new Error('Firebase SDK load nathi thayu. Internet check karo.');
    }
    if (!firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
    }
    if (!fbAuth) fbAuth = firebase.auth();
    if (!fbDb)   fbDb   = firebase.firestore();
}

try { ensureFirebase(); } catch (e) { console.error(e.message); }

var API_BASE = (window.location.protocol === 'http:' || window.location.protocol === 'https:')
    ? ''
    : 'http://10.0.2.2:8000';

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

async function triggerLocalWelcomeEmail(email, fullName, clinicName) {
    try {
        var resp = await fetch(API_BASE + '/api/auth/send-welcome-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email, full_name: fullName || 'Doctor', clinic_name: clinicName || '' })
        });
        return resp.ok;
    } catch (e) {
        return false;
    }
}

async function finalizeFirebaseLogin(firebaseUser) {
    ensureFirebase();
    var uid = firebaseUser.uid;
    var email = firebaseUser.email || '';
    var docRef = fbDb.collection('users').doc(uid);
    var snap = await docRef.get();

    var fullName = firebaseUser.displayName || 'Doctor';
    var phone = firebaseUser.phoneNumber || '';
    var clinicName = '';
    var role = 'Admin';
    var welcomeSent = false;

    if (snap.exists) {
        var data = snap.data() || {};
        fullName = data.full_name || fullName;
        phone = data.phone || phone;
        clinicName = data.clinic_name || '';
        role = data.role || 'Admin';
        welcomeSent = !!data.welcome_email_sent;
    } else {
        await docRef.set({
            uid: uid,
            full_name: fullName,
            phone: phone,
            clinic_name: clinicName,
            email: email,
            role: role,
            welcome_email_sent: true,
            created_at: firebase.firestore.FieldValue.serverTimestamp()
        });
        welcomeSent = true;
        if (email) await triggerLocalWelcomeEmail(email, fullName, clinicName);
    }

    if (!welcomeSent && email) {
        var sent = await triggerLocalWelcomeEmail(email, fullName, clinicName);
        if (sent) await docRef.set({ welcome_email_sent: true }, { merge: true });
    }

    var token = await firebaseUser.getIdToken(true);
    var userObj = { sub: uid, id: uid, email: email, full_name: fullName, clinic_name: clinicName, phone_number: phone, role: role, email_verified: true };

    storeSession(token, userObj);

    var nameEl = $('current-user-name');
    if (nameEl) nameEl.textContent = fullName;
    var headerSub = document.querySelector('.header-info p');
    if (headerSub && clinicName) headerSub.textContent = fullName + ' · ' + clinicName;

    var authPage = $('auth-page');
    if (authPage) authPage.style.display = 'none';
    if (typeof setupAuthenticatedUI === 'function') setupAuthenticatedUI();
}

function storeSession(token, user) {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
    window.currentUser = user;
}

function showAuthPage() {
    var authPage = $('auth-page');
    var appPage  = $('app-section');
    if (authPage) authPage.style.display = 'flex';
    if (appPage)  appPage.style.display  = 'none';
    showView('view-login');
}

async function checkSession() {
    try {
        ensureFirebase();
        fbAuth.onAuthStateChanged(async function(user) {
            if (user) {
                await user.reload();
                if (user.emailVerified) {
                    try { await finalizeFirebaseLogin(user); return; } catch (e) {}
                }
            }
            localStorage.removeItem(AUTH_TOKEN_KEY);
            localStorage.removeItem(AUTH_USER_KEY);
            showAuthPage();
        });
    } catch (e) {
        showAuthPage();
    }
}

async function doLogout() {
    try { ensureFirebase(); await fbAuth.signOut(); } catch (e) {}
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    window.currentUser = null;
    showAuthPage();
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
            ensureFirebase();
            var cred = await fbAuth.signInWithEmailAndPassword(emailVal, pwVal);
            await cred.user.reload();
            if (!cred.user.emailVerified) {
                pendingVerificationCreds = { email: emailVal, password: pwVal };
                await fbAuth.signOut();
                if ($('verify-email-addr')) $('verify-email-addr').textContent = emailVal;
                showView('view-verify-email');
                setAlert('verify-email-alert', 'warn', 'Please verify your email first! Click the verification link sent to your inbox.');
                return;
            }
            await finalizeFirebaseLogin(cred.user);
        } catch (err) {
            var msg = err.message || 'Invalid email or password.';
            if (err.code === 'auth/user-not-found') msg = 'No account found with this email.';
            else if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') msg = 'Incorrect email or password.';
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
    
    btn.addEventListener('click', async function() {
        if (window.AndroidAuth) {
        window.AndroidAuth.googleSignIn();
        return;
    }
        clearAlert('login-alert');
        btn.disabled = true;
        var origHtml = btn.innerHTML;
        btn.innerHTML = '<span>Connecting to Google…</span>';
        try {
            ensureFirebase();
            var provider = new firebase.auth.GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account' });
            var cred = await fbAuth.signInWithPopup(provider);
            await finalizeFirebaseLogin(cred.user);
        } catch (err) {
            setAlert('login-alert', 'error', err.message || 'Google Sign-In failed.');
        } finally {
            btn.disabled = false;
            btn.innerHTML = origHtml;
        }
    });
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
            ensureFirebase();
            var cred = await fbAuth.createUserWithEmailAndPassword(emailCheck.val, pwVal);
            await cred.user.updateProfile({ displayName: nameCheck.val });

            await fbDb.collection('users').doc(cred.user.uid).set({
                uid: cred.user.uid,
                full_name: nameCheck.val,
                email: emailCheck.val,
                phone: fullPhone,
                clinic_name: clinicCheck.val,
                role: 'Admin',
                welcome_email_sent: false,
                created_at: firebase.firestore.FieldValue.serverTimestamp()
            });

            await cred.user.sendEmailVerification();
            pendingVerificationCreds = { email: emailCheck.val, password: pwVal };
            await fbAuth.signOut();

            if ($('verify-email-addr')) $('verify-email-addr').textContent = emailCheck.val;
            clearAlert('verify-email-alert');
            showView('view-verify-email');
            setAlert('verify-email-alert', 'success', 'Verification link sent! Click the link in your inbox, then click "I\'ve Verified — Sign In".');
        } catch (err) {
            var msg = err.message || 'Registration failed.';
            if (err.code === 'auth/email-already-in-use') msg = 'An account with this email already exists.';
            setAlert('signup-alert', 'error', msg);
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
            ensureFirebase();
            await fbAuth.sendPasswordResetEmail(emailCheck.val);
            setAlert('forgot-alert', 'success', 'Password reset link sent to ' + emailCheck.val + '! Check your inbox.');
            form.reset();
            startResendCountdown('forgot-resend-btn', 'forgot-resend-label');
        } catch (err) {
            setAlert('forgot-alert', 'error', err.message || 'Could not send reset email.');
        } finally {
            submitting = false;
            setButtonLoading('forgot-btn', false, 'Send reset link');
        }
    });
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

    wire('verify-email-submit-btn', async function() {
        clearAlert('verify-email-alert');
        if (!pendingVerificationCreds) {
            showView('view-login');
            setAlert('login-alert', 'info', 'Please sign in with your email and password.');
            return;
        }
        setButtonLoading('verify-email-submit-btn', true, 'Checking…');
        try {
            ensureFirebase();
            var cred = await fbAuth.signInWithEmailAndPassword(pendingVerificationCreds.email, pendingVerificationCreds.password);
            await cred.user.reload();
            if (!cred.user.emailVerified) {
                await fbAuth.signOut();
                setAlert('verify-email-alert', 'warn', 'Email not verified yet. Please click the link in your email inbox first.');
                return;
            }
            pendingVerificationCreds = null;
            await finalizeFirebaseLogin(cred.user);
        } catch (err) {
            setAlert('verify-email-alert', 'error', err.message || 'Verification failed.');
        } finally {
            setButtonLoading('verify-email-submit-btn', false, "I've Verified — Sign In");
        }
    });

    wire('verify-resend-btn', async function() {
        clearAlert('verify-email-alert');
        if (!pendingVerificationCreds) return;
        startResendCountdown('verify-resend-btn', 'verify-resend-label');
        try {
            ensureFirebase();
            var cred = await fbAuth.signInWithEmailAndPassword(pendingVerificationCreds.email, pendingVerificationCreds.password);
            await cred.user.sendEmailVerification();
            await fbAuth.signOut();
            setAlert('verify-email-alert', 'success', 'Verification link resent!');
        } catch (err) {
            setAlert('verify-email-alert', 'error', err.message || 'Could not resend link.');
        }
    });
}

document.addEventListener('DOMContentLoaded', initAuth);
window.AuthModule = { doLogout: doLogout, checkSession: checkSession };