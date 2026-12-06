import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Literal, Union

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse

from .. import cognito, email_check, repository
from ..config import get_settings
from ..schemas import (
    ChangePasswordRequest,
    EmailCheck,
    EmailRequest,
    LoginRequest,
    MessageResponse,
    PendingToken,
    ResetLinkCheck,
    ResetLinkInfo,
    ResetPasswordRequest,
    SignupRequest,
    TokenResponse,
    UpdateProfileRequest,
    User,
    VerificationPending,
    VerificationStatus,
)
from ..security import (
    ALGORITHM,
    TokenExpired,
    create_access_token,
    create_purpose_token,
    get_current_user,
    hash_password,
    public_user,
    read_purpose_token,
    verify_password,
)

router = APIRouter()

ANDROID_REDIRECT = "movebetter://auth"
GENERIC_RESET_MESSAGE = "If an account exists for {email}, we've sent a password reset link to it. Check your email."
TOO_MANY = "Too many attempts. Please wait a few minutes and try again."


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else "unknown")


def _limit(*keys_limits) -> None:
    """Each item is (key, limit, window_seconds). Raises 429 when any limit is passed."""
    for key, limit, window in keys_limits:
        if not repository.hit_rate_limit(key, limit, window):
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, TOO_MANY)


def _token_response(user: dict) -> dict:
    return {
        "access_token": create_access_token(user),
        "expires_in": get_settings().JWT_EXPIRE_MINUTES * 60,
        "user": public_user(user),
    }


def _use_cognito() -> bool:
    return get_settings().AUTH_PROVIDER == "cognito"


def _cognito_failed(exc: cognito.CognitoError) -> HTTPException:
    if exc.code == "UsernameExistsException":
        return HTTPException(status.HTTP_409_CONFLICT, exc.message)
    if exc.code == "UserNotConfirmedException":
        return HTTPException(status.HTTP_403_FORBIDDEN, {"code": "email_not_verified", "message": exc.message})
    if exc.code in ("NotAuthorizedException", "UserNotFoundException"):
        return HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong email or password")
    if exc.code in ("LimitExceededException", "TooManyRequestsException", "TooManyFailedAttemptsException"):
        return HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, exc.message)
    return HTTPException(status.HTTP_400_BAD_REQUEST, exc.message)


def _local_profile(email: str, full_name: str = "", phone: str = "", clinic_name: str = "") -> dict:
    """The app's own record for a Cognito user (made on sign up, or on first Google sign-in)."""
    user = repository.get_user_by_email(email)
    if user is not None:
        return user
    try:
        return repository.create_user(
            email=email,
            password_hash="",
            full_name=(full_name or email.split("@")[0]).strip()[:120],
            phone=phone.strip()[:30],
            role="Therapist",
            clinic_name=clinic_name.strip()[:200],
        )
    except repository.Conflict:
        return repository.get_user_by_email(email)


def _verify_pending(email: str) -> dict:
    return {
        "email": email,
        "message": "Check your inbox and click the verify link.",
        "pending_token": create_purpose_token("pending", email, minutes=24 * 60),
    }


@router.post("/check-email", response_model=EmailCheck, description="Can this address receive email? Checks the "
             "format, that the domain accepts mail and that it isn't a throwaway inbox. It never says whether an "
             "account exists.")
def check_email(body: EmailRequest, request: Request):
    _limit((f"check:{_client_ip(request)}", 60, 600))
    ok, message = email_check.check(body.email)
    return {"ok": ok, "message": message}


@router.post(
    "/signup",
    response_model=Union[TokenResponse, VerificationPending],
    status_code=status.HTTP_201_CREATED,
    description="With Cognito the account must be verified from the emailed link before signing in.",
)
def signup(body: SignupRequest, request: Request):
    if not get_settings().ALLOW_SIGNUP:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sign up is turned off. Ask the clinic admin for an account.")
    email = body.email.lower()
    _limit((f"signup:{_client_ip(request)}", 10, 3600))
    ok, message = email_check.check(email)
    if not ok:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {"code": "bad_email", "message": message})
    if _use_cognito():
        existing = repository.get_user_by_email(email)
        if existing is not None and existing.get("password_hash"):
            raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
        try:
            cognito.sign_up(email, body.password, body.full_name.strip(), body.phone.strip())
        except cognito.CognitoError as exc:
            raise _cognito_failed(exc) from None
        _local_profile(email, body.full_name, body.phone, body.clinic_name)
        return _verify_pending(email)
    try:
        user = repository.create_user(
            email=email,
            password_hash=hash_password(body.password),
            full_name=body.full_name.strip(),
            phone=body.phone.strip(),
            role="Therapist",
            clinic_name=body.clinic_name.strip(),
        )
    except repository.Conflict:
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists") from None
    return _token_response(user)


@router.post(
    "/login",
    response_model=TokenResponse,
    responses={403: {"description": "detail.code = email_not_verified: the email link was not clicked yet"}},
)
def login(body: LoginRequest, request: Request):
    email = body.email.lower()
    # Slows down password guessing. Cognito also locks an account for a while after repeated wrong passwords.
    _limit((f"login:{email}", 10, 900), (f"login-ip:{_client_ip(request)}", 50, 900))
    user = repository.get_user_by_email(email)
    if not _use_cognito():
        if user is None or not verify_password(body.password, user["password_hash"]):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong email or password")
        return _token_response(user)
    try:
        cognito.sign_in(email, body.password)
    except cognito.CognitoError as exc:
        # Accounts made before Cognito: check the old password once, then move the account into Cognito.
        old_hash = (user or {}).get("password_hash")
        if exc.code in ("UserNotFoundException", "NotAuthorizedException") and old_hash and verify_password(
            body.password, old_hash
        ):
            try:
                cognito.import_user(email, body.password, user["full_name"])
            except cognito.CognitoError as imp:
                if imp.code == "InvalidPasswordException":
                    # The old password is weaker than today's rules: let them in this time. Cognito takes
                    # over once they set a new password with "Forgot password?".
                    return _token_response(user)
                if imp.code != "UsernameExistsException":
                    raise _cognito_failed(imp) from None
                raise _cognito_failed(exc) from None
            user = repository.update_user(email, {"password_hash": ""})
            return _token_response(user)
        raise _cognito_failed(exc) from None
    return _token_response(_local_profile(email))


@router.post("/resend-verification", response_model=MessageResponse)
def resend_verification(body: EmailRequest, request: Request):
    email = body.email.lower()
    _limit((f"resend:{email}", 5, 3600), (f"resend-ip:{_client_ip(request)}", 20, 3600))
    if not _use_cognito():
        return {"message": "Email verification is not needed on this server. You can sign in now."}
    try:
        cognito.resend_verification(email)
    except cognito.CognitoError as exc:
        # Already verified or no such account: answer the same way, so nobody can test which emails exist.
        if exc.code not in ("InvalidParameterException", "UserNotFoundException"):
            raise _cognito_failed(exc) from None
    return {"message": f"If {email} is waiting for verification, a new link is on its way."}


@router.post("/verification-status", response_model=VerificationStatus,
             description="Poll with the pending_token from sign up. True once the emailed link was clicked.")
def verification_status(body: PendingToken, request: Request):
    _limit((f"status-ip:{_client_ip(request)}", 300, 600))
    try:
        email = read_purpose_token(body.pending_token, "pending")
    except (TokenExpired, ValueError):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This sign-up has expired. Please sign up again.") from None
    if not _use_cognito():
        return {"verified": True}
    return {"verified": cognito.email_verified(email)}


@router.get("/verify-email", include_in_schema=False)
def verify_email(email: str = Query(...), code: str = Query(...)):
    """Opened from the link in the verification email. Shows the sign-in screen with the result."""
    params = {"mode": "verified"}
    try:
        cognito.confirm_sign_up(email.lower(), code)
    except cognito.CognitoError as exc:
        if exc.code != "NotAuthorizedException":  # NotAuthorized = already confirmed, which is fine
            params = {"mode": "verify_failed", "reason": "expired" if exc.code == "ExpiredCodeException" else "invalid"}
    return RedirectResponse("/app/?" + urllib.parse.urlencode(params), status_code=status.HTTP_303_SEE_OTHER)


@router.post("/forgot-password", response_model=MessageResponse)
def forgot_password(body: EmailRequest, request: Request):
    email = body.email.lower()
    _limit((f"forgot:{email}", 5, 3600), (f"forgot-ip:{_client_ip(request)}", 20, 3600))
    if not _use_cognito():
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "Password reset by email is not set up on this server.")
    user = repository.get_user_by_email(email)
    if user is not None and user.get("password_hash"):
        # An account from before Cognito: move it over first so Cognito can send the reset email.
        try:
            cognito.import_user(email, secrets.token_urlsafe(24) + "a1", user["full_name"])
            repository.update_user(email, {"password_hash": ""})
        except cognito.CognitoError as exc:
            if exc.code != "UsernameExistsException":
                raise _cognito_failed(exc) from None
    try:
        cognito.forgot_password(email)
    except cognito.CognitoError as exc:
        if exc.code not in ("UserNotFoundException", "InvalidParameterException"):
            raise _cognito_failed(exc) from None
    return {"message": GENERIC_RESET_MESSAGE.format(email=email)}


def _reset_email(token: str) -> str:
    try:
        return read_purpose_token(token, "reset")
    except TokenExpired:
        raise HTTPException(status.HTTP_410_GONE, {"code": "link_expired",
                            "message": "This reset link has expired. Please request a new link."}) from None
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, {"code": "link_invalid",
                            "message": "This reset link is not valid. Please request a new link."}) from None


def _mask(email: str) -> str:
    name, _, domain = email.partition("@")
    return (name[:2] + "•" * max(1, len(name) - 2)) + "@" + domain


@router.post("/reset-link-check", response_model=ResetLinkInfo,
             description="Is this reset link still valid? 410 with detail.code link_expired when not.")
def reset_link_check(body: ResetLinkCheck):
    return {"email_hint": _mask(_reset_email(body.token))}


@router.post("/confirm-reset-password", response_model=MessageResponse)
def confirm_reset_password(body: ResetPasswordRequest, request: Request):
    if not _use_cognito():
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "Password reset by email is not set up on this server.")
    email = _reset_email(body.token)
    _limit((f"reset:{email}", 10, 3600), (f"reset-ip:{_client_ip(request)}", 30, 3600))
    try:
        cognito.confirm_forgot_password(email, body.code.strip(), body.new_password)
    except cognito.CognitoError as exc:
        if exc.code in ("ExpiredCodeException", "CodeMismatchException"):
            raise HTTPException(status.HTTP_410_GONE, {"code": "link_expired",
                                "message": "This reset link has expired or was already used. "
                                           "Please request a new link."}) from None
        raise _cognito_failed(exc) from None
    return {"message": "Password updated 🎉 You can sign in with your new password."}


# ---------- Google sign-in ----------

def _state_token(client: str) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {"purpose": "google", "client": client, "exp": now + timedelta(minutes=10), "iss": "drsakhi"}
    return jwt.encode(payload, s.JWT_SECRET, algorithm=ALGORITHM)


def _finish_redirect(client: str, token: str = "", error: str = "") -> RedirectResponse:
    params = urllib.parse.urlencode({"token": token} if token else {"error": error})
    if client == "android":
        url = f"{ANDROID_REDIRECT}?{params}"
    else:
        url = "/app/#" + urllib.parse.urlencode({"sso_token": token} if token else {"sso_error": error})
    return RedirectResponse(url, status_code=status.HTTP_303_SEE_OTHER)


@router.get("/google/start", include_in_schema=False)
def google_start(client: Literal["web", "android"] = "web"):
    if not cognito.google_enabled():
        return _finish_redirect(client, error="Google Sign-In is not set up on this server yet.")
    return RedirectResponse(cognito.google_authorize_url(_state_token(client)), status_code=status.HTTP_303_SEE_OTHER)


@router.get("/google/callback", include_in_schema=False)
def google_callback(state: str = "", code: str = "", error_description: str = ""):
    try:
        claims = jwt.decode(state, get_settings().JWT_SECRET, algorithms=[ALGORITHM], issuer="drsakhi")
        if claims.get("purpose") != "google":
            raise jwt.InvalidTokenError("not a sign-in state")
        client = claims.get("client", "web")
    except jwt.PyJWTError:
        return _finish_redirect("web", error="Google sign-in expired. Please try again.")
    if not code:
        return _finish_redirect(client, error=error_description or "Google sign-in was cancelled.")
    try:
        info = cognito.exchange_google_code(code)
    except Exception:  # noqa: BLE001 (network or token error: show a friendly message)
        return _finish_redirect(client, error="Google sign-in failed. Please try again.")
    email = str(info.get("email", "")).lower()
    if not email:
        return _finish_redirect(client, error="Your Google account did not share an email address.")
    user = _local_profile(email, info.get("name", ""))
    return _finish_redirect(client, token=create_access_token(user))


# ---------- profile ----------

@router.get("/me", response_model=User)
def me(user: dict = Depends(get_current_user)):
    return public_user(user)


@router.patch("/me", response_model=User)
def update_me(body: UpdateProfileRequest, user: dict = Depends(get_current_user)):
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    return public_user(repository.update_user(user["email"], changes))


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: ChangePasswordRequest, user: dict = Depends(get_current_user)):
    if _use_cognito():
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "Use 'Forgot password?' on the sign-in screen to change your password."
        )
    if not verify_password(body.current_password, user["password_hash"]):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is wrong")
    repository.update_user(user["email"], {"password_hash": hash_password(body.new_password)})
