"""Amazon Cognito: sign up with email verification, password reset by email and Google sign-in.

Cognito owns the passwords and sends the emails (its built-in sender is free, about 50 emails a day).
After Cognito confirms who the user is, this API keeps using its own JWT, so nothing else changes.
"""

import json
import logging
import os
import urllib.parse
import urllib.request
from functools import lru_cache
from typing import Optional

import boto3
import jwt
from botocore.exceptions import ClientError

from .config import get_settings

logger = logging.getLogger("drsakhi.cognito")


class CognitoError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@lru_cache
def _client():
    return boto3.client("cognito-idp", region_name=get_settings().AWS_REGION)


@lru_cache
def pool_id() -> str:
    s = get_settings()
    if s.COGNITO_USER_POOL_ID:
        return s.COGNITO_USER_POOL_ID
    paginator = _client().get_paginator("list_user_pools")
    for page in paginator.paginate(MaxResults=60):
        for pool in page["UserPools"]:
            if pool["Name"] == s.COGNITO_POOL_NAME:
                return pool["Id"]
    raise RuntimeError(f"Cognito user pool {s.COGNITO_POOL_NAME!r} not found")


@lru_cache
def client_id() -> str:
    s = get_settings()
    if s.COGNITO_CLIENT_ID:
        return s.COGNITO_CLIENT_ID
    resp = _client().list_user_pool_clients(UserPoolId=pool_id(), MaxResults=60)
    for c in resp["UserPoolClients"]:
        if c["ClientName"] == s.COGNITO_POOL_NAME:
            return c["ClientId"]
    raise RuntimeError("Cognito app client not found")


@lru_cache
def public_url() -> str:
    """https address of this API with a trailing slash, for links in emails."""
    s = get_settings()
    if s.PUBLIC_URL:
        return s.PUBLIC_URL.rstrip("/") + "/"
    name = os.environ.get("AWS_LAMBDA_FUNCTION_NAME", "")
    url = boto3.client("lambda", region_name=s.AWS_REGION).get_function_url_config(FunctionName=name)["FunctionUrl"]
    return url.rstrip("/") + "/"




def _call(method: str, **kwargs) -> dict:
    try:
        return getattr(_client(), method)(**kwargs)
    except ClientError as exc:
        err = exc.response["Error"]
        # Kept for logs and for error_messages.from_cognito; never shown to users as is.
        raise CognitoError(err["Code"], err.get("Message") or "") from None


def sign_up(email: str, password: str, full_name: str, phone: str) -> None:
    _call(
        "sign_up",
        ClientId=client_id(),
        Username=email,
        Password=password,
        UserAttributes=[{"Name": "email", "Value": email}, {"Name": "name", "Value": full_name}],
        ClientMetadata={"phone": phone},
    )


def sign_in(email: str, password: str) -> None:
    """Raises CognitoError when the email and password don't match or the email isn't verified yet."""
    _call(
        "initiate_auth",
        ClientId=client_id(),
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters={"USERNAME": email, "PASSWORD": password},
    )


def password_matches(email: str, password: str) -> bool:
    """True when this is already the account's password (used to refuse reusing it on reset)."""
    try:
        sign_in(email, password)
    except CognitoError:
        return False
    return True


def resend_verification(email: str) -> None:
    _call("resend_confirmation_code", ClientId=client_id(), Username=email)


def confirm_sign_up(email: str, code: str) -> None:
    _call("confirm_sign_up", ClientId=client_id(), Username=email, ConfirmationCode=code)


def admin_confirm(email: str) -> None:
    """Confirm the sign-up and mark the email verified (the emailed link proved the address).

    Unlike confirm_sign_up this needs no one-time code, so an older link still works after "Resend"."""
    _call("admin_confirm_sign_up", UserPoolId=pool_id(), Username=email)
    _call("admin_update_user_attributes", UserPoolId=pool_id(), Username=email,
          UserAttributes=[{"Name": "email_verified", "Value": "true"}])


def forgot_password(email: str) -> None:
    _call("forgot_password", ClientId=client_id(), Username=email)


def confirm_forgot_password(email: str, code: str, new_password: str) -> None:
    _call("confirm_forgot_password", ClientId=client_id(), Username=email, ConfirmationCode=code, Password=new_password)


def email_verified(email: str) -> bool:
    """True once the user clicked the verification link (or signed in with Google)."""
    try:
        user = _call("admin_get_user", UserPoolId=pool_id(), Username=email)
    except CognitoError as exc:
        if exc.code == "UserNotFoundException":
            return False
        raise
    # Confirming sign-up from the emailed link is what verifies the email (email is auto-verified).
    return user.get("UserStatus") in ("CONFIRMED", "EXTERNAL_PROVIDER")


def import_user(email: str, password: str, full_name: str) -> None:
    """Move an account made before Cognito (password checked by this API) into the user pool."""
    _call(
        "admin_create_user",
        UserPoolId=pool_id(),
        Username=email,
        MessageAction="SUPPRESS",
        UserAttributes=[
            {"Name": "email", "Value": email},
            {"Name": "email_verified", "Value": "true"},
            {"Name": "name", "Value": full_name},
        ],
    )
    _call("admin_set_user_password", UserPoolId=pool_id(), Username=email, Password=password, Permanent=True)


# ---------- Google sign-in (Cognito hosted sign-in with Google as the identity provider) ----------

def google_enabled() -> bool:
    s = get_settings()
    return s.AUTH_PROVIDER == "cognito" and s.GOOGLE_SIGN_IN_ENABLED and bool(s.COGNITO_DOMAIN)


def google_redirect_uri() -> str:
    return public_url() + "api/auth/google/callback"


def google_authorize_url(state: str) -> str:
    query = urllib.parse.urlencode(
        {
            "identity_provider": "Google",
            "response_type": "code",
            "client_id": client_id(),
            "redirect_uri": google_redirect_uri(),
            "scope": "openid email profile",
            "state": state,
        }
    )
    return f"{get_settings().COGNITO_DOMAIN.rstrip('/')}/oauth2/authorize?{query}"


def exchange_google_code(code: str) -> dict:
    """Swap the code for tokens at Cognito's token endpoint; returns the ID token's claims (email, name)."""
    body = urllib.parse.urlencode(
        {
            "grant_type": "authorization_code",
            "client_id": client_id(),
            "code": code,
            "redirect_uri": google_redirect_uri(),
        }
    ).encode()
    req = urllib.request.Request(
        f"{get_settings().COGNITO_DOMAIN.rstrip('/')}/oauth2/token",
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310 (fixed https Cognito URL)
        tokens = json.loads(resp.read())
    # Received straight from Cognito over TLS, so the signature check can be skipped (OpenID Connect 3.1.3.7).
    claims = jwt.decode(tokens["id_token"], options={"verify_signature": False})
    if claims.get("aud") != client_id():
        raise CognitoError("InvalidToken", "Google sign-in failed. Please try again.")
    return claims


# ---------- Cognito trigger: write the emails with links instead of bare codes ----------

def _email_html(title: str, intro: str, link: str, button: str) -> str:
    return (
        '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#14212e">'
        f'<h2 style="color:#103F63">{title}</h2><p>{intro}</p>'
        f'<p><a href="{link}" style="display:inline-block;background:#103F63;color:#fff;padding:12px 22px;'
        f'border-radius:8px;text-decoration:none">{button}</a></p>'
        '<p style="font-size:12px;color:#5b6b78">If the button does not work, copy this link into your browser:<br>'
        f"{link}</p><p>Move Better · your physiotherapy companion</p></div>"
    )


VERIFY_LINK_DAYS = 7


def custom_message(event: dict) -> dict:
    """CustomMessage trigger: verification and reset emails carry a link to this API."""
    source = event.get("triggerSource", "")
    req = event.get("request", {})
    email = req.get("userAttributes", {}).get("email", "")
    code = req.get("codeParameter", "{####}")
    q_email = urllib.parse.quote(email)
    base = public_url()
    resp = event.setdefault("response", {})
    if source in ("CustomMessage_SignUp", "CustomMessage_ResendCode"):
        from .security import create_purpose_token

        # A signed 7-day token: the link keeps working after "Resend" (which replaces Cognito's code) and
        # after Cognito's own 24-hour code expiry. The code stays in the link as a fallback.
        t = create_purpose_token("verify", email, minutes=VERIFY_LINK_DAYS * 24 * 60)
        link = f"{base}api/auth/verify-email?email={q_email}&t={t}&code={code}"
        resp["emailSubject"] = "Verify your Move Better email"
        resp["emailMessage"] = _email_html(
            "Verify your email",
            "Click the button to verify your email and finish creating your Move Better account. "
            f"The link works for {VERIFY_LINK_DAYS} days. If you didn't sign up, ignore this email.",
            link, "Verify email",
        )
    elif source == "CustomMessage_ForgotPassword":
        from .security import create_purpose_token

        # A signed, 1-hour token instead of the bare address, so the app can tell an expired link
        # before asking for a new password. Cognito's own reset code also expires after 1 hour.
        t = create_purpose_token("reset", email, minutes=60)
        link = f"{base}app/?mode=reset&t={t}&code={code}"
        resp["emailSubject"] = "Reset your Move Better password"
        resp["emailMessage"] = _email_html(
            "Reset your password",
            "Someone asked to reset the password for this email. Click the button to choose a new password. "
            "The link works for one hour. If it wasn't you, ignore this email: your password stays the same.",
            link, "Reset password",
        )
    return event



def _enabled(username: str) -> Optional[bool]:
    """Whether Cognito lets this user in; None when it has no such user."""
    try:
        user = _call("admin_get_user", UserPoolId=pool_id(), Username=username)
    except CognitoError as exc:
        if exc.code == "UserNotFoundException":
            return None
        raise
    return bool(user.get("Enabled", True))


def user_enabled(email: str, google_username: str = "") -> bool:
    """False when an administrator disabled or deleted the user in Cognito (checked on every token refresh).

    Cognito keeps a Google account under its own username (Google_<number>) and does not find it by email, so a
    session started with Google is checked by that username. A password account with the same email, when there is
    one, must not be disabled either."""
    by_email = _enabled(email)
    if not google_username:
        return bool(by_email)
    return by_email is not False and bool(_enabled(google_username))


def set_password(email: str, new_password: str) -> None:
    _call("admin_set_user_password", UserPoolId=pool_id(), Username=email, Password=new_password, Permanent=True)
