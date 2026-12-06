import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Literal, Union

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse

from .. import cognito, repository
from ..config import get_settings
from ..schemas import (
    ChangePasswordRequest,
    EmailRequest,
    LoginRequest,
    MessageResponse,
    ResetPasswordRequest,
    SignupRequest,
    TokenResponse,
    UpdateProfileRequest,
    User,
    VerificationPending,
)
from ..security import ALGORITHM, create_access_token, get_current_user, hash_password, public_user, verify_password

router = APIRouter()

ANDROID_REDIRECT = "movebetter://auth"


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
        "message": f"Verification link sent to {email}! Please click the link in your email, then Sign In.",
    }


@router.post(
    "/signup",
    response_model=Union[TokenResponse, VerificationPending],
    status_code=status.HTTP_201_CREATED,
    description="With Cognito the account must be verified from the emailed link before signing in.",
)
def signup(body: SignupRequest):
    if not get_settings().ALLOW_SIGNUP:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sign up is turned off. Ask the clinic admin for an account.")
    email = body.email.lower()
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
def login(body: LoginRequest):
    email = body.email.lower()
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
                if imp.code != "UsernameExistsException":
                    raise _cognito_failed(imp) from None
                raise _cognito_failed(exc) from None
            user = repository.update_user(email, {"password_hash": ""})
            return _token_response(user)
        raise _cognito_failed(exc) from None
    return _token_response(_local_profile(email))


@router.post("/resend-verification", response_model=MessageResponse)
def resend_verification(body: EmailRequest):
    email = body.email.lower()
    if not _use_cognito():
        return {"message": "Email verification is not needed on this server. You can sign in now."}
    try:
        cognito.resend_verification(email)
    except cognito.CognitoError as exc:
        if exc.code == "InvalidParameterException":  # already verified
            return {"message": "Email is already verified! You can Sign In now."}
        if exc.code != "UserNotFoundException":  # don't reveal which emails have accounts
            raise _cognito_failed(exc) from None
    return {"message": f"Verification link resent to {email}."}


@router.get("/verify-email", include_in_schema=False)
def verify_email(email: str = Query(...), code: str = Query(...)):
    """Opened from the link in the verification email. Shows the sign-in screen with the result."""
    params = {"email": email}
    try:
        cognito.confirm_sign_up(email.lower(), code)
        params["verified"] = "1"
    except cognito.CognitoError as exc:
        if exc.code == "NotAuthorizedException":  # already confirmed
            params["verified"] = "1"
        else:
            params["verify_error"] = exc.message
    return RedirectResponse("/app/?" + urllib.parse.urlencode(params), status_code=status.HTTP_303_SEE_OTHER)


@router.post("/forgot-password", response_model=MessageResponse)
def forgot_password(body: EmailRequest):
    email = body.email.lower()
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
    return {"message": f"Password reset link sent to {email}! Check your inbox."}


@router.post("/confirm-reset-password", response_model=MessageResponse)
def confirm_reset_password(body: ResetPasswordRequest):
    if not _use_cognito():
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "Password reset by email is not set up on this server.")
    try:
        cognito.confirm_forgot_password(body.email.lower(), body.code.strip(), body.new_password)
    except cognito.CognitoError as exc:
        raise _cognito_failed(exc) from None
    return {"message": "Password changed. You can sign in with your new password."}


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
