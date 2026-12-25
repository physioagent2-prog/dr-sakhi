"""How a patient is doing, in the words of the people who treat them. Nothing here is guessed or made by the AI.

After a session the staff member writes an update: one per appointment. It is never overwritten. A correction keeps what was there
before, with who changed it, when and why. Doctors read every update, mark it as reviewed, and write notes next to it.
"""

from datetime import datetime, timedelta
from typing import Dict, List, Optional

from .billing.calc import now_ist, today_ist
from .records import Records
from .repository import appointment_minutes, now_iso

STATUSES = {
    "significant": "Significant Improvement",
    "moderate": "Moderate Improvement",
    "slight": "Slight Improvement",
    "none": "No Significant Change",
    "worse": "Condition Worsening",
    "review": "Requires Doctor Review",
}
IMPROVING = ("significant", "moderate", "slight")
URGENT = ("worse", "review")
WORDS = (
    "condition",
    "improvement",
    "difficulties",
    "patient_feedback",
    "response",
    "observations",
    "recommendations",
    "concerns",
    "comment",
)
CONTENT = ("status", "pain", *WORDS)

NOTES = {
    "observation": "Doctor's observation",
    "question": "Question",
    "feedback": "Feedback for staff",
    "instruction": "Follow-up instruction",
    "reassessment": "Reassessment requested",
}


def updates(repo) -> Records:
    return Records(repo, "recovery")


def notes(repo) -> Records:
    return Records(repo, "note")


# ---------- settings of this module ----------

DEFAULTS = {"feedback_every": 5, "feedback_at_end": True, "feedback_gap_days": 14}


def settings(repo) -> dict:
    """`since` = the day the clinic started to use recovery updates. Sessions before it are never called overdue."""
    key = {"PK": f"{repo.p}#MONITORING", "SK": "SETTINGS"}
    saved = repo.t.get_item(Key=key).get("Item")
    if saved is None:
        repo.t.update_item(
            Key=key,
            UpdateExpression="SET #s = if_not_exists(#s, :d)",
            ExpressionAttributeNames={"#s": "since"},
            ExpressionAttributeValues={":d": today_ist().isoformat()},
        )
        saved = {"since": today_ist().isoformat()}
    return {**DEFAULTS, "since": saved["since"], **{k: type(v)(saved[k]) for k, v in DEFAULTS.items() if k in saved}}


def save_settings(repo, changes: dict) -> dict:
    settings(repo)
    repo.t.update_item(
        Key={"PK": f"{repo.p}#MONITORING", "SK": "SETTINGS"},
        UpdateExpression="SET " + ", ".join(f"{k} = :{k}" for k in changes),
        ExpressionAttributeValues={f":{k}": v for k, v in changes.items()},
    )
    return settings(repo)


# ---------- sessions ----------


def over(appt: dict, now: Optional[datetime] = None) -> bool:
    """The session has ended by the clock."""
    if not (appt.get("date") and appt.get("time")):
        return False
    end = datetime.fromisoformat(f"{appt['date']}T{appt['time'][:5]}") + timedelta(minutes=appointment_minutes(appt))
    return end <= (now or now_ist()).replace(tzinfo=None)


def happened(appt: dict, now: Optional[datetime] = None) -> bool:
    """Completed, or its time is over and nobody said that it was missed."""
    return appt["status"] == "Completed" or (appt["status"] == "Confirmed" and over(appt, now))


def wants_update(appt: dict, written: set, since: str, now: Optional[datetime] = None) -> bool:
    """A session of a treatment plan that still has no update."""
    return bool(appt.get("plan_id")) and appt["id"] not in written and appt["date"] >= since and happened(appt, now)


def is_late(appt: dict, now: Optional[datetime] = None) -> bool:
    """More than a day after the session."""
    return over(appt, (now or now_ist()) - timedelta(hours=24))


# ---------- changes ----------


def corrected(rec: dict, new: dict, who: dict, reason: str) -> Optional[dict]:
    """The update with the new words. What was there stays in `corrections`. None when nothing is different."""
    before = {
        k: rec.get(k)
        for k in CONTENT
        if k in new and (rec.get(k) if rec.get(k) is not None else "") != (new[k] if new[k] is not None else "")
    }
    if not before:
        return None
    rec["corrections"] = [*(rec.get("corrections") or []), {"at": now_iso(), "reason": reason, "before": before, **who}]
    rec.update({k: new[k] for k in before})
    if rec["status"] in URGENT or rec.get("concerns"):
        rec.pop("reviewed", None)  # a doctor has to look at it again
    return rec


def needs_doctor(rec: dict) -> bool:
    return rec["status"] in URGENT or bool(rec.get("concerns"))


def timeline(
    care: List[dict],
    assessments: List[dict],
    appts: List[dict],
    recs: List[dict],
    notes_: List[dict],
    feedback: List[dict],
    names: Dict[str, str],
) -> List[dict]:
    """Everything that happened with one patient, newest first. Each entry says who and when."""
    out = []

    def add(at: str, kind: str, title: str, by: str = "", text: str = "", ref: str = "", **more) -> None:
        if at:
            out.append({"at": at, "kind": kind, "title": title, "by": by, "text": text, "ref": ref, **more})

    first = min((a["session_number"] for a in assessments), default=0)
    for a in assessments:
        draft = a.get("status") == "draft"
        title = "Initial assessment" if a["session_number"] == first else "Follow-up assessment"
        add(
            a["created_at"],
            "assessment",
            title + (" (draft)" if draft else ""),
            names.get(a.get("created_by"), ""),
            a.get("chief_complaint") or "",
            str(a["session_number"]),
        )
    for c in care:
        add(
            c.get("approved_at", ""),
            "plan",
            "Treatment plan approved",
            c.get("doctor_name", ""),
            f"{c.get('total_sessions') or 0} sessions in {c.get('duration_weeks') or 0} weeks",
            c["plan_id"],
        )
    written = {r.get("appointment_id") for r in recs}
    for a in appts:
        if a["status"] in ("Completed", "Missed", "Cancelled") and a["date"] and not (a["status"] == "Completed" and a["id"] in written):
            add(
                f"{a['date']}T{a['time'] or '00:00'}:00+05:30",
                "session",
                f"{a.get('session_type') or 'Appointment'} {a['status'].lower()}",
                a.get("staff_name", ""),
                "",
                a["id"],
                status=a["status"],
            )
    for r in recs:
        add(
            r["created_at"],
            "recovery",
            f"Session {r['session_number']} update" if r.get("session_number") else "Recovery update",
            r["author_name"],
            r.get("comment") or r.get("condition") or "",
            r["id"],
            status=r["status"],
        )
    for n in notes_:
        add(n["created_at"], n["kind"], NOTES[n["kind"]], n["by_name"], n["text"], n["id"])
    for f in feedback:
        add(f["created_at"], "patient_feedback", "Patient feedback", "", f.get("comments") or "", f["id"], rating=f["rating"])
    return sorted(out, key=lambda e: datetime.fromisoformat(e["at"].replace("Z", "+00:00")), reverse=True)
