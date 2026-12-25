"""Patient feedback: asking for it, and reading it. The patient's own page is in public_feedback.py.

GET  /api/feedback/ask                 patients who can be asked now, by the clinic's settings
POST /api/feedback/ask                 the link for one patient (the same one while it is still open)
GET  /api/feedback                     answers, average and trend
POST /api/feedback/{id}/review         mark as reviewed
GET  /api/feedback/settings            when and how often patients are asked
PUT  /api/feedback/settings
"""

from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from .. import feedback, letterhead, recovery, repository
from ..billing.store import BillingStore
from ..monitoring import plan_status
from ..security import Context, require
from ..treatment.store import TreatmentStore
from .patients import require_patient

router = APIRouter()
asker = require("feedback.ask")
reader = require("monitoring.feedback")


class AskIn(BaseModel):
    patient_id: str = Field(min_length=1, max_length=64)


class SettingsIn(BaseModel):
    feedback_every: int = Field(ge=0, le=50, description="Ask after this many completed sessions. 0 = not by number")
    feedback_at_end: bool = Field(description="Ask when the sessions of the plan are finished")
    feedback_gap_days: int = Field(ge=1, le=180, description="The least days between two requests to the same patient")


def _sessions(appts: List[dict]) -> List[dict]:
    return sorted((a for a in appts if a["status"] == "Completed" and a["date"]), key=lambda a: (a["date"], a["time"]))


@router.get("/ask")
def who_to_ask(ctx: Context = Depends(asker)) -> List[dict]:
    by_patient: dict = {}
    for a in ctx.repo.list_appointments():
        by_patient.setdefault(a["patient_id"], []).append(a)
    settings, asked = recovery.settings(ctx.repo), feedback.all_asked(ctx.repo)
    plans = {c["plan_id"]: c for c in TreatmentStore(ctx.repo).list_care()}

    def finished(appts: List[dict]) -> bool:
        last = (_sessions(appts) or [{}])[-1].get("plan_id")
        return last in plans and plan_status(plans[last], [a for a in appts if a.get("plan_id") == last])["status"] == "Completed"

    out = []
    for p in ctx.repo.list_patients():
        appts, last = by_patient.get(p["id"], []), asked.get(p["id"])
        why = feedback.why_ask(_sessions(appts), finished(appts), last, settings)
        # Sessions from before the clinic used this are not a reason to write to everybody at once
        if why and _sessions(appts)[-1]["date"] >= settings["since"] and ctx.sees(p):
            out.append(
                {
                    "patient_id": p["id"],
                    "patient_name": p["full_name"],
                    "why": why,
                    "staff_name": _sessions(appts)[-1].get("staff_name") or "",
                    "last_session": _sessions(appts)[-1]["date"],
                }
            )
    return out


@router.post("/ask", status_code=status.HTTP_201_CREATED)
def ask_patient(body: AskIn, ctx: Context = Depends(asker)) -> dict:
    """Makes the link. Sending it is up to the app (WhatsApp, SMS or any other), so it costs nothing."""
    patient = require_patient(ctx, body.patient_id)
    appts = _sessions(ctx.repo.list_patient_appointments(patient["id"]))
    if not appts:
        raise HTTPException(422, {"code": "no_session_yet", "message": "This patient has no completed session yet."})
    old, gap = feedback.asked(ctx.repo, patient["id"]), recovery.settings(ctx.repo)["feedback_gap_days"]
    again = feedback.is_open(old)
    if not again:
        if old and feedback.days_ago(old) < gap:
            what = "answered" if old.get("answered_at") else "was asked"
            raise HTTPException(
                409,
                {
                    "code": "asked_recently",
                    "message": f"{patient['full_name']} {what} a short time ago. You can ask again {gap} days after the last time.",
                },
            )
        last = appts[-1]
        care = _care(ctx, patient["id"], last.get("plan_id") or "")
        about = {
            "staff_id": last.get("staff_id") or "",
            "staff_name": last.get("staff_name") or "",
            "appointment_id": last["id"],
            "plan_id": last.get("plan_id") or "",
            "doctor_id": care.get("doctor_id") or "",
        }
        who = {"by_id": ctx.user_id, "by_name": ctx.member.get("full_name") or ""}
        try:
            old = feedback.ask(ctx.repo, patient["id"], about, who, old)
        except repository.Conflict:
            old = feedback.asked(ctx.repo, patient["id"])
        ctx.audit("feedback.asked", "patient", patient["id"], staff=about["staff_name"])
    clinic = ((ctx.repo.get_clinic_profile() or {}).get("clinic") or {}).get("name") or ctx.repo.clinic_name()
    first = patient["full_name"].split()[0]
    return {
        "path": feedback.link(ctx.clinic_id, old),
        "again": again,
        "asked_on": old["day"],
        "asked_by": old.get("by_name", ""),
        "patient_name": patient["full_name"],
        "phone": patient.get("phone") or "" if ctx.can("patients.contact") else "",
        "text": f"Hello {first}, thank you for coming to {clinic or 'our clinic'}. How was your treatment? "
        "It takes one minute, and it helps us and other patients:",
    }


def _care(ctx: Context, patient_id: str, plan_id: str) -> dict:
    return (TreatmentStore(ctx.repo).get_plan(patient_id, plan_id) or {}).get("care") or {} if plan_id else {}


def shown(items: List[dict], ctx: Context) -> List[dict]:
    names = {p["id"]: p["full_name"] for p in ctx.repo.list_patients(include_trashed=True)}
    return [
        {
            **{k: v for k, v in f.items() if k not in ("clinic_id", "unique", "type")},
            "patient_name": names.get(f["patient_id"], "Patient"),
            "mood": feedback.mood(f["rating"]),
        }
        for f in items
    ]


@router.get("")
def read(
    date_from: Optional[date] = Query(None),
    date_to: Optional[date] = Query(None),
    staff_id: str = "",
    patient_id: str = "",
    ctx: Context = Depends(reader),
) -> dict:
    since, until = (d.isoformat() if d else "" for d in (date_from, date_to))
    items = [
        f
        for f in feedback.answers(ctx.repo).recent(800)
        if f["day"] >= since
        and (not until or f["day"] <= until)
        and (not staff_id or f["staff_id"] == staff_id)
        and (not patient_id or f["patient_id"] == patient_id)
    ]
    clinic = ((ctx.repo.get_clinic_profile() or {}).get("clinic") or {}).get("name")
    return {
        "summary": feedback.summary(items),
        "items": shown(items[:300], ctx),
        "settings": recovery.settings(ctx.repo),
        "waiting": sum(feedback.is_open(a) for a in feedback.all_asked(ctx.repo).values()),
        "google": letterhead.review_url(BillingStore(ctx.repo).settings(), clinic),
        "can_change_settings": ctx.can("clinic.edit"),
    }


@router.post("/{feedback_id}/review")
def review(feedback_id: str, ctx: Context = Depends(reader)) -> dict:
    """The words and stars of the patient stay as they are."""
    who = {"by_id": ctx.user_id, "by_name": ctx.member.get("full_name") or "", "at": repository.now_iso()}
    saved = feedback.answers(ctx.repo).edit(feedback_id, lambda f: None if f.get("reviewed") else {**f, "reviewed": who})
    if saved is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Feedback not found")
    if (saved.get("reviewed") or {}).get("at") == who["at"]:
        ctx.audit("feedback.review", "patient", saved["patient_id"], feedback_id=feedback_id)
    return shown([saved], ctx)[0]


@router.get("/settings")
def read_settings(ctx: Context = Depends(reader)) -> dict:
    return recovery.settings(ctx.repo)


@router.put("/settings")
def save_settings(body: SettingsIn, ctx: Context = Depends(require("monitoring.feedback", "clinic.edit"))) -> dict:
    ctx.audit("feedback.settings", "clinic", ctx.clinic_id, **body.model_dump())
    return recovery.save_settings(ctx.repo, body.model_dump())
