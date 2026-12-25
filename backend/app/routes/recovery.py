"""Recovery updates after a session, and the notes doctors and staff write to each other about a patient.

GET  /api/recovery/due                       sessions that still need an update: mine, or everyone's (monitoring.recovery)
GET  /api/recovery/patients/{id}             the timeline, every update, notes and what is still to be written
GET  /api/recovery/sessions/{appointment}    what the form shows before anything is typed
POST /api/recovery/updates                   write the update of a session (one per appointment)
PUT  /api/recovery/updates/{id}              correct my own; the first words stay in the history
POST /api/recovery/updates/{id}/review       a doctor has read it
GET  /api/recovery/notes                     questions and instructions I am part of
POST /api/recovery/notes                     observation, question, feedback, instruction or a request to assess again
POST /api/recovery/notes/{id}/replies        answer
POST /api/recovery/notes/{id}/done           an instruction or request is taken care of
"""

from datetime import date
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator, model_validator

from .. import notices, people, recovery, repository, scheduling
from ..billing.calc import today_ist
from ..records import Records
from ..security import Context, no_access, require
from ..treatment.context import patient_age
from ..treatment.store import TreatmentStore
from .patients import require_patient, stale

router = APIRouter()
reader = require("recovery.view")
Status = Literal["significant", "moderate", "slight", "none", "worse", "review"]


def _error(code: int, key: str, message: str, **more) -> HTTPException:
    return HTTPException(code, {"code": key, "message": message, **more})


class UpdateText(BaseModel):
    status: Status
    pain: Optional[int] = Field(default=None, ge=0, le=10)
    condition: str = Field(default="", max_length=2000, description="How the patient is now")
    improvement: str = Field(default="", max_length=2000)
    difficulties: str = Field(default="", max_length=2000)
    patient_feedback: str = Field(default="", max_length=2000, description="What the patient says")
    response: str = Field(default="", max_length=2000, description="How the patient took the treatment")
    observations: str = Field(default="", max_length=2000)
    recommendations: str = Field(default="", max_length=2000)
    concerns: str = Field(default="", max_length=2000, description="Something a doctor should know. It is highlighted.")
    comment: str = Field(default="", max_length=300, description="The short version, shown in lists")

    @field_validator(*recovery.WORDS, mode="before")
    @classmethod
    def _strip(cls, v):
        return v.strip() if isinstance(v, str) else v

    @model_validator(mode="after")
    def _something(self):
        if not any(getattr(self, k) for k in recovery.WORDS):
            raise ValueError("Write at least one sentence about the patient.")
        return self


class UpdateIn(UpdateText):
    patient_id: str = Field(min_length=1, max_length=64)
    appointment_id: str = Field(min_length=1, max_length=64)
    mark_completed: bool = Field(default=True, description="Also mark the appointment as completed")


class CorrectionIn(UpdateText):
    version: int = Field(ge=1)
    reason: str = Field(min_length=3, max_length=300)


class NoteIn(BaseModel):
    kind: Literal["observation", "question", "feedback", "instruction", "reassessment"]
    text: str = Field(min_length=2, max_length=3000)
    patient_id: str = Field(default="", max_length=64)
    to: str = Field(default="", max_length=64, description="User id of the colleague. Empty = the staff member of the patient")
    update_id: str = Field(default="", max_length=64)


class ReplyIn(BaseModel):
    text: str = Field(min_length=1, max_length=3000)


def _who(ctx: Context) -> dict:
    return {"by_id": ctx.user_id, "by_name": ctx.member.get("full_name") or ctx.email.split("@")[0]}


def _plans(ctx: Context, patient_id: str) -> List[dict]:
    return [
        p["care"] | {"plan_id": p["id"], "patient_id": patient_id}
        for p in TreatmentStore(ctx.repo).list_patient_plans(patient_id)
        if p.get("care")
    ]


def may_write_for(ctx: Context, appt: dict) -> bool:
    """Their own session, one without a staff member, or any session for those who see everyone's appointments."""
    return ctx.can("recovery.submit") and (not appt.get("staff_id") or appt["staff_id"] == ctx.staff_id or ctx.can("appointments.all"))


def shown(ctx: Context, rec: dict) -> dict:
    return {
        **{k: v for k, v in rec.items() if k not in ("clinic_id", "unique", "type")},
        "status_label": recovery.STATUSES[rec["status"]],
        "mine": rec["author_id"] == ctx.user_id,
        "can_correct": rec["author_id"] == ctx.user_id and ctx.can("recovery.correct"),
        "can_review": ctx.can("monitoring.review"),
        "needs_doctor": recovery.needs_doctor(rec) and not rec.get("reviewed"),
    }


def _session(a: dict, patient: Optional[dict], care: Optional[dict] = None) -> dict:
    return {
        "appointment_id": a["id"],
        "patient_id": a["patient_id"],
        "patient_name": (patient or {}).get("full_name") or a["patient_name"],
        "age": patient_age(patient) if patient else None,
        "plan_id": a.get("plan_id") or "",
        "date": a["date"],
        "time": a["time"],
        "session_number": a.get("session_number") or 0,
        "session_type": a.get("session_type") or "",
        "status": a["status"],
        "total_sessions": (care or {}).get("total_sessions") or 0,
        "staff_id": a.get("staff_id") or "",
        "staff_name": a.get("staff_name") or "",
        "late": recovery.is_late(a),
    }


def due_sessions(ctx: Context, everyone: bool = False) -> List[dict]:
    """Oldest first."""
    since = recovery.settings(ctx.repo)["since"]
    appts = [
        a
        for a in ctx.repo.list_appointments(date_from=since, date_to=today_ist().isoformat())
        if everyone or a.get("staff_id") == ctx.staff_id
    ]
    if not any(recovery.wants_update(a, set(), since) for a in appts):
        return []
    days = (today_ist() - date.fromisoformat(since)).days + 2
    written = {r["appointment_id"] for r in recovery.updates(ctx.repo).recent(days)}
    patients = {p["id"]: p for p in ctx.repo.list_patients()}
    care = {(c["patient_id"], c["plan_id"]): c for c in TreatmentStore(ctx.repo).list_care()}
    todo = [
        a for a in appts if recovery.wants_update(a, written, since) and a["patient_id"] in patients and ctx.sees(patients[a["patient_id"]])
    ]
    return [
        _session(a, patients[a["patient_id"]], care.get((a["patient_id"], a["plan_id"])))
        for a in sorted(todo, key=lambda a: (a["date"], a["time"]))
    ]


@router.get("/due")
def due(everyone: bool = False, ctx: Context = Depends(require("recovery.submit"))) -> List[dict]:
    if everyone:
        ctx.need("monitoring.recovery")
    return due_sessions(ctx, everyone)


def visible_note(ctx: Context, n: dict) -> bool:
    """A question or feedback is between two people; reviewers see all. What is about the treatment is for everyone who treats."""
    return (
        ctx.can("monitoring.review")
        or ctx.user_id in (n["by_id"], n.get("to_id"))
        or (bool(n.get("patient_id")) and n["kind"] in ("observation", "instruction", "reassessment"))
    )


def shown_note(ctx: Context, n: dict) -> dict:
    party = ctx.user_id in (n["by_id"], n.get("to_id"))
    return {
        **{k: v for k, v in n.items() if k not in ("clinic_id", "unique", "type")},
        "kind_label": recovery.NOTES[n["kind"]],
        "mine": n["by_id"] == ctx.user_id,
        "can_reply": party or ctx.can("monitoring.review"),
        "can_finish": n["kind"] in ("instruction", "reassessment") and not n.get("done") and (party or ctx.can("monitoring.review")),
    }


@router.get("/patients/{patient_id}")
def patient_recovery(patient_id: str, ctx: Context = Depends(reader)) -> dict:
    patient = require_patient(ctx, patient_id)
    care = _plans(ctx, patient_id)
    appts = ctx.repo.list_patient_appointments(patient_id, include_cancelled=True)
    recs = recovery.updates(ctx.repo).of_patient(patient_id)
    notes = [n for n in recovery.notes(ctx.repo).of_patient(patient_id) if visible_note(ctx, n)]
    feedback = Records(ctx.repo, "feedback").of_patient(patient_id) if ctx.can("monitoring.feedback") else []
    names = {m["user_id"]: m.get("full_name", "") for m in ctx.repo.list_staff()}
    since, written = recovery.settings(ctx.repo)["since"], {r["appointment_id"] for r in recs}
    plan = max(care, key=lambda c: c.get("approved_at") or "", default=None)
    of_plan = [a for a in appts if plan and a.get("plan_id") == plan["plan_id"]]
    coming = sorted((a for a in appts if a["status"] == "Confirmed" and not recovery.over(a)), key=lambda a: (a["date"], a["time"]))
    ctx.audit("recovery.view", "patient", patient_id)
    return {
        "patient": {
            "id": patient_id,
            "full_name": patient["full_name"],
            "age": patient_age(patient),
            "gender": patient.get("gender") or "",
        },
        "plan": plan
        and {k: plan.get(k) for k in ("plan_id", "doctor_name", "staff_name", "total_sessions", "duration_weeks", "approved_at")}
        | {"completed": sum(a["status"] == "Completed" for a in of_plan), "missed": sum(a["status"] == "Missed" for a in of_plan)},
        "next": _session(coming[0], patient) if coming else None,
        "due": [
            _session(a, patient, plan)
            for a in sorted(appts, key=lambda a: (a["date"], a["time"]))
            if recovery.wants_update(a, written, since) and may_write_for(ctx, a)
        ],
        "updates": [shown(ctx, r) for r in reversed(recs)],
        "notes": [shown_note(ctx, n) for n in reversed(notes)],
        "timeline": recovery.timeline(
            care,
            ctx.repo.list_clinical("assessment", patient_id) if ctx.can("assessments.view") else [],
            appts,
            recs,
            notes,
            feedback,
            names,
        ),
    }


def _appointment(ctx: Context, appt_id: str) -> dict:
    appt = ctx.repo.get_appointment(appt_id, consistent=True)
    if appt is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    require_patient(ctx, appt["patient_id"])
    if not may_write_for(ctx, appt):
        raise _error(403, "not_your_session", f"This session is with {appt.get('staff_name') or 'a colleague'}. They write its update.")
    return appt


@router.get("/sessions/{appointment_id}")
def session_form(appointment_id: str, ctx: Context = Depends(require("recovery.submit"))) -> dict:
    """What the form fills in by itself, and the last update of the patient to compare with."""
    appt = _appointment(ctx, appointment_id)
    patient = require_patient(ctx, appt["patient_id"])
    recs = recovery.updates(ctx.repo).of_patient(patient["id"])
    care = next((c for c in _plans(ctx, patient["id"]) if c["plan_id"] == appt.get("plan_id")), None)
    written = next((r for r in recs if r["appointment_id"] == appointment_id), None)
    return {
        "session": _session(appt, patient, care),
        "written": written and shown(ctx, written),
        "last": shown(ctx, recs[-1]) if recs and recs[-1] is not written else None,
        "started": appt["status"] != "Confirmed" or _started(appt),
    }


def _started(appt: dict) -> bool:
    from ..billing.calc import now_ist

    return f"{appt['date']} {appt['time']}" <= now_ist().strftime("%Y-%m-%d %H:%M")


def _tell_doctors(ctx: Context, rec: dict, patient: dict, corrected: bool = False) -> None:
    """Those who review, and always the doctor of the plan."""
    if not recovery.needs_doctor(rec):
        return
    label = recovery.STATUSES[rec["status"]] if rec["status"] in recovery.URGENT else "Concern"
    notices.send(
        ctx,
        {*people.with_permission(ctx, "monitoring.review"), people.user_of(ctx, rec.get("doctor_id") or "")},
        "concern",
        f"{label}: {patient['full_name']}",
        rec.get("concerns") or rec.get("comment") or rec.get("condition") or ("Corrected update" if corrected else ""),
        patient["id"],
        rec["id"],
        urgent=True,
    )


@router.post("/updates", status_code=status.HTTP_201_CREATED)
def submit(body: UpdateIn, ctx: Context = Depends(require("recovery.submit"))) -> dict:
    """The patient, plan, session, staff member and time come from the appointment, never from the request."""
    appt = _appointment(ctx, body.appointment_id)
    if appt["patient_id"] != body.patient_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    if appt["status"] in ("Cancelled", "Missed", "Pending"):
        raise _error(422, "session_not_held", f"This appointment is {appt['status'].lower()}, so there is no session to write about.")
    if appt["status"] == "Confirmed" and not _started(appt):
        raise _error(422, "session_not_started", "This session has not started yet.")
    patient = require_patient(ctx, body.patient_id)
    care = next((c for c in _plans(ctx, patient["id"]) if c["plan_id"] == appt.get("plan_id")), {})
    data = body.model_dump(include=set(recovery.CONTENT))
    who = _who(ctx)
    try:
        rec = recovery.updates(ctx.repo).add(
            {
                **data,
                "unique": appt["id"],
                "patient_id": patient["id"],
                "appointment_id": appt["id"],
                "plan_id": appt.get("plan_id") or "",
                "session_number": appt.get("session_number") or 0,
                "session_date": appt["date"],
                "session_time": appt["time"],
                "staff_id": appt.get("staff_id") or ctx.staff_id,
                "staff_name": appt.get("staff_name") or who["by_name"],
                "doctor_id": care.get("doctor_id") or "",
                "author_id": who["by_id"],
                "author_name": who["by_name"],
                "corrections": [],
            }
        )
    except repository.Conflict:
        raise _error(409, "already_written", "This session already has an update. Open it to correct it.") from None
    done = appt["status"] == "Completed"
    if body.mark_completed and not done and ctx.can("appointments.status"):
        try:
            done = ctx.repo.update_appointment(appt["id"], {"status": "Completed"}) is not None
            ctx.audit("appointment.update", "appointment", appt["id"], patient_id=patient["id"], fields=["status"], status="Completed")
        except (repository.StaleVersion, repository.SlotTaken):
            done = False  # someone changed it in the same second; the update itself is safe
    ctx.repo.keep_patient(patient["id"])
    ctx.audit("recovery.submit", "patient", patient["id"], update_id=rec["id"], status=rec["status"], session_number=rec["session_number"])
    _tell_doctors(ctx, rec, patient)
    return {"update": shown(ctx, rec), "completed": done}


def _update(ctx: Context, update_id: str) -> dict:
    rec = recovery.updates(ctx.repo).get(update_id)
    if rec is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Update not found")
    require_patient(ctx, rec["patient_id"])
    return rec


@router.put("/updates/{update_id}")
def correct(update_id: str, body: CorrectionIn, ctx: Context = Depends(require("recovery.correct"))) -> dict:
    rec = _update(ctx, update_id)
    if rec["author_id"] != ctx.user_id:
        raise _error(403, "not_yours", f"Only {rec['author_name']} can correct this update. Add an observation instead.")
    new = body.model_dump(include=set(recovery.CONTENT))
    who, patient = _who(ctx), require_patient(ctx, rec["patient_id"])

    def change(now: dict) -> Optional[dict]:
        if now["version"] != body.version:
            raise stale(repository.StaleVersion(now))
        return recovery.corrected(now, new, who, body.reason.strip())

    saved = recovery.updates(ctx.repo).edit(update_id, change)
    if saved["version"] != body.version:
        ctx.audit("recovery.correct", "patient", rec["patient_id"], update_id=update_id, reason=body.reason, status=saved["status"])
        _tell_doctors(ctx, saved, patient, corrected=True)
    return shown(ctx, saved)


@router.post("/updates/{update_id}/review")
def review(update_id: str, ctx: Context = Depends(require("monitoring.review"))) -> dict:
    rec = _update(ctx, update_id)
    who = _who(ctx)
    saved = recovery.updates(ctx.repo).edit(
        update_id, lambda r: None if r.get("reviewed") else {**r, "reviewed": {**who, "at": repository.now_iso()}}
    )
    if not rec.get("reviewed"):
        ctx.audit("recovery.review", "patient", rec["patient_id"], update_id=update_id)
        notices.send(
            ctx,
            [rec["author_id"]],
            "reviewed",
            f"{who['by_name']} reviewed your update",
            patient_name(ctx, rec["patient_id"]),
            rec["patient_id"],
            update_id,
        )
    return shown(ctx, saved)


def patient_name(ctx: Context, patient_id: str) -> str:
    return (ctx.repo.get_patient(patient_id) or {}).get("full_name", "") if patient_id else ""


# ---------- notes ----------


@router.get("/notes")
def my_notes(ctx: Context = Depends(reader)) -> List[dict]:
    """The questions, feedback, instructions and requests of the last year that I sent or got. Reviewers see everyone's."""
    everyone = ctx.can("monitoring.review")
    notes = [n for n in recovery.notes(ctx.repo).recent(365) if everyone or ctx.user_id in (n["by_id"], n.get("to_id"))][:200]
    names = {p["id"]: p for p in ctx.repo.list_patients(include_trashed=True)} if notes else {}
    return [
        {**shown_note(ctx, n), "patient_name": names.get(n.get("patient_id"), {}).get("full_name", "")}
        for n in notes
        if not n.get("patient_id") or (n["patient_id"] in names and ctx.sees(names[n["patient_id"]]))
    ]


def _recipient(ctx: Context, body: NoteIn, patient: Optional[dict]) -> Optional[Context]:
    if body.to:
        to = people.one(ctx, body.to)
        if to is None:
            raise _error(422, "staff_not_active", "This staff member is not active in your clinic. Choose someone else.")
    else:
        care = max(_plans(ctx, patient["id"]), key=lambda c: c.get("approved_at") or "", default={}) if patient else {}
        own_doctor = not ctx.can("monitoring.review")
        to = people.one(ctx, people.user_of(ctx, care.get("doctor_id" if own_doctor else "staff_id") or ""))
    if to and patient and not (to.can("recovery.view") and to.sees(patient)):
        if not body.to:
            return None
        raise _error(
            422,
            "no_patient_access",
            f"{to.member.get('full_name') or 'This person'} has no access to this patient's recovery. "
            "Assign the patient to them, or change their access first.",
        )
    return to if to and to.user_id != ctx.user_id else None


@router.post("/notes", status_code=status.HTTP_201_CREATED)
def write_note(body: NoteIn, ctx: Context = Depends(reader)) -> dict:
    """Doctors write every kind. Whoever writes recovery updates can ask the doctor a question."""
    if not ctx.can("monitoring.review") and not (body.kind == "question" and ctx.can("recovery.submit")):
        raise no_access("monitoring.review")
    patient = require_patient(ctx, body.patient_id) if body.patient_id else None
    if patient is None and body.kind in ("observation", "instruction", "reassessment"):
        raise _error(422, "patient_missing", "Choose the patient first.")
    if body.update_id and _update(ctx, body.update_id)["patient_id"] != body.patient_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Update not found")
    to = _recipient(ctx, body, patient)
    who = _who(ctx)
    if to is None and body.kind in ("question", "feedback"):
        if ctx.can("monitoring.review"):
            raise _error(422, "recipient_missing", "Choose who should get this.")
        if not [u for u in people.with_permission(ctx, "monitoring.review") if u != ctx.user_id]:
            raise _error(422, "recipient_missing", "No doctor in your clinic can answer yet. Ask the clinic owner.")
    note = recovery.notes(ctx.repo).add(
        {
            "kind": body.kind,
            "text": body.text.strip(),
            "patient_id": body.patient_id,
            "update_id": body.update_id,
            "to_id": to.user_id if to else "",
            "to_name": (to.member.get("full_name") or "") if to else "",
            "replies": [],
            **who,
        }
    )
    ctx.audit(f"note.{body.kind}", "patient" if patient else "note", body.patient_id or note["id"], note_id=note["id"], to=note["to_name"])
    # A question of the staff without a doctor on the plan goes to everyone who reviews
    send_to = [to.user_id] if to else people.with_permission(ctx, "monitoring.review") if body.kind == "question" else []
    about = f": {patient['full_name']}" if patient else ""
    notices.send(
        ctx,
        send_to,
        body.kind,
        f"{recovery.NOTES[body.kind]} from {who['by_name']}{about}",
        note["text"],
        body.patient_id,
        note["id"],
        urgent=body.kind != "observation",
    )
    return shown_note(ctx, note)


def _note(ctx: Context, note_id: str) -> dict:
    n = recovery.notes(ctx.repo).get(note_id)
    if n is None or not visible_note(ctx, n):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Note not found")
    if n.get("patient_id"):
        require_patient(ctx, n["patient_id"])
    if not shown_note(ctx, n)["can_reply"]:
        raise no_access("monitoring.review")
    return n


@router.post("/notes/{note_id}/replies", status_code=status.HTTP_201_CREATED)
def reply(note_id: str, body: ReplyIn, ctx: Context = Depends(reader)) -> dict:
    n = _note(ctx, note_id)
    if len(n.get("replies") or []) >= 100:
        raise _error(422, "too_long", "This conversation is very long. Please start a new one.")
    who, text = _who(ctx), body.text.strip()
    answer = {**who, "at": repository.now_iso(), "text": text}
    saved = recovery.notes(ctx.repo).edit(note_id, lambda r: {**r, "replies": [*(r.get("replies") or []), answer]})
    others = {n["by_id"], n.get("to_id"), *(r["by_id"] for r in n.get("replies") or [])}
    notices.send(ctx, others, "reply", f"{who['by_name']} replied", text, n.get("patient_id", ""), note_id)
    ctx.audit("note.reply", "patient" if n.get("patient_id") else "note", n.get("patient_id") or note_id, note_id=note_id)
    return shown_note(ctx, saved)


@router.post("/notes/{note_id}/done")
def finish(note_id: str, ctx: Context = Depends(reader)) -> dict:
    n = _note(ctx, note_id)
    if n["kind"] not in ("instruction", "reassessment"):
        raise _error(422, "not_a_task", "Only an instruction or a request can be marked as done.")
    who = _who(ctx)
    saved = recovery.notes(ctx.repo).edit(note_id, lambda r: None if r.get("done") else {**r, "done": {**who, "at": repository.now_iso()}})
    if not n.get("done"):
        title = f"{who['by_name']} marked as done: {recovery.NOTES[n['kind']]}"
        notices.send(ctx, [n["by_id"]], "done", title, n["text"], n["patient_id"], note_id)
        ctx.audit("note.done", "patient", n["patient_id"], note_id=note_id)
    return shown_note(ctx, saved)


@router.get("/colleagues")
def colleagues(patient_id: str = "", ctx: Context = Depends(reader)) -> List[dict]:
    """Who can get a question: those with an account, and with a patient chosen only those who may see this patient's recovery."""
    patient = require_patient(ctx, patient_id) if patient_id else None
    reviewer = ctx.can("monitoring.review")
    title = {m["user_id"]: m["designation"] for m in scheduling.members(ctx.repo) if m["user_id"]}
    return [
        {"user_id": c.user_id, "name": c.member.get("full_name") or c.email, "designation": title.get(c.user_id, "")}
        for c in people.active(ctx)
        if c.user_id != ctx.user_id
        and c.can("recovery.view")
        and (reviewer or c.can("monitoring.review"))
        and (patient is None or c.sees(patient))
    ]
