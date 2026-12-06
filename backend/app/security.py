"""Password hashing and JWT tokens (no paid identity service needed)."""

from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import repository
from .config import get_settings

ALGORITHM = "HS256"
_bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), password_hash.encode())
    except ValueError:
        return False


def create_access_token(user: dict) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user["id"],
        "email": user["email"],
        "role": user["role"],
        "iat": now,
        "exp": now + timedelta(minutes=s.JWT_EXPIRE_MINUTES),
        "iss": "drsakhi",
        "env": s.APP_ENV,
    }
    return jwt.encode(payload, s.JWT_SECRET, algorithm=ALGORITHM)


def create_purpose_token(purpose: str, email: str, minutes: int) -> str:
    """Short-lived signed token for one job (verification polling, password reset link). Not a sign-in token."""
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {"purpose": purpose, "email": email.lower(), "iat": now, "exp": now + timedelta(minutes=minutes),
               "iss": "drsakhi-" + purpose}
    return jwt.encode(payload, s.JWT_SECRET, algorithm=ALGORITHM)


class TokenExpired(Exception):
    pass


def read_purpose_token(token: str, purpose: str) -> str:
    """Returns the email in the token. Raises TokenExpired, or ValueError when the token is not valid."""
    try:
        payload = jwt.decode(token, get_settings().JWT_SECRET, algorithms=[ALGORITHM], issuer="drsakhi-" + purpose)
    except jwt.ExpiredSignatureError:
        raise TokenExpired() from None
    except jwt.PyJWTError:
        raise ValueError("invalid token") from None
    if payload.get("purpose") != purpose or not payload.get("email"):
        raise ValueError("invalid token")
    return payload["email"]


def public_user(user: dict) -> dict:
    fields = ("id", "email", "full_name", "phone", "clinic_name", "role", "created_at")
    return {k: user.get(k) if k != "clinic_name" else user.get(k) or "" for k in fields}


def get_current_user(creds: HTTPAuthorizationCredentials = Depends(_bearer)) -> dict:
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": "session_expired", "message": "Your session has expired. Please log in again."},
        headers={"WWW-Authenticate": "Bearer"},
    )
    if creds is None:
        raise unauthorized
    s = get_settings()
    try:
        payload = jwt.decode(creds.credentials, s.JWT_SECRET, algorithms=[ALGORITHM], issuer="drsakhi")
    except jwt.PyJWTError:
        raise unauthorized from None
    if payload.get("env") != s.APP_ENV:  # a test token must not work in prod
        raise unauthorized
    user = repository.get_user_by_email(payload.get("email", ""))
    if user is None or user["id"] != payload.get("sub"):
        raise unauthorized
    return user
