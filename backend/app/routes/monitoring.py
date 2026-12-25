"""More > Staff & Patient Monitoring, for doctors and authorised administrators.

GET  /api/monitoring                          cards, staff, patients under treatment and patients requiring attention
GET  /api/monitoring/staff/{id}               one person: patients, sessions, activity and numbers, with the period before
GET  /api/monitoring/staff/{id}/report.pdf    the same as a PDF
GET  /api/monitoring/recovery                 the updates of the clinic, newest first
POST /api/monitoring/attention/review         mark reasons as reviewed

Every filter works on the server, on the same records the rest of the app uses.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Literal, Optional

from boto3.dynamodb.conditions import Key
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from .. import feedback, letterhead, monitoring, recovery, repository
from ..billing.calc import IST
from ..documents.staff_report import staff_report
from ..security import Context, require
from .recovery import shown as shown_update
from .treatment import _pdf

router = APIRouter()
viewer = require("monitoring.view")
AUDIT_READ = 1500  # entries of the activity log looked at for one page

ApptState = Literal["", "completed", "upcoming", "pending", "missed", "cancelled", "unmarked"]
RecoveryState = Literal["", "significant", "moderate", "slight", "none", "worse", "review", "missing"]


class Filters:
    def __init__(
        self,
        date_from: Optional[date] = Query(None),
        date_to: Optional[date] = Query(None),
        staff_id: str = Query("", max_length=64),
        patient_id: str = Query("", max_length=64),
        plan_status: Literal["", "active", "Completed", "In progress", "Scheduled", "Not scheduled"] = Query(""),
        appointment: ApptState = Query(""),
        recovery_status: RecoveryState = Query("", alias="recovery"),
        rating: Literal["", "positive", "neutral", "negative"] = Query(""),
        attention: bool = Query(False, description="Only patients who need attention"),
    ):
        self.since, self.until = monitoring.period(date_from, date_to)
        self.staff_id, self.patient_id, self.plan_status, self.appointment = staff_id, patient_id, plan_status, appointment
        self.recovery, self.rating, self.attention = recovery_status, rating, attention

    def cases(self, s: monitoring.Snapshot, appts: List[dict], open_ids: set) -> List[dict]:
        with_appt = {a["patient_id"] for a in appts} if self.appointment else None
        rated = {f["patient_id"] for f in self.feedback(s)} if self.rating else None
        return [
            c
            for c in s.cases
            if (not self.staff_id or self.staff_id in (c["staff_id"], c["doctor_id"]))
            and (not self.patient_id or c["patient_id"] == self.patient_id)
            and (not self.plan_status or (c["active"] if self.plan_status == "active" else c["status"] == self.plan_status))
            and (not self.recovery or (c["recovery"] or "missing") == self.recovery)
            and (with_appt is None or c["patient_id"] in with_appt)
            and (rated is None or c["patient_id"] in rated)
            and (not self.attention or c["patient_id"] in open_ids)
        ]

    def appts(self, s: monitoring.Snapshot) -> List[dict]:
        out = []
        for a in s.appts:
            if (self.staff_id and a.get("staff_id") != self.staff_id) or (self.patient_id and a["patient_id"] != self.patient_id):
                continue
            if self.appointment:
                state = monitoring.session_state(a, recovery.over(a, s.now))
                if state != self.appointment or (
                    state in ("completed", "missed", "cancelled") and not self.since <= a["date"] <= self.until
                ):
                    continue
            out.append(a)
        return out

    def feedback(self, s: monitoring.Snapshot) -> List[dict]:
        return [
            f
            for f in s.feedback
            if (not self.staff_id or f["staff_id"] == self.staff_id)
            and (not self.patient_id or f["patient_id"] == self.patient_id)
            and (not self.rating or feedback.mood(f["rating"]) == self.rating)
        ]

    @property
    def by_case(self) -> bool:
        """Filters that choose patients, so that the cards count only the appointments of those."""
        return bool(self.plan_status or self.recovery or self.attention or self.rating)


@router.get("")
def overview(f: Filters = Depends(), ctx: Context = Depends(viewer)) -> dict:
    s = monitoring.Snapshot(ctx, with_feedback=ctx.can("monitoring.feedback"))
    attention = s.attention() if ctx.can("monitoring.recovery") else []
    open_ids = {r["patient_id"] for r in attention if r["open"]}
    appts = f.appts(s)
    cases = f.cases(s, appts, open_ids)
    ids = {c["patient_id"] for c in cases}
    if f.by_case:
        appts = [a for a in appts if a["patient_id"] in ids]
    attention = [
        r
        for r in attention
        if (not f.patient_id or r["patient_id"] == f.patient_id)
        and (not f.staff_id or f.staff_id in (r["staff_id"], r["doctor_id"]))
        and (not f.by_case or r["patient_id"] in ids)
    ]
    fb = [x for x in f.feedback(s) if not f.by_case or f.rating or x["patient_id"] in ids]
    ctx.audit("monitoring.view", "clinic", ctx.clinic_id)
    staff = []
    if ctx.can("monitoring.staff"):
        staff = [
            {**s.person(i), "photo": s.staff[i]["photo"], **s.performance(i, f.since, f.until)}
            for i in s.staff_ids()
            if not f.staff_id or i == f.staff_id
        ]
    return {
        "since": f.since,
        "until": f.until,
        "today": s.today,
        "cards": monitoring.overview(s, f.since, f.until, cases, appts, attention, fb),
        "staff": staff,
        "cases": cases,
        "attention": attention,
        "options": {
            "staff": [{"id": i, "name": m["name"]} for i, m in s.staff.items()],
            "patients": sorted(
                ({"id": i, "name": n} for i, n in {c["patient_id"]: c["patient_name"] for c in s.cases}.items()),
                key=lambda p: p["name"].lower(),
            ),
        },
    }


# ---------- one staff member ----------

ACTIONS = {
    "patient.create": "Patient registered",
    "assessment.save": "Assessment saved",
    "treatment.plan.generate": "Plan draft made",
    "treatment.plan.edit": "Plan changed",
    "treatment.plan.approve": "Plan approved",
    "treatment.plan.restore": "Earlier plan brought back",
    "treatment.staff": "Patient assigned",
    "treatment.appointments": "Sessions booked",
    "appointment.create": "Appointment booked",
    "appointment.cancel": "Appointment cancelled",
    "appointment.restore": "Appointment brought back",
    "recovery.submit": "Recovery updated",
    "recovery.correct": "Recovery update corrected",
    "recovery.review": "Recovery update reviewed",
    "note.observation": "Observation written",
    "note.question": "Question sent",
    "note.feedback": "Feedback sent",
    "note.instruction": "Instruction sent",
    "note.reassessment": "New assessment asked for",
    "note.reply": "Question answered",
    "note.done": "Instruction done",
    "voice_note.create": "Voice assessment recorded",
    "scan.create": "Paper assessment scanned",
    "feedback.asked": "Feedback asked for",
}


def _what(e: dict) -> str:
    d = e.get("details") or {}
    if e["action"] == "appointment.update":
        fields = d.get("fields") or []
        if "status" in fields and d.get("status") in ("Completed", "Missed"):
            return f"Session {d['status'].lower()}"
        return "Appointment rescheduled" if {"date", "time"} & set(fields) else ""
    if e["action"] == "treatment.appointments":
        return f"{d.get('booked') or 0} sessions booked"
    return ACTIONS.get(e["action"], "")


def activity(ctx: Context, s: monitoring.Snapshot, person: dict, since: str, until: str) -> List[dict]:
    """What this person did, and what happened with their patients: from the clinic's activity log and the feedback, never typed in."""
    first, last = (datetime.fromisoformat(d).replace(tzinfo=IST) for d in (since, until))
    a, b = first.astimezone(timezone.utc), (last + timedelta(days=1)).astimezone(timezone.utc)
    entries: List[dict] = []
    days = Key("SK").between(a.isoformat(), b.isoformat())
    month = b.replace(day=1)
    while month.strftime("%Y-%m") >= a.strftime("%Y-%m") and len(entries) < AUDIT_READ:
        entries += [
            repository._clean(i)
            for i in ctx.repo.t.query_partition("PK", f"{ctx.repo.p}#AUDIT#{month:%Y-%m}", days, ScanIndexForward=False, Limit=AUDIT_READ)
        ]
        month = (month - timedelta(days=1)).replace(day=1)
    names = {m["user_id"]: m.get("full_name") or m["email"] for m in ctx.repo.list_staff()}
    patients = {i: p["full_name"] for i, p in s.patients.items()}
    out = []
    for e in entries:
        d, what = e.get("details") or {}, _what(e)
        given = e["action"] == "treatment.staff" and d.get("staff_id") == person["id"]
        if not what or not (given or (person["user_id"] and e["actor_id"] == person["user_id"])):
            continue
        pid = d.get("patient_id") or (e["target_id"] if e["target_type"] == "patient" else "")
        out.append(
            {
                "at": e["at"],
                "what": what,
                "patient_id": pid if pid in patients else "",
                "patient_name": patients.get(pid, ""),
                "by": names.get(e["actor_id"]) or e.get("actor_email", ""),
                "more": f"To {d['staff']}" if e["action"] == "treatment.staff" and not given and d.get("staff") else "",
            }
        )
    out += [
        {
            "at": f["created_at"],
            "what": "Feedback received",
            "patient_id": f["patient_id"],
            "patient_name": patients.get(f["patient_id"], ""),
            "by": patients.get(f["patient_id"], "Patient"),
            "more": f"{f['rating']} of 5 stars",
        }
        for f in s.feedback
        if f["staff_id"] == person["id"] and since <= f["day"] <= until
    ]
    return sorted(out, key=lambda x: x["at"], reverse=True)


def _person(ctx: Context, staff_id: str, date_from: Optional[date], date_to: Optional[date]) -> tuple:
    s = monitoring.Snapshot(ctx, with_feedback=ctx.can("monitoring.feedback"))
    person = s.person(staff_id)
    if not person["name"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team member not found")
    since, until = monitoring.period(date_from, date_to)
    return s, person, since, until


@router.get("/staff/{staff_id}")
def one_person(
    staff_id: str, date_from: Optional[date] = None, date_to: Optional[date] = None, ctx: Context = Depends(require("monitoring.staff"))
) -> dict:
    s, person, since, until = _person(ctx, staff_id, date_from, date_to)
    was = monitoring.before(since, until)
    return {
        "person": person,
        "since": since,
        "until": until,
        "before": {"since": was[0], "until": was[1]},
        "numbers": s.performance(staff_id, since, until),
        "earlier": s.performance(staff_id, *was),
        "cases": [c for c in s.cases if staff_id in (c["staff_id"], c["doctor_id"])],
        "sessions": s.session_rows(staff_id, since, max(until, "9999") if until >= s.today else until)[:600],
        "activity": activity(ctx, s, person, since, until)[:400],
        "can_report": ctx.can("monitoring.reports"),
    }


@router.get("/staff/{staff_id}/report.pdf")
def report(
    staff_id: str, date_from: Optional[date] = None, date_to: Optional[date] = None, ctx: Context = Depends(require("monitoring.reports"))
):
    s, person, since, until = _person(ctx, staff_id, date_from, date_to)
    cases = [c for c in s.cases if staff_id in (c["staff_id"], c["doctor_id"])]
    pids = {c["patient_id"] for c in cases}
    pdf = staff_report(
        {
            "person": person,
            "since": since,
            "until": until,
            "numbers": s.performance(staff_id, since, until),
            "cases": cases,
            "sessions": [x for x in s.session_rows(staff_id, since, until)],
            "attention": [r for r in s.attention() if r["patient_id"] in pids and r["open"]] if ctx.can("monitoring.recovery") else [],
            "feedback_shown": ctx.can("monitoring.feedback"),
            "made_by": ctx.member.get("full_name") or "",
            "made_at": s.now.isoformat(),
        },
        letterhead.pad(ctx.repo, "appointment"),
    )
    ctx.audit("monitoring.report", "user", person["user_id"] or staff_id, staff=person["name"], since=since, until=until)
    return _pdf(pdf, "Staff report", person["name"])


# ---------- recovery ----------


@router.get("/recovery")
def updates(f: Filters = Depends(), open_only: bool = False, ctx: Context = Depends(require("monitoring.recovery"))) -> dict:
    patients = {p["id"]: p["full_name"] for p in ctx.repo.list_patients()}
    items = [
        u
        for u in recovery.updates(ctx.repo).recent(monitoring.KEPT_DAYS)
        if u["patient_id"] in patients
        and f.since <= u["day"] <= f.until
        and (not f.staff_id or u["staff_id"] == f.staff_id)
        and (not f.patient_id or u["patient_id"] == f.patient_id)
        and (not f.recovery or u["status"] == f.recovery)
        and (not open_only or not u.get("reviewed"))
    ]
    count: Dict[str, int] = {k: sum(u["status"] == k for u in items) for k in recovery.STATUSES}
    return {
        "since": f.since,
        "until": f.until,
        "count": count,
        "total": len(items),
        "items": [{**shown_update(ctx, u), "patient_name": patients[u["patient_id"]]} for u in items[:300]],
    }


class ReviewIn(BaseModel):
    patient_id: str = Field(min_length=1, max_length=64)
    keys: List[str] = Field(min_length=1, max_length=40)


@router.post("/attention/review")
def review(body: ReviewIn, ctx: Context = Depends(require("monitoring.review"))) -> dict:
    """Marks these reasons as reviewed. The treatment plan stays as it is: a doctor decides about that."""
    s = monitoring.Snapshot(ctx, with_feedback=ctx.can("monitoring.feedback"))
    row = next((r for r in s.attention() if r["patient_id"] == body.patient_id), None)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Nothing to review for this patient")
    who = {"by_id": ctx.user_id, "by_name": ctx.member.get("full_name") or "", "at": repository.now_iso()}
    todo = [r for r in row["reasons"] if r["key"] in body.keys and not r["reviewed"]]

    def mark(rec: dict) -> Optional[dict]:
        return None if rec.get("reviewed") else {**rec, "reviewed": who}

    for r in todo:
        kind, _, ref = r["key"].partition(":")
        if kind in monitoring.SERIOUS:
            recovery.updates(ctx.repo).edit(ref, mark)
        elif kind == "feedback":
            feedback.answers(ctx.repo).edit(ref, mark)
        else:
            ctx.repo.t.put_item(Item={"PK": f"{ctx.repo.p}#ATTENTION", "SK": r["key"], "type": "attention_review", **who})
    if todo:
        ctx.audit("attention.review", "patient", body.patient_id, reasons=[r["label"] for r in todo])
    fresh = monitoring.Snapshot(ctx, with_feedback=ctx.can("monitoring.feedback")).attention()
    return next((r for r in fresh if r["patient_id"] == body.patient_id), row)
