"""Server-side login sessions: one per signed-in device.

    SESSION#<sid> / SESSION      GSI1 USERSESSIONS#<user_id> / <created_at>#<sid>

* The app gets a short-lived access token (JWT, ``ACCESS_TOKEN_MINUTES``) that names the session, and a
  refresh token ``<sid>.<secret>``. Only a SHA-256 hash of the secret is stored.
* Every refresh rotates the secret. Presenting an old secret again (token theft or replay) revokes the
  whole session, except within a few seconds of a rotation, when it is just two tabs refreshing at once.
* A session ends after ``SESSION_IDLE_DAYS`` without use, or ``SESSION_MAX_DAYS`` after sign-in, whichever
  comes first. Logout, "log out all devices", password changes and removal from a clinic revoke sessions
  at once: every API request checks the session, so a revoked device is out on its next request.
* A session belongs to one clinic for its whole life. Someone who works in several clinics and has to choose one gets a session
  without a clinic first: it opens nothing but the list of their clinics, and ends after ``CHOOSE_SECONDS``.
"""

import hashlib
import hmac
import secrets
import time
from typing import List, Optional, Tuple

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from .config import get_settings
from .db import get_table
from .repository import _clean, _query_all, new_id, now_iso

# Two tabs (or the app and its WebView) refreshing at the same moment: the slower one presents the
# secret that was just replaced. Within this many seconds that is a race, not theft.
REUSE_GRACE_SECONDS = 20
CHOOSE_SECONDS = 15 * 60


class RefreshFailed(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def _key(sid: str) -> dict:
    return {"PK": f"SESSION#{sid}", "SK": "SESSION"}


def _limits() -> Tuple[int, int]:
    s = get_settings()
    return int(s.SESSION_IDLE_DAYS * 86400), int(s.SESSION_MAX_DAYS * 86400)


def create(user: dict, member: dict, device: str = "", ip: str = "", client: str = "web",
           google_username: str = "") -> Tuple[dict, str]:
    """Start a session after the password (or Google) was checked. Returns (session, refresh_token)."""
    now = int(time.time())
    max_age = _limits()[1] if member["clinic_id"] else CHOOSE_SECONDS
    sid = new_id()
    secret = secrets.token_urlsafe(32)
    session = {
        "id": sid,
        "user_id": user["id"],
        "email": user["email"],
        "clinic_id": member["clinic_id"],
        "role": member["role"],
        "client": client,
        "google_username": google_username,  # Cognito's name for a Google account; empty for a password sign-in
        "device": device[:200],
        "ip": ip[:64],
        "created_at": now_iso(),
        "created_ts": now,
        "last_seen_ts": now,
        "auth_ts": now,
        "absolute_exp": now + max_age,
        "rt_hash": _hash(secret),
        "prev_rt_hash": "",
        "rotated_ts": 0,
        "revoked": False,
        # Kept 7 days past its end so a replayed old token is still recognised, then DynamoDB deletes it (TTL).
        "expires_at": now + max_age + 7 * 86400,
    }
    get_table().put_item(Item={**_key(sid), "GSI1PK": f"USERSESSIONS#{user['id']}",
                               "GSI1SK": f"{session['created_at']}#{sid}", "type": "session", **session})
    return session, f"{sid}.{secret}"


def get(sid: str, consistent: bool = False) -> Optional[dict]:
    if not sid or len(sid) > 64:
        return None
    return _clean(get_table().get_item(Key=_key(sid), ConsistentRead=consistent).get("Item"))


def is_active(session: Optional[dict], now: Optional[int] = None) -> bool:
    if not session or session.get("revoked"):
        return False
    now = now or int(time.time())
    idle, _ = _limits()
    return now < session["absolute_exp"] and now - session["last_seen_ts"] < idle


def revoke(sid: str, reason: str) -> None:
    try:
        get_table().update_item(
            Key=_key(sid),
            UpdateExpression="SET revoked = :t, revoked_at = :at, revoke_reason = :r",
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeValues={":t": True, ":at": now_iso(), ":r": reason},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def ended_code(session: dict) -> str:
    """What to tell a device whose session was revoked."""
    reason = session.get("revoke_reason", "")
    return ("access_revoked" if reason in ("removed_from_clinic", "access_removed")
            else "session_expired" if reason in ("expired", "logout") else "session_revoked")


def list_for_user(user_id: str, active_only: bool = True) -> List[dict]:
    items = [_clean(i) for i in _query_all(IndexName="GSI1",
                                           KeyConditionExpression=Key("GSI1PK").eq(f"USERSESSIONS#{user_id}"))]
    now = int(time.time())
    return [s for s in items if not active_only or is_active(s, now)]


def revoke_all(user_id: str, reason: str, except_sid: str = "", clinic_id: str = "") -> int:
    count = 0
    for s in list_for_user(user_id, active_only=False):
        if s["id"] == except_sid or s.get("revoked"):
            continue
        if clinic_id and s.get("clinic_id") != clinic_id:
            continue
        revoke(s["id"], reason)
        count += 1
    return count


def refresh(token: str) -> Tuple[dict, str]:
    """Swap a refresh token for a new one (rotation). Returns (session, new_refresh_token).
    Raises RefreshFailed with code signed_out (no token), session_expired, refresh_race, access_revoked or session_revoked."""
    sid, _, secret = (token or "").partition(".")
    if not sid or not secret:
        raise RefreshFailed("signed_out")
    session = get(sid, consistent=True)
    if session is None:
        raise RefreshFailed("session_expired")
    if session.get("revoked"):
        raise RefreshFailed(ended_code(session))
    now = int(time.time())
    presented = _hash(secret)
    if hmac.compare_digest(presented, session.get("prev_rt_hash") or "-"):
        if now - int(session.get("rotated_ts") or 0) <= REUSE_GRACE_SECONDS:
            raise RefreshFailed("refresh_race")
        revoke(sid, "refresh_token_reuse")
        raise RefreshFailed("session_revoked")
    if not hmac.compare_digest(presented, session["rt_hash"]):
        revoke(sid, "refresh_token_invalid")
        raise RefreshFailed("session_revoked")
    if not is_active(session, now):
        revoke(sid, "expired")
        raise RefreshFailed("session_expired")

    new_secret = secrets.token_urlsafe(32)
    try:
        resp = get_table().update_item(
            Key=_key(sid),
            UpdateExpression="SET rt_hash = :new, prev_rt_hash = :old, rotated_ts = :now, last_seen_ts = :now",
            ConditionExpression="rt_hash = :old AND revoked = :f",
            ExpressionAttributeValues={":new": _hash(new_secret), ":old": presented, ":now": now, ":f": False},
            ReturnValues="ALL_NEW",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise RefreshFailed("refresh_race") from None
        raise
    return _clean(resp["Attributes"]), f"{sid}.{new_secret}"


def mark_reauthenticated(sid: str) -> None:
    get_table().update_item(Key=_key(sid), UpdateExpression="SET auth_ts = :t",
                            ExpressionAttributeValues={":t": int(time.time())})


def public(session: dict, current_sid: str = "") -> dict:
    return {
        "id": session["id"],
        "device": session.get("device") or "Unknown device",
        "client": session.get("client", "web"),
        "ip": session.get("ip", ""),
        "created_at": session.get("created_at", ""),
        "last_active_at": _iso(session.get("last_seen_ts")),
        "current": session["id"] == current_sid,
    }


def _iso(ts) -> str:
    from datetime import datetime, timezone

    return datetime.fromtimestamp(int(ts or 0), tz=timezone.utc).isoformat(timespec="seconds")

