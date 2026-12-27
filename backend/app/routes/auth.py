import html
import logging
import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional, Union

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

from .. import brand, cognito, email_check, letterhead, permissions, repository, sessions
from ..billing.store import BillingStore
from ..config import get_settings
from ..error_messages import SUCCESS, api_error, from_cognito
from ..schemas import (
    ChangePasswordRequest,
    ClinicCard,
    ClinicPick,
    ClinicSwitched,
    EmailCheck,
    EmailRequest,
    LoginRequest,
    LogoutAllRequest,
    Me,
    MessageResponse,
    OwnClinic,
    PasswordCheck,
    PendingToken,
    RefreshRequest,
    ResetLinkCheck,
    ResetLinkInfo,
    ResetPasswordRequest,
    SessionInfo,
    SignupRequest,
    TokenResponse,
    UpdateProfileRequest,
    User,
    VerificationPending,
    VerificationStatus,
)
from ..security import (
    ALGORITHM,
    Context,
    TokenExpired,
    client_ip,
    create_access_token,
    create_purpose_token,
    get_context,
    get_current_user,
    get_person,
    hash_password,
    public_user,
    read_purpose_token,
    verify_password,
)

router = APIRouter()

ANDROID_REDIRECT = "movebetter://auth"
logger = logging.getLogger("drsakhi.auth")


def _client_ip(request: Request) -> str:
    return client_ip(request)


def _limit(*keys_limits, code: str = "too_many") -> None:
    """Each item is (key, limit, window_seconds). Raises 429 when any limit is passed."""
    for key, limit, window in keys_limits:
        if not repository.hit_rate_limit(key, limit, window):
            raise api_error(code)


REFRESH_COOKIE = "drsakhi_rt"
COOKIE_PATH = "/api/auth"
CSRF_HEADER = "x-requested-with"


def _client_kind(request: Request) -> str:
    return "android" if request.headers.get("x-client", "").lower() == "android" else "web"


def _device_label(request: Request) -> str:
    ua = request.headers.get("user-agent", "")
    kind = _client_kind(request)
    os_name = next((n for k, n in (("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Windows", "Windows"),
                                    ("Mac OS", "Mac"), ("Linux", "Linux")) if k in ua), "")
    browser = next((n for k, n in (("Edg/", "Edge"), ("Chrome/", "Chrome"), ("Firefox/", "Firefox"), ("Safari/", "Safari"))
                    if k in ua), "")
    if kind == "android" or "; wv)" in ua:
        return "Android app" + (f" ({os_name})" if os_name and os_name != "Android" else "")
    return " on ".join(x for x in (browser, os_name) if x) or "Browser"


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE, refresh_token, max_age=int(s.SESSION_MAX_DAYS * 86400), path=COOKIE_PATH,
        httponly=True, secure=s.APP_ENV != "local", samesite="strict",
    )


def _clear_refresh_cookie(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(REFRESH_COOKIE, path=COOKIE_PATH, httponly=True, secure=s.APP_ENV != "local",
                           samesite="strict")


def _session_tokens(session: dict, refresh_token: str, user: dict, request: Request, response: Response) -> dict:
    member = repository.get_membership(session["user_id"], session["clinic_id"]) if session["clinic_id"] else None
    if member:
        session = {**session, "role": member["role"]}
    body = {
        "choose_clinic": not session["clinic_id"],
        "access_token": create_access_token(session),
        "expires_in": get_settings().ACCESS_TOKEN_MINUTES * 60,
        "user": public_user(user, session, member),
        "session_id": session["id"],
    }
    if _client_kind(request) == "android":
        body["refresh_token"] = refresh_token
    else:
        _set_refresh_cookie(response, refresh_token)
    return body


def _open_session(user: dict, request: Request, client: str, member: Optional[dict] = None, google_username: str = "", **details) -> tuple:
    """(session, refresh token) for the user's clinic. When they have to choose one, the session has no clinic yet."""
    if user.get("disabled"):
        raise api_error("account_disabled")
    if member is None:
        try:
            member = repository.resolve_clinic(user) or {"clinic_id": "", "role": ""}
        except PermissionError:
            raise api_error("access_revoked") from None
    session, refresh_token = sessions.create(user, member, _device_label(request), _client_ip(request), client, google_username)
    if session["clinic_id"]:
        _audit(session, "auth.login", request, client=client, **details)
    return session, refresh_token


def _start_session(user: dict, request: Request, response: Response, client: str = "") -> dict:
    """After the password was checked: pick the user's clinic, open a session, hand out tokens."""
    session, refresh_token = _open_session(user, request, client or _client_kind(request))
    return _session_tokens(session, refresh_token, user, request, response)


def _audit(session: dict, action: str, request: Optional[Request] = None, **details) -> None:
    if not session["clinic_id"]:        # not in a clinic yet
        return
    try:
        repository.ClinicRepo(session["clinic_id"], session["user_id"]).audit(
            action, {"user_id": session["user_id"], "email": session["email"], "session_id": session["id"],
                     "ip": _client_ip(request) if request else ""}, "session", session["id"], **details)
    except Exception:  # noqa: BLE001
        logger.exception("audit write failed: %s", action)


def _use_cognito() -> bool:
    return get_settings().AUTH_PROVIDER == "cognito"


def _cognito_failed(exc: cognito.CognitoError, login: bool = False) -> HTTPException:
    code = from_cognito(exc.code, exc.message)
    if code == "server_error":
        logger.warning("Cognito error %s: %s", exc.code, exc.message)
    if login and code == "too_many":
        code = "login_too_many"
    return api_error(code)


def _local_profile(email: str, full_name: str = "", phone: str = "", clinic_name: str = "", start: str = "") -> dict:
    """The app's own record for a Cognito user (made on sign up, or on first Google sign-in)."""
    user = repository.get_user_by_email(email)
    if user is not None:
        return user
    try:
        return repository.create_user(
            email=email,
            password_hash="",
            full_name="" if start == "team" else (full_name or email.split("@")[0]).strip()[:120],
            phone=phone.strip()[:30],
            role="Therapist",
            clinic_name=clinic_name.strip()[:200],
            start=start,
        )
    except repository.Conflict:
        return repository.get_user_by_email(email)


def _verify_pending(email: str) -> dict:
    return {
        "email": email,
        "message": SUCCESS["signup"].format(email=email),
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
def signup(body: SignupRequest, request: Request, response: Response):
    if not get_settings().ALLOW_SIGNUP:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sign up is turned off. Ask the clinic admin for an account.")
    email = body.email.lower()
    _limit((f"signup:{_client_ip(request)}", 10, 3600))
    ok, message = email_check.check(email)
    if not ok:
        raise api_error("email_invalid")
    if _use_cognito():
        existing = repository.get_user_by_email(email)
        if existing is not None and existing.get("password_hash"):
            raise api_error("account_exists")
        try:
            cognito.sign_up(email, body.password, body.full_name or email.split("@")[0], body.phone.strip())
        except cognito.CognitoError as exc:
            if exc.code == "UsernameExistsException" and not cognito.email_verified(email):
                raise api_error("account_unverified") from None
            raise _cognito_failed(exc) from None
        _local_profile(email, body.full_name, body.phone, "" if body.joining else body.clinic_name, "team" if body.joining else "")
        return _verify_pending(email)
    try:
        user = repository.create_user(
            email=email,
            password_hash=hash_password(body.password),
            full_name="" if body.joining else body.full_name,
            phone=body.phone.strip(),
            role="Therapist",
            clinic_name="" if body.joining else body.clinic_name.strip(),
            start="team" if body.joining else "",
        )
    except repository.Conflict:
        raise api_error("account_exists") from None
    return _start_session(user, request, response)


@router.post(
    "/login",
    response_model=TokenResponse,
    responses={403: {"description": "detail.code = email_not_verified: the email link was not clicked yet"}},
)
def login(body: LoginRequest, request: Request, response: Response):
    email = body.email.lower()
    # Slows down password guessing. Cognito also locks an account for a while after repeated wrong passwords.
    _limit((f"login:{email}", 10, 900), (f"login-ip:{_client_ip(request)}", 50, 900), code="login_too_many")
    user = repository.get_user_by_email(email)
    if not _use_cognito():
        if user is None or not verify_password(body.password, user["password_hash"]):
            raise api_error("bad_credentials")
        return _start_session(user, request, response)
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
                    return _start_session(user, request, response)
                if imp.code != "UsernameExistsException":
                    raise _cognito_failed(imp, login=True) from None
                raise _cognito_failed(exc, login=True) from None
            user = repository.update_user(email, {"password_hash": ""})
            return _start_session(user, request, response)
        raise _cognito_failed(exc, login=True) from None
    return _start_session(_local_profile(email), request, response)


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
    return {"message": SUCCESS["resend"]}


@router.post("/verification-status", response_model=VerificationStatus,
             description="Poll with the pending_token from sign up. True once the emailed link was clicked.")
def verification_status(body: PendingToken, request: Request):
    _limit((f"status-ip:{_client_ip(request)}", 300, 600))
    try:
        email = read_purpose_token(body.pending_token, "pending")
    except (TokenExpired, ValueError):
        raise api_error("verify_link_invalid") from None
    if not _use_cognito():
        return {"verified": True}
    return {"verified": cognito.email_verified(email)}


@router.get("/verify-email", include_in_schema=False)
def verify_email(email: str = Query(""), code: str = Query(""), t: str = Query("")):
    """Opened from the link in the verification email. Shows the sign-in screen with the result.

    Newer links carry a signed token (t) and work for 7 days, even after "Resend" sent a newer email.
    Older links only have Cognito's one-time code. Either way, an account that is already verified
    (link clicked twice, or opened first by a mail app's link checker) counts as success."""
    signed = ""
    if t:
        try:
            signed = read_purpose_token(t, "verify")
        except (TokenExpired, ValueError):
            signed = ""
    address = (signed or email).strip().lower()
    if not address:
        return RedirectResponse("/app/?mode=verify_failed", status_code=status.HTTP_303_SEE_OTHER)
    ok = False
    if signed:
        try:
            cognito.admin_confirm(address)
            ok = True
        except cognito.CognitoError as exc:
            # NotAuthorized = already confirmed. Anything else (e.g. no permission yet): try the code below.
            ok = exc.code == "NotAuthorizedException"
            if not ok:
                logger.warning("verify link: admin confirm failed: %s", exc.code)
    if not ok and code:
        try:
            cognito.confirm_sign_up(address, code)
            ok = True
        except cognito.CognitoError as exc:
            ok = exc.code == "NotAuthorizedException"  # already confirmed
            if not ok:
                logger.info("verify link: code rejected: %s", exc.code)
    if not ok:
        try:
            ok = cognito.email_verified(address)
        except cognito.CognitoError:
            ok = False
    if ok:
        params = {"mode": "verified", "email": address}
    else:
        # The page strips these from the address bar at once; the email lets "Send a new link" work, and the
        # pending token (only for a genuine emailed link) lets the page move on by itself once verified.
        params = {"mode": "verify_failed", "email": address}
        if signed:
            params["p"] = create_purpose_token("pending", address, minutes=24 * 60)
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
    return {"message": SUCCESS["forgot"]}


def _reset_email(token: str) -> str:
    try:
        return read_purpose_token(token, "reset")
    except (TokenExpired, ValueError):
        raise api_error("reset_link_invalid") from None


def _mask(email: str) -> str:
    name, _, domain = email.partition("@")
    return (name[:2] + "•" * max(1, len(name) - 2)) + "@" + domain


@router.post("/reset-link-check", response_model=ResetLinkInfo,
             description="Is this reset link still valid? 410 with detail.code reset_link_invalid when not.")
def reset_link_check(body: ResetLinkCheck):
    return {"email_hint": _mask(_reset_email(body.token))}


@router.post("/confirm-reset-password", response_model=MessageResponse)
def confirm_reset_password(body: ResetPasswordRequest, request: Request):
    if not _use_cognito():
        raise HTTPException(status.HTTP_501_NOT_IMPLEMENTED, "Password reset by email is not set up on this server.")
    email = _reset_email(body.token)
    _limit((f"reset:{email}", 10, 3600), (f"reset-ip:{_client_ip(request)}", 30, 3600))
    if cognito.password_matches(email, body.new_password):
        # Cognito's free tier keeps no password history, so check the current one directly.
        raise api_error("password_reused")
    try:
        cognito.confirm_forgot_password(email, body.code.strip(), body.new_password)
    except cognito.CognitoError as exc:
        raise _cognito_failed(exc) from None
    user = repository.get_user_by_email(email)
    if user:  # a reset password signs out every device that used the old one
        sessions.revoke_all(user["id"], "password_reset")
    return {"message": SUCCESS["reset"]}


# ---------- Google sign-in ----------

def _state_token(client: str) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {"purpose": "google", "client": client, "exp": now + timedelta(minutes=10), "iss": "drsakhi"}
    return jwt.encode(payload, s.JWT_SECRET, algorithm=ALGORITHM)


def _android_return_page(url: str, ok: bool) -> HTMLResponse:
    """Last step of Google sign-in on Android. The browser may refuse to open the app by itself after
    several redirects, so this page tries to, and also shows a button that always works when tapped."""
    href = html.escape(url, quote=True)
    title = "Signed in with Google" if ok else "Google sign-in did not finish"
    body = f"""<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>Dr. Sakhi</title><style>body{{font-family:system-ui,sans-serif;background:#f5f7fb;color:#103F63;
display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;text-align:center}}
a{{display:inline-block;margin-top:18px;padding:14px 26px;border-radius:12px;background:#103F63;color:#fff;
text-decoration:none;font-weight:600}}</style></head><body><div><h2>{title}</h2>
<p>Return to the Dr. Sakhi app to continue.</p><a id="go" href="{href}">Open Dr. Sakhi</a></div>
<script>setTimeout(function(){{location.replace(document.getElementById("go").href)}},50)</script>
</body></html>"""
    return HTMLResponse(body, headers={"Cache-Control": "no-store"})


def _finish_redirect(client: str, token: str = "", error: str = "", refresh_token: str = "",
                     page: bool = False) -> Union[RedirectResponse, HTMLResponse]:
    if client == "android":
        params = {"token": token, "refresh_token": refresh_token} if token else {"error": error}
        url = f"{ANDROID_REDIRECT}?{urllib.parse.urlencode(params)}"
        if page:
            return _android_return_page(url, ok=bool(token))
    else:
        # The refresh token travels as an HttpOnly cookie; the page then calls /api/auth/refresh.
        url = "/app/#" + urllib.parse.urlencode({"sso": "1"} if token else {"sso_error": error})
    resp = RedirectResponse(url, status_code=status.HTTP_303_SEE_OTHER)
    if token and client != "android":
        _set_refresh_cookie(resp, refresh_token)
    return resp


@router.get("/google/start", include_in_schema=False)
def google_start(client: Literal["web", "android"] = "web"):
    if not cognito.google_enabled():
        return _finish_redirect(client, error="Google Sign-In is not set up on this server yet.")
    return RedirectResponse(cognito.google_authorize_url(_state_token(client)), status_code=status.HTTP_303_SEE_OTHER)


@router.get("/google/callback", include_in_schema=False)
def google_callback(request: Request, state: str = "", code: str = "", error_description: str = ""):
    try:
        claims = jwt.decode(state, get_settings().JWT_SECRET, algorithms=[ALGORITHM], issuer="drsakhi")
        if claims.get("purpose") != "google":
            raise jwt.InvalidTokenError("not a sign-in state")
        client = claims.get("client", "web")
    except jwt.PyJWTError:
        return _finish_redirect("web", error="Google sign-in expired. Please try again.")
    if not code:
        return _finish_redirect(client, page=True, error=error_description or "Google sign-in was cancelled.")
    try:
        info = cognito.exchange_google_code(code)
    except Exception:  # noqa: BLE001 (network or token error: show a friendly message)
        return _finish_redirect(client, page=True, error="Google sign-in failed. Please try again.")
    email = str(info.get("email", "")).lower()
    if not email:
        return _finish_redirect(client, page=True, error="Your Google account did not share an email address.")
    user = _local_profile(email, info.get("name", ""), start="ask")
    try:
        session, refresh_token = _open_session(user, request, client, google_username=str(info.get("cognito:username", "")),
                                               method="google")
    except HTTPException as exc:
        return _finish_redirect(client, page=True, error=exc.detail["message"])
    return _finish_redirect(client, page=True, token=create_access_token(session), refresh_token=refresh_token)


# ---------- sessions: refresh, logout, devices ----------

def _auth_failure(code: str, clear_cookie: bool) -> JSONResponse:
    err = api_error(code)
    resp = JSONResponse({"detail": err.detail}, status_code=401 if code == "access_revoked" else err.status_code)
    if clear_cookie:
        _clear_refresh_cookie(resp)
    return resp


@router.post(
    "/refresh",
    response_model=TokenResponse,
    description="New access token from the refresh token (browser: HttpOnly cookie plus header "
    "X-Requested-With; Android: refresh_token in the body). The refresh token is replaced every time. "
    "401 session_expired / session_revoked = sign in again. 409 refresh_race = another tab just refreshed: retry.",
)
def refresh(request: Request, response: Response, body: Optional[RefreshRequest] = None):
    token = (body.refresh_token if body else None) or ""
    from_cookie = False
    if not token:
        token = request.cookies.get(REFRESH_COOKIE, "")
        from_cookie = True
        # The cookie is SameSite=Strict; the custom header also blocks other sites (it needs a CORS preflight).
        if token and not request.headers.get(CSRF_HEADER):
            raise api_error("signed_out")
    _limit((f"refresh-ip:{_client_ip(request)}", 300, 600))
    try:
        session, new_token = sessions.refresh(token)
    except sessions.RefreshFailed as exc:
        return _auth_failure(exc.code, clear_cookie=from_cookie and exc.code not in ("refresh_race", "signed_out"))
    user = repository.get_user_by_email(session["email"])
    ok = user is not None and user["id"] == session["user_id"] and not user.get("disabled")
    if ok and _use_cognito() and not user.get("password_hash"):
        try:
            ok = cognito.user_enabled(session["email"], session.get("google_username", ""))
        except cognito.CognitoError:
            ok = True  # Cognito briefly unreachable: keep the doctor working; the session check still applies
    choosing = not session["clinic_id"]
    member = repository.get_membership(session["user_id"], session["clinic_id"]) if ok and not choosing else None
    if not ok or not choosing and (member is None or member.get("status", "active") != "active"):
        sessions.revoke(session["id"], "access_removed")
        return _auth_failure("access_revoked" if ok else "account_disabled", clear_cookie=from_cookie)
    if member and member["role"] != session["role"]:  # the owner changed this person's role: the new one applies now
        repository.get_table().update_item(Key={"PK": f"SESSION#{session['id']}", "SK": "SESSION"},
                                           UpdateExpression="SET #r = :r", ExpressionAttributeNames={"#r": "role"},
                                           ExpressionAttributeValues={":r": member["role"]})
        session["role"] = member["role"]
    body_out = {
        "choose_clinic": choosing,
        "access_token": create_access_token(session),
        "expires_in": get_settings().ACCESS_TOKEN_MINUTES * 60,
        "user": public_user(user, session, member),
        "session_id": session["id"],
    }
    if from_cookie:
        _set_refresh_cookie(response, new_token)
    else:
        body_out["refresh_token"] = new_token
    return body_out


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT,
             description="Signs out this device: the session is revoked on the server and the cookie removed. "
             "Works with an expired access token too (the refresh cookie or body token names the session).")
def logout(request: Request, response: Response, body: Optional[RefreshRequest] = None):
    sid = ""
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        try:
            payload = jwt.decode(auth[7:], get_settings().JWT_SECRET, algorithms=[ALGORITHM], issuer="drsakhi",
                                 options={"verify_exp": False})
            sid = payload.get("sid", "") if payload.get("typ") == "access" else ""
        except jwt.PyJWTError:
            sid = ""
    token = (body.refresh_token if body else None) or request.cookies.get(REFRESH_COOKIE, "")
    if not sid and token:
        sid = token.partition(".")[0]
        session = sessions.get(sid)
        # Only the holder of the current refresh secret may end the session this way.
        if not session or not secrets.compare_digest(sessions._hash(token.partition(".")[2]), session["rt_hash"]):
            sid = ""
    if sid:
        session = sessions.get(sid)
        if session and not session.get("revoked"):
            sessions.revoke(sid, "logout")
            _audit(session, "auth.logout", request)
    _clear_refresh_cookie(response)
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.post("/logout-all", response_model=MessageResponse,
             description="Signs out every device of this account. keep_current=true keeps this one signed in.")
def logout_all(request: Request, response: Response, body: Optional[LogoutAllRequest] = None,
               ctx: Context = Depends(get_context)):
    keep = bool(body and body.keep_current)
    count = sessions.revoke_all(ctx.user_id, "logout_all", except_sid=ctx.session_id if keep else "")
    ctx.audit("auth.logout_all", "user", ctx.user_id, sessions=count, kept_current=keep)
    if not keep:
        _clear_refresh_cookie(response)
    return {"message": f"Signed out of {count} device{'s' if count != 1 else ''}."}


@router.get("/sessions", response_model=List[SessionInfo], description="This account's signed-in devices.")
def list_sessions(ctx: Context = Depends(get_context)):
    items = sorted(sessions.list_for_user(ctx.user_id), key=lambda x: x.get("last_seen_ts", 0), reverse=True)
    return [sessions.public(x, ctx.session_id) for x in items]


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_session(session_id: str, ctx: Context = Depends(get_context)):
    target = sessions.get(session_id)
    if target is None or target["user_id"] != ctx.user_id:  # someone else's session looks the same as none
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    sessions.revoke(session_id, "revoked_by_user")
    ctx.audit("auth.session_revoked", "session", session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- one person, several clinics ----------

def _card(user: dict, choice: dict, current: str) -> dict:
    """What a person may know of a clinic before opening it: its name, logo and owner, and what they are there."""
    clinic = repository.ClinicRepo(choice["clinic_id"], user["id"])
    store, place = BillingStore(clinic), choice.get("member") or choice["invite"]
    name = clinic.clinic_name() or place.get("clinic_name") or (user.get("clinic_name") if choice["clinic_id"] == user["id"] else "")
    logo = store.logo()
    owner = next((m for m in clinic.list_staff() if m["role"] == "owner" and m.get("status", "active") == "active"), {})
    return {"clinic_id": choice["clinic_id"], "name": name or "Clinic", "owner_name": owner.get("full_name", ""),
            "designation": permissions.title_of(place), "logo": brand.as_data_url(logo) if logo else "",
            "own_mark": not logo and letterhead.is_move_better(name), "invited": "invite" in choice,
            "current": choice["clinic_id"] == current}


def _pick(user: dict, clinic_id: str) -> dict:
    """Only a clinic from this person's own list. Anyone else's looks the same as one that does not exist."""
    found = next((c for c in repository.clinic_choices(user) if c["clinic_id"] == clinic_id), None)
    if found is None:
        raise api_error("clinic_gone")
    return found


@router.get("/clinics", response_model=List[ClinicCard],
            description="The clinics this person works in, or was added to. Works before a clinic is chosen.")
def my_clinics(person: tuple = Depends(get_person)):
    session, user = person
    _limit((f"clinics:{user['id']}", 60, 600))
    return sorted((_card(user, c, session["clinic_id"]) for c in repository.clinic_choices(user)), key=lambda c: c["name"].casefold())


@router.post("/clinics/choose", response_model=TokenResponse,
             description="Right after signing in: opens one of the clinics and remembers it for the next sign-ins.")
def choose_clinic(body: ClinicPick, request: Request, response: Response, person: tuple = Depends(get_person)):
    session, user = person
    if session["clinic_id"]:        # already in a clinic: another one needs a new sign-in
        raise api_error("reauth_required")
    member = repository.open_clinic(user, _pick(user, body.clinic_id))
    if member is None:
        raise api_error("clinic_gone")
    repository.remember_clinic(user, member["clinic_id"])
    sessions.revoke(session["id"], "clinic_chosen")
    opened, refresh_token = _open_session(user, request, session["client"], member, session.get("google_username", ""))
    return _session_tokens(opened, refresh_token, user, request, response)


@router.post("/clinics/own", response_model=TokenResponse,
             description="'I own a clinic', for somebody who signed in and is in no clinic: makes theirs and opens it.")
def start_own_clinic(body: OwnClinic, request: Request, response: Response, person: tuple = Depends(get_person)):
    session, user = person
    if session["clinic_id"]:
        raise api_error("reauth_required")
    if repository.clinic_choices(user) or repository.list_memberships(user["id"]):      # a clinic added them a moment ago
        raise api_error("clinic_waiting")
    name = user.get("full_name") or body.full_name.strip() or user["email"].split("@")[0]
    user = repository.update_user(user["email"], {"clinic_name": body.clinic_name, "full_name": name, "start": ""})
    member = repository.own_clinic(user)
    sessions.revoke(session["id"], "clinic_chosen")
    opened, refresh_token = _open_session(user, request, session["client"], member, session.get("google_username", ""))
    return _session_tokens(opened, refresh_token, user, request, response)


@router.post("/clinics/switch", response_model=ClinicSwitched,
             description="More > Switch Clinic. Signs this device out of the clinic. The next sign-in opens the other one.")
def switch_clinic(body: ClinicPick, response: Response, ctx: Context = Depends(get_context), user: dict = Depends(get_current_user)):
    _limit((f"switch:{ctx.user_id}", 20, 600))
    choice = _pick(user, body.clinic_id)
    if choice["clinic_id"] == ctx.clinic_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, {"code": "same_clinic", "message": "This clinic is already open."})
    repository.remember_clinic(user, choice["clinic_id"])
    ctx.audit("auth.clinic_switched", "user", ctx.user_id)      # not to which one: that is not this clinic's business
    sessions.revoke(ctx.session_id, "clinic_switched")
    _clear_refresh_cookie(response)
    card = _card(user, choice, "")
    return {"clinic_id": card["clinic_id"], "name": card["name"], "email": user["email"]}


def _password_ok(user: dict, password: str) -> bool:
    if user.get("password_hash"):
        return verify_password(password, user["password_hash"])
    if _use_cognito():
        try:
            cognito.sign_in(user["email"], password)
        except cognito.CognitoError as exc:
            if from_cognito(exc.code, exc.message) == "too_many":
                raise api_error("too_many") from None
            return False
        return True
    return False


@router.post("/reauth", status_code=status.HTTP_204_NO_CONTENT,
             description="Confirm the password before a sensitive action (403 reauth_required asks for this).")
def reauth(body: PasswordCheck, request: Request, ctx: Context = Depends(get_context),
           user: dict = Depends(get_current_user)):
    _limit((f"reauth:{ctx.user_id}", 10, 900), code="login_too_many")
    if not _password_ok(user, body.password):
        raise api_error("password_wrong")
    sessions.mark_reauthenticated(ctx.session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- profile ----------

@router.get("/me", response_model=Me)
def me(ctx: Context = Depends(get_context), user: dict = Depends(get_current_user)):
    invites = [{"clinic_id": i["clinic_id"], "clinic_name": i.get("clinic_name", ""), "role": i["role"]}
               for i in repository.pending_invites(user["email"]) if i["clinic_id"] != ctx.clinic_id]
    return {**public_user(user, {"clinic_id": ctx.clinic_id, "role": ctx.role}, ctx.member), "pending_invites": invites}


@router.patch("/me", response_model=User)
def update_me(body: UpdateProfileRequest, ctx: Context = Depends(get_context), user: dict = Depends(get_current_user)):
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    return public_user(repository.update_user(user["email"], changes), {"clinic_id": ctx.clinic_id, "role": ctx.role}, ctx.member)


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT,
             description="Changes the password and signs out every other device.")
def change_password(body: ChangePasswordRequest, request: Request, ctx: Context = Depends(get_context),
                    user: dict = Depends(get_current_user)):
    _limit((f"chpw:{ctx.user_id}", 10, 3600), code="login_too_many")
    if not _password_ok(user, body.current_password):
        raise api_error("password_wrong")
    if body.current_password == body.new_password:
        raise api_error("password_reused")
    if _use_cognito() and not user.get("password_hash"):
        try:
            cognito.set_password(user["email"], body.new_password)
        except cognito.CognitoError as exc:
            raise _cognito_failed(exc) from None
    else:
        repository.update_user(user["email"], {"password_hash": hash_password(body.new_password)})
    count = sessions.revoke_all(ctx.user_id, "password_changed", except_sid=ctx.session_id)
    sessions.mark_reauthenticated(ctx.session_id)
    ctx.audit("auth.password_changed", "user", ctx.user_id, other_sessions_signed_out=count)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
