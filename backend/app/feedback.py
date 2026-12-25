"""What patients say about their treatment. A patient opens a link without signing in and answers once.

    CLINIC#<c>#FEEDBACKASK / <patient>          the latest time they were asked: one row per patient, so nobody is asked twice
    CLINIC#<c>#PATIENT#<p> / FEEDBACK#<key>     the answer (records.py). Nobody in the clinic can write or change one

The link carries the clinic, the patient's id and a random key, signed by the server. It works for LINK_DAYS and for one answer.
"""

import hashlib
import hmac
import re
import secrets
from datetime import date
from typing import Dict, List, Optional, Tuple

from .billing.calc import today_ist
from .config import get_settings
from .records import Records
from .repository import ClinicRepo, _clean, now_iso

LINK_DAYS = 60
QUESTIONS = {"treatment": "The treatment", "staff": "How our staff talked with you", "appointments": "Booking and waiting time"}
POSITIVE, NEGATIVE = 4, 2  # 4 and 5 stars are positive, 1 and 2 negative


def answers(repo) -> Records:
    return Records(repo, "feedback")


# ---------- asking ----------


def _sign(body: str) -> str:
    key = f"feedback:{get_settings().JWT_SECRET}".encode()
    return hmac.new(key, body.encode(), hashlib.sha256).hexdigest()[:24]


def link(clinic_id: str, ask: dict) -> str:
    body = f"{clinic_id}.{ask['patient_id']}.{ask['key']}"
    return f"/feedback/{body}.{_sign(body)}"


def read_token(token: str) -> Optional[Tuple[str, str, str]]:
    body, _, sign = token.rpartition(".")
    if not re.fullmatch(r"[\w-]+\.[\w-]+\.[0-9a-f]{20}", body) or not hmac.compare_digest(sign.encode(), _sign(body).encode()):
        return None
    clinic_id, patient_id, key = body.split(".")
    return clinic_id, patient_id, key


def _key(repo, patient_id: str) -> dict:
    return {"PK": f"{repo.p}#FEEDBACKASK", "SK": patient_id}


def asked(repo, patient_id: str) -> Optional[dict]:
    return _clean(repo.t.get_item(Key=_key(repo, patient_id), ConsistentRead=True).get("Item"))


def all_asked(repo) -> Dict[str, dict]:
    return {i["SK"]: _clean(i) for i in repo.t.query_partition("PK", f"{repo.p}#FEEDBACKASK")}


def days_ago(ask: dict) -> int:
    return (today_ist() - date.fromisoformat(ask["day"])).days


def is_open(ask: Optional[dict]) -> bool:
    return bool(ask) and not ask.get("answered_at") and days_ago(ask) < LINK_DAYS


def ask(repo, patient_id: str, about: dict, who: dict, old: Optional[dict]) -> dict:
    """A new link. Conflict when somebody else asked in the same moment."""
    new = {**about, "patient_id": patient_id, "key": secrets.token_hex(10), "asked_at": now_iso(), "day": today_ist().isoformat(), **who}
    item = {**_key(repo, patient_id), "type": "feedback_ask", **new}
    if old:
        repo._put(item, "asked_at = :a", {":a": old["asked_at"]})
    else:
        repo._put(item, "attribute_not_exists(PK)")
    return new


def why_ask(done: List[dict], finished: bool, last: Optional[dict], settings: dict) -> str:
    """Why this patient could be asked now, by the clinic's own settings. "" when it is not the time. `done` = completed
    sessions, `finished` = all sessions of the plan are done."""
    if last and (is_open(last) or days_ago(last) < settings["feedback_gap_days"]):
        return ""
    since = [a for a in done if not last or a["date"] > last["day"]]
    if not since:
        return ""
    if settings["feedback_at_end"] and finished:
        return "Sessions finished"
    if settings["feedback_every"] and len(since) >= settings["feedback_every"]:
        return f"{len(since)} session{'s' if len(since) > 1 else ''} done"
    return ""


# ---------- answering ----------


def save(clinic_id: str, ask_: dict, data: dict) -> dict:
    """Raises Conflict when this link was already used."""
    repo = ClinicRepo(clinic_id)
    about = {k: ask_.get(k) or "" for k in ("patient_id", "staff_id", "staff_name", "doctor_id", "plan_id", "appointment_id")}
    rec = answers(repo).add({**about, **data, "unique": ask_["key"]})
    repo.t.update_item(
        Key=_key(repo, ask_["patient_id"]), UpdateExpression="SET answered_at = :a", ExpressionAttributeValues={":a": now_iso()}
    )
    return rec


def mood(rating: int) -> str:
    return "positive" if rating >= POSITIVE else "negative" if rating <= NEGATIVE else "neutral"


def average(values: List[int]) -> Optional[float]:
    return round(sum(values) / len(values), 1) if values else None


def summary(items: List[dict]) -> dict:
    ratings = [f["rating"] for f in items]
    months: Dict[str, List[int]] = {}
    for f in items:
        months.setdefault(f["day"][:7], []).append(f["rating"])
    return {
        "count": len(items),
        "average": average(ratings),
        **{m: sum(mood(r) == m for r in ratings) for m in ("positive", "neutral", "negative")},
        "stars": {str(n): ratings.count(n) for n in range(5, 0, -1)},
        "questions": [{"key": k, "label": q, "average": average([f[k] for f in items if f.get(k)])} for k, q in QUESTIONS.items()],
        "months": [{"month": m, "count": len(v), "average": average(v)} for m, v in sorted(months.items())],
    }
