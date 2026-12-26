/**
 * errorMessages.js — every message shown on the Sign up, Login and Forgot password pages, in one place.
 * Change the wording here. The server sends a `code` (see backend/app/error_messages.py); raw Cognito
 * errors are never shown. Unknown errors fall back to "Something went wrong. Please try again."
 */
(function () {
    var GENERIC = 'Something went wrong. Please try again.';

    var FIELD = {
        emailEmpty: 'Please enter your email address.',
        emailInvalidSignup: 'Enter a valid email, like name@example.com.',
        emailInvalid: 'Enter a valid email address.',
        passwordEmptySignup: 'Please create a password.',
        passwordEmpty: 'Please enter your password.',
        passwordSpaces: 'Password cannot contain spaces.',
        passwordWeak: "Your password isn't strong enough yet. Please meet all the requirements above.",
        confirmEmpty: 'Please re-enter your password.',
        confirmEmptyReset: 'Please re-enter your new password.',
        mismatch: 'Passwords do not match.',
        nameEmpty: 'Please enter your full name.',
        clinicEmpty: 'Please enter your clinic name.',
        phoneInvalid: 'Enter a valid mobile number, or leave it empty.'
    };

    // Server codes -> text. Per page where the wording differs.
    var CODES = {
        email_invalid: 'Enter a valid email, like name@example.com.',
        account_exists: 'An account with this email already exists.',
        account_unverified: 'This email is waiting for verification.',
        password_weak: FIELD.passwordWeak,
        password_spaces: FIELD.passwordSpaces,
        verify_link_invalid: 'This link has expired or is invalid.',
        bad_credentials: 'Incorrect email or password. Please try again.',
        email_not_verified: 'Please verify your email before logging in.',
        login_too_many: 'Too many attempts. Please try again in a few minutes or reset your password.',
        account_disabled: 'This account has been disabled. Please contact support.',
        session_expired: 'Your session has expired. Please log in again.',
        session_revoked: 'You were signed out on this device. Please log in again.',
        access_revoked: 'Your access to this clinic was removed by the clinic administrator. Ask them if this is a mistake.',
        reauth_required: 'For your security, please enter your password again.',
        password_wrong: 'Your current password is wrong.',
        forbidden_role: "Your role in this clinic can't do this. Ask the clinic owner or an admin.",
        stale_version: 'Someone else changed this record after you opened it. Please reload it and make your change again.',
        reset_link_invalid: 'This reset link has expired or is invalid.',
        password_reused: "Choose a password you haven't used before.",
        too_many: 'Too many attempts. Please wait a few minutes and try again.',
        confirm_again: 'Please sign in again to confirm it is you. Then make your change.',
        clinic_updated: 'Your clinic is ready. Sign in again to see its new look.',
        server_error: GENERIC
    };

    var NETWORK = {
        signup: 'Something went wrong. Please check your connection and try again.',
        login: GENERIC,
        forgot: GENERIC
    };

    var SUCCESS = {
        signup: 'Account created! We sent a verification link to {email}.',
        waiting: 'Waiting for you to verify your email…',
        verified: 'Email verified ✓',
        resend: 'A new verification link has been sent.',
        login: 'Welcome back!',
        forgotSent: "If an account exists for this email, we've sent a reset link.",
        phoneSoon: '🔒 Phone reset is coming soon. Please use email.',
        reset: 'Password updated successfully 🎉 Please log in.'
    };

    /** The text for an error from API calls. `page` is signup, login or forgot. */
    function forError(err, page) {
        if (!err) return GENERIC;
        if (err.code === 'network' || err.status === 0) return NETWORK[page] || GENERIC;
        if (err.code && CODES[err.code]) {
            // Too many attempts on login has its own wording.
            if (page === 'login' && err.code === 'too_many') return CODES.login_too_many;
            return CODES[err.code];
        }
        if (err.status === 429) return page === 'login' ? CODES.login_too_many : CODES.too_many;
        if (err.status >= 500 || err.status === 0 || err.status === undefined) return NETWORK[page] || GENERIC;
        return GENERIC;
    }

    window.AuthMessages = { FIELD: FIELD, CODES: CODES, SUCCESS: SUCCESS, NETWORK: NETWORK, GENERIC: GENERIC, forError: forError };
})();
