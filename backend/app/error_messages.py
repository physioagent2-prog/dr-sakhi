"""Every sign-in message the API sends, in one place, so the wording can be changed here.

Errors go out as {"detail": {"code": "...", "message": "..."}}. The web app (frontend/js/errorMessages.js)
and the Android app (ErrorMessages.kt) show their own text for each code, and fall back to this message.
Raw Cognito errors and exception names are never shown to users.
"""

from fastapi import HTTPException, status

MESSAGES = {
    # Sign up
    "email_invalid": "Enter a valid email, like name@example.com.",
    "account_exists": "An account with this email already exists.",
    "account_unverified": "This email is waiting for verification.",
    "password_weak": "Your password isn't strong enough yet. Please meet all the requirements above.",
    "password_spaces": "Password cannot contain spaces.",
    "verify_link_invalid": "This link has expired or is invalid.",
    # Log in
    "bad_credentials": "Incorrect email or password. Please try again.",
    "email_not_verified": "Please verify your email before logging in.",
    "login_too_many": "Too many attempts. Please try again in a few minutes or reset your password.",
    "account_disabled": "This account has been disabled. Please contact support.",
    "session_expired": "Your session has expired. Please log in again.",
    "token_expired": "Your session needs refreshing.",
    "signed_out": "Please sign in.",
    "session_revoked": "You were signed out on this device. Please log in again.",
    "refresh_race": "Signing you in again. Please retry.",
    "access_revoked": "Your access to this clinic was removed by the clinic administrator. Ask them if this is a mistake.",
    "choose_clinic": "Please choose a clinic first.",
    "clinic_gone": "This clinic is no longer in your list. Please choose again.",
    "clinic_waiting": "A clinic has just added you. Please open it here.",
    "reauth_required": "For your security, please enter your password again.",
    "forbidden_role": "Your role in this clinic can't do this. Ask the clinic owner or an admin.",
    "stale_version": "Someone else changed this record after you opened it. Reload to see the latest version, then make your change again.",
    "password_wrong": "Your current password is wrong.",
    # Forgot password
    "reset_link_invalid": "This reset link has expired or is invalid.",
    "password_reused": "Choose a password you haven't used before.",
    # Any page
    "too_many": "Too many attempts. Please wait a few minutes and try again.",
    "server_error": "Something went wrong. Please try again.",
}

SUCCESS = {
    "signup": "Account created! We sent a verification link to {email}.",
    "resend": "A new verification link has been sent.",
    "forgot": "If an account exists for this email, we've sent a reset link.",
    "reset": "Password updated successfully 🎉 Please log in.",
}

# Cognito exception name -> our code. Anything not listed becomes server_error.
COGNITO_CODES = {
    "UsernameExistsException": "account_exists",
    "UserNotConfirmedException": "email_not_verified",
    "NotAuthorizedException": "bad_credentials",
    "UserNotFoundException": "bad_credentials",
    "InvalidPasswordException": "password_weak",
    "CodeMismatchException": "reset_link_invalid",
    "ExpiredCodeException": "reset_link_invalid",
    "LimitExceededException": "too_many",
    "TooManyRequestsException": "too_many",
    "TooManyFailedAttemptsException": "too_many",
    "CodeDeliveryFailureException": "server_error",
}

_STATUS = {
    "email_invalid": status.HTTP_422_UNPROCESSABLE_ENTITY,
    "account_exists": status.HTTP_409_CONFLICT,
    "account_unverified": status.HTTP_409_CONFLICT,
    "password_weak": status.HTTP_422_UNPROCESSABLE_ENTITY,
    "password_spaces": status.HTTP_422_UNPROCESSABLE_ENTITY,
    "bad_credentials": status.HTTP_401_UNAUTHORIZED,
    "email_not_verified": status.HTTP_403_FORBIDDEN,
    "account_disabled": status.HTTP_403_FORBIDDEN,
    "session_expired": status.HTTP_401_UNAUTHORIZED,
    "token_expired": status.HTTP_401_UNAUTHORIZED,
    "signed_out": status.HTTP_401_UNAUTHORIZED,
    "session_revoked": status.HTTP_401_UNAUTHORIZED,
    "choose_clinic": status.HTTP_403_FORBIDDEN,
    "clinic_gone": status.HTTP_404_NOT_FOUND,
    "clinic_waiting": status.HTTP_409_CONFLICT,
    "refresh_race": status.HTTP_409_CONFLICT,
    "access_revoked": status.HTTP_403_FORBIDDEN,
    "reauth_required": status.HTTP_403_FORBIDDEN,
    "forbidden_role": status.HTTP_403_FORBIDDEN,
    "stale_version": status.HTTP_409_CONFLICT,
    "password_wrong": status.HTTP_400_BAD_REQUEST,
    "login_too_many": status.HTTP_429_TOO_MANY_REQUESTS,
    "too_many": status.HTTP_429_TOO_MANY_REQUESTS,
    "reset_link_invalid": status.HTTP_410_GONE,
    "verify_link_invalid": status.HTTP_410_GONE,
    "password_reused": status.HTTP_400_BAD_REQUEST,
    "server_error": status.HTTP_502_BAD_GATEWAY,
}


def message(code: str) -> str:
    return MESSAGES.get(code, MESSAGES["server_error"])


def api_error(code: str) -> HTTPException:
    """The HTTP error for one of the codes above."""
    return HTTPException(_STATUS.get(code, status.HTTP_400_BAD_REQUEST), {"code": code, "message": message(code)})


def from_cognito(exception_name: str, cognito_message: str = "") -> str:
    """Our code for a Cognito exception. A disabled user comes back as NotAuthorized "User is disabled."."""
    if exception_name == "NotAuthorizedException" and "disabled" in (cognito_message or "").lower():
        return "account_disabled"
    return COGNITO_CODES.get(exception_name, "server_error")
