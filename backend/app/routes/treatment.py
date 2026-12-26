"""The Treatment Plan page: instructions, Treatment Assistant, plan with its history, approval with the fee, staff member,
booking of all sessions, and the PDFs.

Every route: its own permission (app/permissions.py), patient looked up through the clinic's repository (another clinic's
patient, or one who is not assigned to the caller, is simply "not found"), and an audit entry for each change.
"""

import hashlib
import json
from typing import Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response

from .. import letterhead, notices, people, repository, scheduling
from ..billing.calc import today_ist
from ..repository import Conflict, SlotTaken, StaleVersion
from ..security import Context, require
from ..treatment import context as cx
from ..treatment import llm, service
from ..treatment.models import (
    ApproveIn,
    BookAllIn,
    ChatIn,
    CreatePlanIn,
    DocumentIn,
    GenerateIn,
    InstructionsIn,
    PlanContent,
    ProposalDecisionIn,
    RestoreIn,
    SavePlanIn,
    StaffIn,
)
from ..treatment.pdf import appointment_plan_pdf, build_pdf, exercise_names
from ..treatment.store import TreatmentStore, plan_id_for
from .appointments import staff_fields
from .patients import require_patient, shown, stale

router = APIRouter()


def _err(code: int, message: str, **extra) -> HTTPException:
    return HTTPException(code, {"code": extra.pop("err_code", "treatment_error"), "message": message, **extra})


def _ai_err(e: llm.AIError) -> HTTPException:
    return HTTPException(e.status, {"code": e.code, "message": e.message})


def _store(ctx: Context) -> TreatmentStore:
    return TreatmentStore(ctx.repo)


def _plan(ctx: Context, patient_id: str, plan_id: str) -> dict:
    require_patient(ctx, patient_id)
    plan = _store(ctx).get_plan(patient_id, plan_id)
    if plan is None:
        raise _err(404, "Treatment plan not found", err_code="plan_not_found")
    return plan


def _clinical(ctx: Context, patient_id: str, assessment_session: Optional[int]):
    pctx = cx.patient_context(ctx.repo, patient_id, assessment_session)
    res = cx.clinic_resources(ctx.repo)
    return pctx, res, cx.flags(pctx, res)


def _appointments(ctx: Context, plan: dict) -> list:
    """The plan's appointments in the order of the sessions, with the cancelled ones that are still in the trash."""
    mine = [a for a in ctx.repo.list_patient_appointments(plan["patient_id"], include_cancelled=True)
            if a.get("plan_id") == plan["id"]]
    rank = {"Cancelled": 2, "Missed": 1}        # of a session that was booked again, the new appointment comes first
    return sorted(mine, key=lambda a: (a["session_number"], rank.get(a["status"], 0), a["date"], a["time"]))


def _save(ctx: Context, plan: dict, version: int) -> dict:
    try:
        return _store(ctx).save_plan(plan, version, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None


def _loaded(ctx: Context, patient_id: str, plan_id: str, version: int) -> dict:
    """The plan, if nobody saved it since the app loaded `version`."""
    plan = _plan(ctx, patient_id, plan_id)
    if plan["version"] != version:
        raise stale(StaleVersion(plan))
    return plan


def _approved(ctx: Context, patient_id: str, plan_id: str) -> dict:
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("care"):
        raise _err(422, "Approve the treatment plan first.", err_code="plan_not_approved")
    return plan


EARLIER_PLAN = "Brought back an earlier plan"


def _save_version(ctx: Context, plan: dict, version: int, content: dict, source: str, note: str, usage: Optional[dict] = None,
                  state: str = "draft", **changes) -> dict:
    """Saves new plan content together with its entry in the plan history: both, or none if someone saved in between.
    Content that takes the place of the doctor's own changes (a new plan, or one from the history) keeps those too."""
    st, ops = _store(ctx), []
    if source == "ai" or note == EARLIER_PLAN:
        last = st.get_plan_version(plan["patient_id"], plan["id"], plan["current_version_no"]) if plan["current_version_no"] else None
        if last and last["content"] != plan["content"]:
            kept, item = st.plan_version(plan, plan["content"], "doctor", "draft", ctx.user_id, "Your changes")
            ops.append(ctx.repo._put_op(item, "attribute_not_exists(PK)"))
            plan = {**plan, "current_version_no": kept["no"]}
    ver, item = st.plan_version(plan, content, source, state, ctx.user_id, note, usage)
    plan = {**plan, "content": content, "content_source": source, "current_version_no": ver["no"], "status": state, **changes}
    if state == "approved":
        plan.update({"approved_version_no": ver["no"], "approved_by": ctx.user_id, "approved_at": ver["created_at"]})
    plan, plan_ops = st.next_plan(plan, version, ctx.user_id)
    try:
        ctx.repo.save_together([*plan_ops, *ops, ctx.repo._put_op(item, "attribute_not_exists(PK)")])
    except StaleVersion as exc:
        raise stale(exc) from None
    return plan


# ============================================================================ overview and context

@router.get("/overview")
def overview(ctx: Context = Depends(require("plans.view"))):
    """Every patient for the search field, those with a plan first (two queries for the whole clinic)."""
    plans = {}
    for p in _store(ctx).list_clinic_plans():     # newest first
        plans.setdefault(p["patient_id"], p)
    out = []
    for pt in ctx.repo.list_patients():
        if not ctx.sees(pt):
            continue
        p = plans.get(pt["id"]) or {}
        out.append({"patient_id": pt["id"], "full_name": pt["full_name"], "phone": shown(ctx, pt).get("phone", ""),
                    "age": cx.patient_age(pt), "gender": pt.get("gender", ""),
                    "status": "approved" if p.get("status") == "approved" else "draft" if p.get("content") else "",
                    "updated_at": p.get("updated_at", "")})
    out.sort(key=lambda r: r["full_name"].lower())
    out.sort(key=lambda r: r["updated_at"], reverse=True)
    return {"patients": out, "ai_enabled": llm.enabled()}


@router.get("/patients/{patient_id}/context")
def patient_context(patient_id: str, assessment_session: Optional[int] = Query(None, ge=1, le=999),
                    ctx: Context = Depends(require("plans.view"))):
    require_patient(ctx, patient_id)
    pctx, res, fl = _clinical(ctx, patient_id, assessment_session)
    plans = sorted(_store(ctx).list_patient_plans(patient_id), key=lambda p: p["created_at"], reverse=True)
    ctx.audit("treatment.context.view", "patient", patient_id)
    return {"context": pctx, "clinic": res, "flags": fl,
            "plans": [{"id": p["id"], "assessment_session": p["assessment_session"], "status": p["status"],
                       "created_at": p["created_at"], "approved_at": p.get("approved_at") or ""} for p in plans]}


@router.get("/usage")
def usage(ctx: Context = Depends(require("plans.view"))):
    return llm.usage_summary(ctx.clinic_id)


# ============================================================================ plans

@router.post("/patients/{patient_id}/plans", status_code=status.HTTP_201_CREATED)
def open_plan(patient_id: str, body: CreatePlanIn, ctx: Context = Depends(require("plans.view"))):
    """Open (or create) the plan for one assessment. Calling it twice returns the same plan. `another` starts a new one
    once the last one is approved; the old plan and its appointments stay."""
    require_patient(ctx, patient_id)
    a = ctx.repo.get_clinical("assessment", patient_id, body.assessment_session)
    if a is None:
        raise _err(404, f"No assessment for session {body.assessment_session}", err_code="assessment_not_found")
    st = _store(ctx)
    number, existing = 1, st.get_plan(patient_id, plan_id_for(body.assessment_session))
    while existing:
        later = st.get_plan(patient_id, plan_id_for(body.assessment_session, number + 1))
        if later is None and not (body.another and existing.get("care")):
            return existing
        number, existing = number + 1, later
    ctx.need("plans.generate")
    plan = st.create_plan(patient_id, body.assessment_session, ctx.user_id, number)
    ctx.audit("treatment.plan.create", "patient", patient_id, plan_id=plan["id"])
    return plan


@router.get("/patients/{patient_id}/plans/{plan_id}")
def get_plan(patient_id: str, plan_id: str, ctx: Context = Depends(require("plans.view"))):
    plan = _plan(ctx, patient_id, plan_id)
    ctx.audit("treatment.plan.view", "patient", patient_id, plan_id=plan_id)
    chat_ = _store(ctx).list_chat(patient_id, plan_id) if ctx.can("assistant.chat") else []
    return {"plan": plan, "chat": chat_, "appointments": _appointments(ctx, plan)}


READY = "We can start making the treatment plan."
STARTING = "Starting the treatment plan now."
TICK_FLAGS = "Please tick that you have reviewed the red flags, then tap Proceed."
MAKE_AGAIN = "OK, I will make the plan again with the new details. Please proceed."
PLAN_READY = "The treatment plan is ready below. Let me know if you have any question about it."
CONFIRM = "Shall we proceed, or do you want to change it?"


def _flags_ok(plan: dict, fl: dict) -> bool:
    """The doctor has confirmed these red flags for this plan before."""
    return set(fl["red_flags"]) <= set((plan.get("last_generation") or {}).get("red_flags_ok") or [])


@router.put("/patients/{patient_id}/plans/{plan_id}/instructions")
def save_instructions(patient_id: str, plan_id: str, body: InstructionsIn, ctx: Context = Depends(require("plans.generate"))):
    """Saves the doctor's instructions. The Treatment Assistant then says what is missing, or that the plan can be made."""
    st = _store(ctx)
    text = body.instructions.strip()
    for _ in range(3):      # an autosave of the plan can come in between; these are not the same fields
        plan = _plan(ctx, patient_id, plan_id)
        try:
            plan = st.save_plan({**plan, "doctor_instructions": text}, plan["version"], ctx.user_id)
            break
        except StaleVersion:
            continue
    else:
        raise stale(StaleVersion(plan))
    ctx.audit("treatment.instructions", "patient", patient_id, plan_id=plan_id)
    if not body.ask:
        return {"plan": plan, "messages": []}
    if plan.get("content"):
        kind, reply, usage = "ready", MAKE_AGAIN, None
    else:
        pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
        try:
            ans, usage = service.chat(ctx.clinic_id, pctx, res, fl, text, None, False, st.list_chat(patient_id, plan_id), "")
            kind, reply = "ready" if ans.ready else "question", ans.reply
        except llm.AIError:
            reply, usage = service.first_message(fl), None
            kind = "question" if reply else "ready"
        if kind == "ready":
            reply = f"{reply}\n{READY}".strip()
    msg = st.add_chat(patient_id, plan_id, {"role": "assistant", "kind": kind, "text": reply, "proposal_status": "none", "usage": usage})
    return {"plan": plan, "messages": [msg]}


@router.post("/patients/{patient_id}/plans/{plan_id}/generate")
def generate(patient_id: str, plan_id: str, body: GenerateIn, ctx: Context = Depends(require("plans.generate"))):
    """Makes the plan. A first plan is `proposed`: the chat shows its weeks and sessions, and the plan itself is shown once the
    doctor says yes (`show`). A plan that is made again after that is shown at once."""
    plan = _plan(ctx, patient_id, plan_id)
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    a = pctx["assessment"]
    if not a or (a.get("status") or "completed") != "completed":
        raise _err(422, "Complete the assessment before generating a treatment plan.", err_code="assessment_incomplete")
    if not body.acknowledge_flags and not _flags_ok(plan, fl):
        raise _err(422, "Red flags need your review before a plan is generated.", err_code="red_flags",
                   red_flags=fl["red_flags"])
    st = _store(ctx)
    instructions, history = plan.get("doctor_instructions") or "", st.list_chat(patient_id, plan_id)
    said = [m["text"] for m in history if m["role"] == "user"]
    key = hashlib.sha256(json.dumps([cx.for_ai(pctx, res, fl), instructions, said],
                                    sort_keys=True, default=str).encode()).hexdigest()[:20]
    last = plan.get("last_generation") or {}
    if not body.force and last.get("hash") == key and plan.get("content_source") == "ai":
        return {"plan": plan, "issues": last.get("issues", []), "reused": True, "messages": []}
    try:
        content, issues, usage = service.generate_plan(ctx.clinic_id, pctx, res, fl, instructions, bool(fl["red_flags"]), history)
    except llm.AIError as e:
        ctx.audit("treatment.plan.generate_failed", "patient", patient_id, plan_id=plan_id, code=e.code)
        raise _ai_err(e) from None
    fresh = _plan(ctx, patient_id, plan_id)      # making it takes a while: something else may have been saved meanwhile
    proposed = not fresh.get("content") or bool(fresh.get("proposed"))
    plan = _save_version(ctx, fresh, fresh["version"], content, "ai", "New plan", usage, proposed=proposed, last_generation={
        "hash": key, "at": repository.now_iso(), "issues": issues, "usage": usage,
        "red_flags_ok": fl["red_flags"]})
    line = f"Treatment plan strategy: {service.strategy_line(content)}."
    msg = st.add_chat(patient_id, plan_id, {"role": "assistant", "kind": "confirm" if proposed else "plan_ready",
                                            "text": f"{line}\n{CONFIRM if proposed else PLAN_READY}", "proposal_status": "none"})
    ctx.audit("treatment.plan.generate", "patient", patient_id, plan_id=plan_id, version=plan["current_version_no"],
              model=usage.get("model"), usd=str(usage.get("usd")), red_flags=",".join(fl["red_flags"]))
    return {"plan": plan, "issues": issues, "reused": False, "messages": [msg]}


def _show(ctx: Context, plan: dict) -> Tuple[dict, list]:
    """The doctor said yes to the strategy: the plan is on the page from now on."""
    if not plan.get("proposed"):
        return plan, []
    st = _store(ctx)
    try:
        plan = st.save_plan({**plan, "proposed": False}, plan["version"], ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    return plan, [st.add_chat(plan["patient_id"], plan["id"], {"role": "assistant", "kind": "plan_ready", "text": PLAN_READY,
                                                              "proposal_status": "none"})]


@router.post("/patients/{patient_id}/plans/{plan_id}/show")
def show_plan(patient_id: str, plan_id: str, ctx: Context = Depends(require("plans.generate"))):
    plan, messages = _show(ctx, _plan(ctx, patient_id, plan_id))
    return {"plan": plan, "messages": messages}


@router.put("/patients/{patient_id}/plans/{plan_id}")
def save_plan(patient_id: str, plan_id: str, body: SavePlanIn, ctx: Context = Depends(require("plans.edit"))):
    """Doctor edits. Autosave sends snapshot=false; "Save to history" sends snapshot=true."""
    plan = _loaded(ctx, patient_id, plan_id, body.version)
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content, issues = service.check_plan(body.content.model_dump(), res, fl)
    for e in content["exercises"]:
        if e.get("source") == "ai" and plan.get("content"):
            old = {x["id"]: x for x in plan["content"].get("exercises", [])}.get(e["id"])
            if old and {k: old.get(k) for k in ("sets", "reps", "steps", "intensity", "hold_or_duration")} != \
                    {k: e.get(k) for k in ("sets", "reps", "steps", "intensity", "hold_or_duration")}:
                e["source"] = "doctor"
    if not body.snapshot:
        plan = _save(ctx, {**plan, "content": content, "content_source": "doctor", "status": "draft"}, body.version)
    else:
        plan = _save_version(ctx, plan, body.version, content, "doctor", body.note or "Your changes")
        ctx.audit("treatment.plan.edit", "patient", patient_id, plan_id=plan_id, version=plan["current_version_no"])
    return {"plan": plan, "issues": issues}


@router.post("/patients/{patient_id}/plans/{plan_id}/approve")
def approve_plan(patient_id: str, plan_id: str, body: ApproveIn, ctx: Context = Depends(require("plans.approve"))):
    """The doctor's approval: locks this version of the plan and keeps its duration, sessions, fee and doctor in `care`,
    which the appointments, the dashboard and the PDF use. A staff member chosen earlier stays. Notes on the exercises are
    advice: they are shown once, and the doctor decides (`notes_seen`)."""
    plan = _loaded(ctx, patient_id, plan_id, body.version)
    if not plan.get("content"):
        raise _err(422, "There is no plan to approve yet.", err_code="nothing_to_approve")
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content, issues = service.check_plan(PlanContent.model_validate(plan["content"]).model_dump(), res, fl)
    if issues and not body.notes_seen:
        raise _err(422, "Please check these exercises. You can change them, or approve the plan as it is.",
                   err_code="plan_has_notes", issues=issues)
    kept = [e for e in content["exercises"] if e.get("review") != "rejected"]
    if not kept:
        raise _err(422, "Keep at least one exercise in the plan.", err_code="plan_has_issues", issues=[])
    strategy = content["strategy"]
    if not (strategy["duration_weeks"] > 0 and strategy["sessions_per_week"] > 0 and 0 < strategy["estimated_sessions"] <= 300):
        raise _err(422, "Fill the weeks and the sessions under Strategy.", err_code="plan_has_issues", issues=[])
    team = scheduling.members(ctx.repo)
    doctor = next((m for m in team if (m["id"] == body.doctor_id if body.doctor_id else m["user_id"] == ctx.user_id)), None)
    if doctor is None:
        raise _err(422, "This doctor is not active in your clinic. Choose someone else.", err_code="staff_not_active")
    for e in kept:
        e["review"] = "approved"
    replaced = plan.get("approved_version_no")
    care = {"staff_id": "", "staff_name": "", "staff_designation": "", **(plan.get("care") or {}),
            "doctor_id": doctor["id"], "doctor_name": doctor["name"],
            "doctor_designation": doctor["qualification"] or doctor["designation"], "fee_paise": body.fee_paise,
            "duration_weeks": strategy["duration_weeks"], "sessions_per_week": strategy["sessions_per_week"],
            "total_sessions": strategy["estimated_sessions"], "approved_at": repository.now_iso()}
    plan = _save_version(ctx, plan, body.version, content, plan.get("content_source") or "doctor",
                         body.note or ("Approved after reading the notes" if issues else "Approved"),
                         state="approved", care=care, proposed=False)
    if replaced:
        _store(ctx).mark_version(patient_id, plan_id, replaced, "superseded")
    ctx.audit("treatment.plan.approve", "patient", patient_id, plan_id=plan_id, version=plan["approved_version_no"],
              fee_paise=body.fee_paise, notes_accepted=len(issues))
    return {"plan": plan}


# ============================================================================ staff member and appointments

def _conflict(problems: list, message: str) -> HTTPException:
    return _err(409, message, err_code="booking_conflicts", conflicts=problems)


def _why_not(repo, wanted: list, exclude_ids=frozenset()) -> list:
    """What is wrong with each wanted appointment: the clinic is closed, or someone is booked. Checked before anything is
    saved, so the doctor sees all of it at once. The save itself checks the times again."""
    hours = scheduling.hours(repo)
    days = sorted(w["date"] for w in wanted)
    booked = repo.list_appointments(date_from=days[0], date_to=days[-1])
    problems, taken = [], []
    for w in wanted:
        reason = scheduling.closed_reason(hours, w["date"], w["time"], repository.appointment_minutes(w))
        clash = None if reason else repository.clash_in(booked, w, exclude_ids) or repository.clash_in(taken, w)
        if clash:
            who = w["staff_name"] if clash.get("staff_id") == w["staff_id"] else "This time"
            reason = f"{who} is already booked at {scheduling.clock(clash['time'])} for {clash['patient_name']}."
        if reason:
            problems.append({"session_number": w["session_number"], "date": w["date"], "time": w["time"], "message": reason})
        taken.append(w)
    return problems


@router.put("/patients/{patient_id}/plans/{plan_id}/staff")
def assign_staff(patient_id: str, plan_id: str, body: StaffIn, ctx: Context = Depends(require("plans.schedule"))):
    """Who treats the patient. Coming appointments go to the new person too, all or none."""
    plan = _approved(ctx, patient_id, plan_id)
    who = staff_fields(ctx, body.staff_id)
    designation = scheduling.member(ctx.repo, body.staff_id)["designation"]
    before = plan["care"].get("staff_id")
    today = today_ist().isoformat()
    coming = [a for a in _appointments(ctx, plan) if a["status"] in ("Pending", "Confirmed") and a["date"] >= today
              and a.get("staff_id") != body.staff_id] if body.move_appointments and before else []
    changes = {"staff_id": who["staff_id"], "staff_name": who["staff_name"]}
    moved = [(a, ctx.repo.changed_appointment(a, changes)) for a in coming]
    if moved:
        problems = _why_not(ctx.repo, [new for _, new in moved], {a["id"] for a in coming})
        if problems:
            raise _conflict(problems, f"{who['staff_name']} is not free for {len(problems)} of the {len(moved)} coming appointments.")
    plan["care"].update({**changes, "staff_designation": designation})
    plan, ops = _store(ctx).next_plan(plan, plan["version"], ctx.user_id)
    _save_booking(ctx, moved, ops)
    ctx.audit("treatment.staff", "patient", patient_id, plan_id=plan_id, staff=who["staff_name"], staff_id=who["staff_id"],
              moved=len(moved))
    if before != who["staff_id"]:
        to = people.user_of(ctx, who["staff_id"])
        notices.send(ctx, [to], "assigned", f"New patient for you: {require_patient(ctx, patient_id)['full_name']}",
                     f"{plan['care'].get('total_sessions') or 0} sessions. Plan by {plan['care'].get('doctor_name')}", patient_id)
    return {"plan": plan, "appointments": _appointments(ctx, plan)}


def _save_booking(ctx: Context, pairs: list, ops: list) -> None:
    try:
        if pairs:
            ctx.repo.save_appointments(pairs, ops)
        else:
            ctx.repo.save_together(ops)
    except SlotTaken as exc:
        a = exc.appt or {}
        problem = {"session_number": a.get("session_number"), "date": a.get("date"), "time": a.get("time"),
                   "message": "This time was just booked by someone else."}
        raise _conflict([problem], "A time was just booked by someone else. Nothing was saved.") from None
    except StaleVersion as exc:
        raise stale(exc) from None


@router.post("/patients/{patient_id}/plans/{plan_id}/appointments", status_code=status.HTTP_201_CREATED)
def book_all(patient_id: str, plan_id: str, body: BookAllIn, ctx: Context = Depends(require("plans.schedule"))):
    """Books the sessions of an approved plan in one step: every one of them, or none."""
    plan = _approved(ctx, patient_id, plan_id)
    if not plan["care"].get("staff_id"):
        raise _err(422, "Choose the staff member first.", err_code="staff_missing")
    patient = require_patient(ctx, patient_id)
    # A missed session can be booked again; the missed one stays in the history
    has = {a["session_number"] for a in _appointments(ctx, plan) if a["status"] not in ("Cancelled", "Missed")}
    numbers = [i.session_number for i in body.items]
    again = sorted(has & set(numbers))
    if again or len(set(numbers)) < len(numbers):
        raise _err(409, f"Session {again[0]} already has an appointment. Reload the page." if again
                   else "Two appointments have the same session number.", err_code="session_booked")
    staff = {i: staff_fields(ctx, i) for i in {x.staff_id or plan["care"]["staff_id"] for x in body.items}}
    wanted = [{"patient_id": patient_id, "patient_name": patient["full_name"], "plan_id": plan_id, "date": x.date.isoformat(),
               "time": x.time, "status": x.status, "session_type": f"Session {x.session_number}",
               "session_number": x.session_number, "notes": "", "extra": None, **staff[x.staff_id or plan["care"]["staff_id"]]}
              for x in body.items]
    problems = _why_not(ctx.repo, wanted)
    if problems:
        raise _conflict(problems, "Some times can't be booked. Nothing was saved.")
    new = [ctx.repo.new_appointment(w, patient["full_name"]) for w in wanted]
    _save_booking(ctx, [(None, a) for a in new], [])
    ctx.repo.keep_patient(patient_id)
    ctx.audit("treatment.appointments", "patient", patient_id, plan_id=plan_id, booked=len(new))
    return {"appointments": _appointments(ctx, plan)}


# ============================================================================ plan history

@router.get("/patients/{patient_id}/plans/{plan_id}/versions")
def plan_versions(patient_id: str, plan_id: str, ctx: Context = Depends(require("plans.history"))):
    _plan(ctx, patient_id, plan_id)
    return [{k: v for k, v in x.items() if k not in ("content", "usage")} for x in _store(ctx).list_plan_versions(patient_id, plan_id)]


@router.get("/patients/{patient_id}/plans/{plan_id}/versions/{no}")
def plan_version(patient_id: str, plan_id: str, no: int, ctx: Context = Depends(require("plans.history"))):
    _plan(ctx, patient_id, plan_id)
    v = _store(ctx).get_plan_version(patient_id, plan_id, no)
    if not v:
        raise _err(404, "Version not found", err_code="version_not_found")
    return v


@router.post("/patients/{patient_id}/plans/{plan_id}/versions/{no}/restore")
def restore_version(patient_id: str, plan_id: str, no: int, body: RestoreIn,
                    ctx: Context = Depends(require("plans.history", "plans.edit"))):
    """Bring an earlier version back as the editable draft (a new version; nothing is overwritten)."""
    plan = _loaded(ctx, patient_id, plan_id, body.version)
    st = _store(ctx)
    v = st.get_plan_version(patient_id, plan_id, no)
    if not v:
        raise _err(404, "Version not found", err_code="version_not_found")
    plan = _save_version(ctx, plan, body.version, v["content"], "doctor", EARLIER_PLAN)
    ctx.audit("treatment.plan.restore", "patient", patient_id, plan_id=plan_id, from_version=no, version=plan["current_version_no"])
    return {"plan": plan}


# ============================================================================ Treatment Assistant

@router.post("/patients/{patient_id}/plans/{plan_id}/chat")
def chat(patient_id: str, plan_id: str, body: ChatIn, ctx: Context = Depends(require("assistant.chat"))):
    plan = _plan(ctx, patient_id, plan_id)
    st = _store(ctx)
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content, history = plan.get("content"), st.list_chat(patient_id, plan_id)
    last = history[-1].get("kind", "") if history else ""
    # What a "go ahead" would do now: make the plan (again), show the plan that was just made, or nothing
    todo = "make" if last == "ready" or history and not content else "show" if plan.get("proposed") else ""

    def answer(kind: str, text: str, **more) -> list:
        said = {"role": "user", "text": body.message, "by": ctx.user_id, **({"wanted": more.pop("wanted")} if more.get("wanted") else {})}
        return [st.add_chat(patient_id, plan_id, said),
                st.add_chat(patient_id, plan_id, {"role": "assistant", "kind": kind, "text": text, "proposal_status": "none", **more})]

    def go(what: str, **more) -> dict:
        if what == "show":
            said = st.add_chat(patient_id, plan_id, {"role": "user", "text": body.message, "by": ctx.user_id})
            shown, messages = _show(ctx, plan)
            return {"messages": [said, *messages], "start": False, "plan": shown}
        ok = _flags_ok(plan, fl)
        return {"messages": answer("ready", STARTING if ok else TICK_FLAGS, **more), "start": ok, "plan": plan}

    if todo and service.wants_start(body.message, "question" if last == "question" else "ready"):
        return go("make" if service.AGAIN.search(body.message) else todo)
    try:
        ans, usage = service.chat(ctx.clinic_id, pctx, res, fl, plan.get("doctor_instructions") or "", content,
                                  plan["status"] == "approved", history, body.message)
    except llm.AIError as e:
        reply = "" if content or history else service.first_message(fl)       # the gaps the record itself shows
        if reply:
            return {"messages": answer("question", reply), "start": False, "plan": plan}
        # No usable answer to what the doctor told: it is kept, and the plan can be made with it
        told = not content and e.code in ("ai_invalid", "ai_incomplete") and "?" not in body.message
        if (content or history) and not told and not (service.AGAIN if content else service.GO_ON).search(body.message):
            raise _ai_err(e) from None
        return {"messages": answer("ready", MAKE_AGAIN if content else READY), "start": False, "plan": plan}
    ctx.audit("treatment.chat", "patient", patient_id, plan_id=plan_id, usd=str(usage.get("usd")),
              proposal=str(bool(content and ans.proposal_summary)))
    numbers = {k: getattr(ans, k) for k in ("duration_weeks", "sessions_per_week") if getattr(ans, k)}
    more = {"usage": usage, **({"wanted": numbers} if numbers else {})}
    if ans.ready and plan.get("proposed"):
        return go("make", **more)           # they were asked "or do you want to change it?", and did
    if ans.start and todo and not ans.changes:
        return go("make" if numbers else todo, **more)
    if ans.ready:
        reply = MAKE_AGAIN if content else f"{ans.reply}\n{READY}".strip()
        return {"messages": answer("ready", reply, **more), "start": False, "plan": plan}
    if content and ans.proposal_summary:
        more.update(proposal_summary=ans.proposal_summary, changes=[c.model_dump() for c in ans.changes])
        more["proposal_status"] = "pending" if more["changes"] else "none"
    return {"messages": answer("answer" if content else "question", ans.reply, **more), "start": False, "plan": plan}


@router.post("/patients/{patient_id}/plans/{plan_id}/chat/{message_id}/decision")
def chat_decision(patient_id: str, plan_id: str, message_id: str, body: ProposalDecisionIn,
                  ctx: Context = Depends(require("assistant.chat"))):
    """The doctor approves or rejects a change the assistant suggested. An approved change goes into the draft; an approved
    plan stays as it is in the history until the doctor approves the plan again."""
    plan = _plan(ctx, patient_id, plan_id)
    st = _store(ctx)
    msg = next((m for m in st.list_chat(patient_id, plan_id) if m["id"] == message_id), None)
    if not msg or msg.get("proposal_status") != "pending" or not plan.get("content"):
        raise _err(404, "This suggestion was already answered.", err_code="proposal_not_found")
    accepted = body.decision == "approve"
    if accepted:
        ctx.need("assistant.apply")
    try:
        st.update_chat(patient_id, plan_id, msg, {"proposal_status": "approved" if accepted else "rejected", "decided_by": ctx.user_id})
    except Conflict:
        raise _err(409, "This suggestion was already answered.", err_code="proposal_decided") from None
    applied, issues = [], []
    if accepted:
        pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
        content, applied, issues = service.apply_changes(plan["content"], msg.get("changes", []), res, fl)
        try:
            plan = _save_version(ctx, plan, plan["version"], content, "chat", msg.get("proposal_summary", ""))
        except HTTPException:
            st.update_chat(patient_id, plan_id, msg, {"proposal_status": "pending"}, "approved")    # it can be tapped again
            raise
    ctx.audit(f"treatment.chat.{body.decision}", "patient", patient_id, plan_id=plan_id)
    return {"plan": plan, "applied": applied, "issues": issues}


# ============================================================================ document and PDF

def _fresh_document(ctx: Context, plan: dict) -> dict:
    approved = _store(ctx).get_plan_version(plan["patient_id"], plan["id"], plan["approved_version_no"])
    patient = require_patient(ctx, plan["patient_id"])
    a = ctx.repo.get_clinical("assessment", plan["patient_id"], plan["assessment_session"])
    return service.build_document(patient, cx.clinic_resources(ctx.repo), approved, a, _doctor(ctx, plan))


def _doctor(ctx: Context, plan: dict) -> dict:
    """The doctor who is responsible for the plan. The council number in the clinic profile is the owner's."""
    care = plan.get("care") or {}
    who = scheduling.member(ctx.repo, care["doctor_id"]) if care else next(
        (m for m in scheduling.members(ctx.repo) if m["user_id"] == plan.get("approved_by")), None)
    credentials = (ctx.repo.get_clinic_profile() or {}).get("credentials") or {}
    return {"full_name": care.get("doctor_name") or (who or {}).get("name", ""),
            "credentials": care.get("doctor_designation") or (who or {}).get("qualification", ""),
            "registration": credentials.get("council_registration", "") if (who or {}).get("role") == "owner" else ""}


def _saved_document(saved: Optional[dict], plan: dict) -> Optional[dict]:
    """The document as the doctor edited it, if it is still about the approved plan."""
    if not saved or saved.get("based_on_version") != plan["approved_version_no"]:
        return None
    return {**{k: v for k, v in saved["document"].items() if k != "sessions"}, "footer": service.FOOTER}


@router.get("/patients/{patient_id}/plans/{plan_id}/document")
def get_document(patient_id: str, plan_id: str, ctx: Context = Depends(require("documents.plans"))):
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the treatment plan before preparing the PDF.", err_code="plan_not_approved")
    saved = _store(ctx).get_document(patient_id, plan_id)
    if document := _saved_document(saved, plan):
        return {"document": document, "version": saved["version"], "saved": True, "outdated_draft": False}
    return {"document": _fresh_document(ctx, plan), "version": (saved or {}).get("version") or 0, "saved": False,
            "outdated_draft": bool(saved)}


@router.put("/patients/{patient_id}/plans/{plan_id}/document")
def save_document(patient_id: str, plan_id: str, body: DocumentIn, ctx: Context = Depends(require("documents.plans", "plans.edit"))):
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the treatment plan first.", err_code="plan_not_approved")
    if body.document.get("based_on_version") != plan["approved_version_no"]:
        raise _err(409, "The plan was approved again since this document was made. Reload the document.",
                   err_code="document_outdated")
    if len(json.dumps(body.document)) > 300_000:
        raise _err(413, "The document is too large.", err_code="document_too_large")
    try:
        rec = _store(ctx).save_document(patient_id, plan_id, {"document": body.document,
                                                              "based_on_version": plan["approved_version_no"]},
                                        body.version or None, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    ctx.audit("treatment.document.save", "patient", patient_id, plan_id=plan_id)
    return {"version": rec["version"], "saved": True}


@router.post("/patients/{patient_id}/plans/{plan_id}/pdf")
def make_pdf(patient_id: str, plan_id: str, ctx: Context = Depends(require("documents.plans"))):
    """The final PDF, always from the latest approved plan (and the doctor's saved edits to that version)."""
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the treatment plan first.", err_code="plan_not_approved")
    st = _store(ctx)
    saved = st.get_document(patient_id, plan_id)
    doc = _saved_document(saved, plan) or _fresh_document(ctx, plan)
    care = plan.get("care") or {}
    printed = {**doc, "staff": {"name": care.get("staff_name") or "", "designation": care.get("staff_designation") or ""},
               "appointments": [a for a in _appointments(ctx, plan) if a["status"] != "Cancelled"] if care else []}
    pad = letterhead.pad(ctx.repo, "treatment", plan.get("approved_by") or "", exercise_names(doc))
    pdf = build_pdf(printed, (plan.get("approved_at") or "")[:10], pad)
    digest = hashlib.sha256(pdf).hexdigest()
    st.add_pdf_record(patient_id, plan_id, {"based_on_version": plan["approved_version_no"], "sha256": digest,
                                            "bytes": len(pdf), "by": ctx.user_id,
                                            "document_version": (saved or {}).get("version")})
    ctx.audit("treatment.pdf.generate", "patient", patient_id, plan_id=plan_id, version=plan["approved_version_no"])
    return _pdf(pdf, "Treatment plan", (doc.get("patient") or {}).get("name", ""))


def _pdf(data: bytes, title: str, name: str) -> Response:
    name = "".join(ch for ch in name if ch.isascii() and (ch.isalnum() or ch in " -"))[:40].strip()
    return Response(data, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{" - ".join(x for x in (title, name) if x)}.pdf"', "Cache-Control": "no-store"})


@router.post("/patients/{patient_id}/plans/{plan_id}/appointments/pdf")
def make_appointment_pdf(patient_id: str, plan_id: str, ctx: Context = Depends(require("documents.plans"))):
    """All dates and times of the plan as they are saved now, for the patient or the staff member."""
    plan = _approved(ctx, patient_id, plan_id)
    appointments = [a for a in _appointments(ctx, plan) if a["status"] != "Cancelled"]
    if not appointments:
        raise _err(422, "Schedule the appointments first.", err_code="no_appointments")
    patient = require_patient(ctx, patient_id)
    content = _store(ctx).get_plan_version(patient_id, plan_id, plan["approved_version_no"])["content"]
    pdf = appointment_plan_pdf({
        "patient": {"name": patient["full_name"], "age": cx.patient_age(patient), "gender": patient.get("gender"),
                    "phone": patient.get("phone")},
        "care": plan["care"], "goal": ", ".join(content["strategy"].get("primary_goals") or []), "appointments": appointments,
        "minutes": scheduling.hours(ctx.repo)["session_minutes"],
        "instructions": ["Please come 10 minutes before your time and wear comfortable clothes.",
                         *(content["safety"].get("precautions") or [])[:4]]}, letterhead.pad(ctx.repo, "appointment"))
    ctx.audit("treatment.appointment_pdf", "patient", patient_id, plan_id=plan_id, appointments=len(appointments))
    return _pdf(pdf, "Appointment plan", patient["full_name"])
