"""Password hashing and JWT tokens (no paid identity service needed)."""

import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import FrozenSet, Optional, Set, Tuple

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from . import permissions, repository, sessions
from .config import get_settings
from .error_messages import api_error

ALGORITHM = "HS256"
_bearer = HTTPBearer(auto_error=False)
logger = logging.getLogger("drsakhi.security")


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), password_hash.encode())
    except ValueError:
        return False


def create_access_token(session: dict) -> str:
    """Short-lived token naming the session. Every request also checks the session is still active."""
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": session["user_id"],
        "sid": session["id"],
        "cid": session["clinic_id"],
        "role": session["role"],
        "email": session["email"],
        "iat": now,
        "exp": now + timedelta(minutes=s.ACCESS_TOKEN_MINUTES),
        "iss": "drsakhi",
        "typ": "access",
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


def public_user(user: dict, session: Optional[dict] = None, member: Optional[dict] = None) -> dict:
    fields = ("id", "email", "full_name", "phone", "clinic_name", "role", "created_at")
    out = {k: user.get(k) if k != "clinic_name" else user.get(k) or "" for k in fields}
    out["onboarding"] = user.get("onboarding") or {}
    out["start"] = user.get("start") or ""
    if session:
        out["clinic_id"] = session.get("clinic_id", "")
        out["clinic_role"] = session.get("role", "")
    if member:
        out["access"] = permissions.shown(member)
    return out


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else "unknown")


@dataclass
class Context:
    """Who is calling, from the verified token and the server-side session. Never from the request body."""

    user_id: str
    email: str
    clinic_id: str
    role: str
    session_id: str
    auth_ts: int
    ip: str = ""
    google: bool = False                                        # signed in with Google: may have no password here
    member: dict = field(default_factory=dict, repr=False)      # their membership, read for this request
    allowed: FrozenSet[str] = frozenset()                       # see app/permissions.py
    _repo: Optional[repository.ClinicRepo] = field(default=None, repr=False)
    _mine: Optional[Set[str]] = field(default=None, repr=False)

    @property
    def repo(self) -> repository.ClinicRepo:
        if self._repo is None:
            self._repo = repository.ClinicRepo(self.clinic_id, self.user_id)
        return self._repo

    @property
    def actor(self) -> dict:
        return {"user_id": self.user_id, "email": self.email, "session_id": self.session_id, "ip": self.ip}

    # ----- what this person may do -----
    @property
    def is_owner(self) -> bool:
        return self.role == "owner"

    def can(self, *keys: str) -> bool:
        return all(k in self.allowed for k in keys)

    def need(self, *keys: str) -> None:
        for k in keys:
            if k not in self.allowed:
                raise no_access(k)

    @property
    def staff_id(self) -> str:
        """Their id as someone who takes appointments (scheduling.py)."""
        from .scheduling import staff_id_of

        return self.member.get("staff_id") or staff_id_of(self.email)

    def my_patients(self) -> Optional[Set[str]]:
        """The patients assigned to them: by an appointment, or by a treatment plan. None = every patient of the clinic."""
        if self.can("patients.all"):
            return None
        if self._mine is None:
            from .treatment.store import TreatmentStore

            me = self.staff_id
            self._mine = {a["patient_id"] for a in self.repo.list_appointments() if a.get("staff_id") == me} | {
                c["patient_id"] for c in TreatmentStore(self.repo).list_care() if me in (c.get("staff_id"), c.get("doctor_id"))}
        return self._mine

    def sees(self, patient: dict) -> bool:
        """May they open this patient? Those they registered themselves are theirs too."""
        mine = None if patient.get("created_by") == self.user_id else self.my_patients()
        return mine is None or patient["id"] in mine

    def audit(self, action: str, target_type: str = "", target_id: str = "", **details) -> None:
        try:
            self.repo.audit(action, self.actor, target_type, target_id, **details)
        except Exception:  # noqa: BLE001 (an audit write must never break the user's action; it is logged)
            logger.exception("audit write failed: %s %s", action, target_id)


def _unauthorized(code: str) -> HTTPException:
    err = api_error(code)
    err.status_code = 401
    err.headers = {"WWW-Authenticate": "Bearer"}
    return err


def no_access(key: str) -> HTTPException:
    err = api_error("forbidden_role")
    label = permissions.PERMISSIONS[key].label
    err.detail = {**err.detail, "permission": key,
                  "message": f"You don't have access to this: {label}. Ask the clinic owner to switch it on for you."}
    return err


def get_session(creds: HTTPAuthorizationCredentials = Depends(_bearer)) -> dict:
    """The active session named by the access token. It may have no clinic yet (sessions.py): only the routes that list and choose
    clinics may use this directly."""
    if creds is None:
        raise _unauthorized("session_expired")
    s = get_settings()
    try:
        payload = jwt.decode(creds.credentials, s.JWT_SECRET, algorithms=[ALGORITHM], issuer="drsakhi")
    except jwt.ExpiredSignatureError:
        raise _unauthorized("token_expired") from None
    except jwt.PyJWTError:
        raise _unauthorized("session_expired") from None
    if payload.get("env") != s.APP_ENV or payload.get("typ") != "access" or not payload.get("sid"):
        raise _unauthorized("session_expired")  # a test token must not work in prod; old tokens have no session
    session = sessions.get(payload["sid"])
    if not sessions.is_active(session) or session["user_id"] != payload.get("sub"):
        raise _unauthorized(sessions.ended_code(session) if session and session.get("revoked") else "session_expired")
    return session


def get_context(request: Request, session: dict = Depends(get_session)) -> Context:
    if not session["clinic_id"]:
        raise api_error("choose_clinic")
    # Read for every request, so a change of access works on the very next one, on every device, without signing in again
    member = repository.get_membership(session["user_id"], session["clinic_id"])
    if member is None or member.get("status", "active") != "active":
        raise _unauthorized("access_revoked")
    request.state.access_version = int(member.get("access_version") or 0)     # the app reloads its menus when this changes
    return Context(
        user_id=session["user_id"],
        email=session["email"],
        clinic_id=session["clinic_id"],
        role=member["role"],
        member=member,
        allowed=permissions.granted(member),
        session_id=session["id"],
        auth_ts=int(session.get("auth_ts") or 0),
        google=bool(session.get("google_username")),
        ip=client_ip(request),
    )


def get_current_user(ctx: Context = Depends(get_context)) -> dict:
    user = repository.get_user_by_email(ctx.email)
    if user is None or user["id"] != ctx.user_id or user.get("disabled"):
        raise _unauthorized("session_expired")
    return user


def get_person(session: dict = Depends(get_session)) -> Tuple[dict, dict]:
    """(session, user), with or without a clinic."""
    user = repository.get_user_by_email(session["email"])
    if user is None or user["id"] != session["user_id"] or user.get("disabled"):
        raise _unauthorized("session_expired")
    return session, user


def require(*keys: str):
    """Dependency: the caller needs all of these permissions (app/permissions.py)."""
    unknown = [k for k in keys if k not in permissions.ALL]
    if unknown:
        raise ValueError(f"unknown permission {unknown}")

    def check(ctx: Context = Depends(get_context)) -> Context:
        ctx.need(*keys)
        return ctx

    return check


def require_any(*keys: str):
    """Dependency: one of these permissions is enough."""
    def check(ctx: Context = Depends(get_context)) -> Context:
        if not any(ctx.can(k) for k in keys):
            raise no_access(keys[0])
        return ctx

    return check


def require_recent_auth(ctx: Context = Depends(get_context)) -> Context:
    """Dependency for sensitive actions: the password must have been entered in the last REAUTH_MINUTES."""
    if time.time() - ctx.auth_ts > get_settings().REAUTH_MINUTES * 60:
        err = api_error("reauth_required")
        err.detail = {**err.detail, "google": ctx.google}
        raise err
    return ctx
