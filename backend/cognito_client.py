"""
backend/cognito_client.py
Lightweight wrapper around boto3 cognito-idp.
All auth operations go through this module.
"""
import boto3
import logging
import json
import urllib.request
from functools import lru_cache
from typing import Optional

from backend.config import settings

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def get_cognito_client():
    """Return a cached boto3 Cognito IDP client."""
    kwargs = {"region_name": settings.COGNITO_REGION}
    # Use explicit credentials if provided (Lambda env vars)
    if settings.AWS_ACCESS_KEY_ID and settings.AWS_SECRET_ACCESS_KEY:
        kwargs["aws_access_key_id"] = settings.AWS_ACCESS_KEY_ID
        kwargs["aws_secret_access_key"] = settings.AWS_SECRET_ACCESS_KEY
    return boto3.client("cognito-idp", **kwargs)


@lru_cache(maxsize=1)
def get_jwks() -> dict:
    """
    Fetch Cognito JWKS (JSON Web Key Set) for JWT verification.
    Cached for the process lifetime (keys rotate rarely).
    """
    url = settings.COGNITO_JWKS_URL
    if not url:
        url = (
            f"https://cognito-idp.{settings.COGNITO_REGION}.amazonaws.com"
            f"/{settings.COGNITO_USER_POOL_ID}/.well-known/jwks.json"
        )
    with urllib.request.urlopen(url, timeout=5) as resp:
        return json.loads(resp.read())


def cognito_sign_up(email: str, password: str, full_name: str, phone: str = "", role: str = "Admin") -> dict:
    """
    Register a new user in Cognito.
    Returns: {"user_sub": str, "confirmed": bool}
    """
    client = get_cognito_client()
    user_attrs = [
        {"Name": "email", "Value": email},
        {"Name": "custom:full_name", "Value": full_name},
        {"Name": "custom:role", "Value": role},
    ]
    if phone:
        user_attrs.append({"Name": "phone_number", "Value": phone})

    resp = client.sign_up(
        ClientId=settings.COGNITO_CLIENT_ID,
        Username=email,
        Password=password,
        UserAttributes=user_attrs,
    )
    return {
        "user_sub": resp["UserSub"],
        "confirmed": resp.get("UserConfirmed", False),
        "destination": resp.get("CodeDeliveryDetails", {}).get("Destination", email),
    }


def cognito_confirm_sign_up(email: str, code: str) -> bool:
    """Confirm signup with email verification code."""
    client = get_cognito_client()
    client.confirm_sign_up(
        ClientId=settings.COGNITO_CLIENT_ID,
        Username=email,
        ConfirmationCode=code,
    )
    return True


def cognito_resend_confirmation(email: str) -> str:
    """Resend confirmation code. Returns delivery destination."""
    client = get_cognito_client()
    resp = client.resend_confirmation_code(
        ClientId=settings.COGNITO_CLIENT_ID,
        Username=email,
    )
    return resp.get("CodeDeliveryDetails", {}).get("Destination", email)


def cognito_login(email: str, password: str) -> dict:
    """
    Authenticate with email + password.
    Returns tokens: {"access_token", "id_token", "refresh_token", "expires_in"}
    """
    client = get_cognito_client()
    resp = client.initiate_auth(
        ClientId=settings.COGNITO_CLIENT_ID,
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters={
            "USERNAME": email,
            "PASSWORD": password,
        },
    )
    result = resp.get("AuthenticationResult", {})
    if not result:
        # Could be a NEW_PASSWORD_REQUIRED or other challenge
        challenge = resp.get("ChallengeName", "")
        raise ValueError(f"Auth challenge required: {challenge}")

    return {
        "access_token": result["AccessToken"],
        "id_token": result["IdToken"],
        "refresh_token": result["RefreshToken"],
        "expires_in": result.get("ExpiresIn", 3600),
        "token_type": result.get("TokenType", "Bearer"),
    }


def cognito_refresh_token(refresh_token: str) -> dict:
    """Get new access + id tokens using a refresh token."""
    client = get_cognito_client()
    resp = client.initiate_auth(
        ClientId=settings.COGNITO_CLIENT_ID,
        AuthFlow="REFRESH_TOKEN_AUTH",
        AuthParameters={"REFRESH_TOKEN": refresh_token},
    )
    result = resp.get("AuthenticationResult", {})
    return {
        "access_token": result["AccessToken"],
        "id_token": result["IdToken"],
        "expires_in": result.get("ExpiresIn", 3600),
    }


def cognito_forgot_password(email: str) -> str:
    """Trigger forgot password flow. Returns delivery destination."""
    client = get_cognito_client()
    resp = client.forgot_password(
        ClientId=settings.COGNITO_CLIENT_ID,
        Username=email,
    )
    return resp.get("CodeDeliveryDetails", {}).get("Destination", email)


def cognito_confirm_forgot_password(email: str, code: str, new_password: str) -> bool:
    """Confirm password reset with the OTP from email."""
    client = get_cognito_client()
    client.confirm_forgot_password(
        ClientId=settings.COGNITO_CLIENT_ID,
        Username=email,
        ConfirmationCode=code,
        Password=new_password,
    )
    return True


def cognito_change_password(access_token: str, old_password: str, new_password: str) -> bool:
    """Change password while logged in (requires current access token)."""
    client = get_cognito_client()
    client.change_password(
        AccessToken=access_token,
        PreviousPassword=old_password,
        ProposedPassword=new_password,
    )
    return True


def cognito_global_sign_out(access_token: str) -> bool:
    """Invalidate all tokens for the user (global sign-out)."""
    client = get_cognito_client()
    try:
        client.global_sign_out(AccessToken=access_token)
    except Exception as e:
        logger.warning(f"Global sign-out warning (non-fatal): {e}")
    return True


def cognito_get_user(access_token: str) -> dict:
    """Get user attributes from Cognito using access token."""
    client = get_cognito_client()
    resp = client.get_user(AccessToken=access_token)
    attrs = {a["Name"]: a["Value"] for a in resp.get("UserAttributes", [])}
    return {
        "username": resp.get("Username", ""),
        "sub": attrs.get("sub", ""),
        "email": attrs.get("email", ""),
        "email_verified": attrs.get("email_verified", "false") == "true",
        "phone_number": attrs.get("phone_number", ""),
        "phone_number_verified": attrs.get("phone_number_verified", "false") == "true",
        "full_name": attrs.get("custom:full_name", ""),
        "role": attrs.get("custom:role", "Admin"),
    }


def cognito_admin_get_user(email: str) -> Optional[dict]:
    """Admin lookup of a user by email (uses admin credentials)."""
    client = get_cognito_client()
    try:
        resp = client.admin_get_user(
            UserPoolId=settings.COGNITO_USER_POOL_ID,
            Username=email,
        )
        attrs = {a["Name"]: a["Value"] for a in resp.get("UserAttributes", [])}
        return {
            "username": resp.get("Username", ""),
            "sub": attrs.get("sub", ""),
            "email": attrs.get("email", ""),
            "email_verified": attrs.get("email_verified", "false") == "true",
            "full_name": attrs.get("custom:full_name", ""),
            "role": attrs.get("custom:role", "Admin"),
            "status": resp.get("UserStatus", ""),
            "enabled": resp.get("Enabled", True),
        }
    except client.exceptions.UserNotFoundException:
        return None


def cognito_update_user_attributes(access_token: str, full_name: str = None, phone: str = None, role: str = None) -> bool:
    """Update mutable user attributes."""
    client = get_cognito_client()
    attrs = []
    if full_name is not None:
        attrs.append({"Name": "custom:full_name", "Value": full_name})
    if phone is not None:
        attrs.append({"Name": "phone_number", "Value": phone})
    if role is not None:
        attrs.append({"Name": "custom:role", "Value": role})
    if not attrs:
        return True
    client.update_user_attributes(
        AccessToken=access_token,
        UserAttributes=attrs,
    )
    return True


def cognito_send_phone_verification(access_token: str) -> str:
    """Send OTP to user's phone number for verification."""
    client = get_cognito_client()
    resp = client.get_user_attribute_verification_code(
        AccessToken=access_token,
        AttributeName="phone_number",
    )
    return resp.get("CodeDeliveryDetails", {}).get("Destination", "")


def cognito_verify_phone(access_token: str, code: str) -> bool:
    """Verify phone number with OTP."""
    client = get_cognito_client()
    client.verify_user_attribute(
        AccessToken=access_token,
        AttributeName="phone_number",
        Code=code,
    )
    return True
