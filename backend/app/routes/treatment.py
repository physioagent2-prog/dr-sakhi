"""AI treatment planning: plans per assessment, numbered sessions, session chat, versions and the PDF.

Every route: signed-in clinician of the caller's own clinic (owner, admin, doctor), patient looked up through
the clinic's repository (another clinic's patient is simply "not found"), and an audit entry for each change.
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response

from .. import repository
from ..repository import CLINICAL_ROLES, Conflict, StaleVersion
from ..security import Context, require_roles
from ..treatment import context as cx
from ..treatment import llm, service
from ..treatment.models import (
    ApproveIn,
    ChatIn,
    CreatePlanIn,
    DocumentIn,
    GenerateIn,
    NewSessionIn,
    PlanContent,
    ProgressIn,
    ProposalDecisionIn,
    SavePlanIn,
    SaveSessionIn,
    SessionContent,
)
from ..treatment.pdf import build_pdf, page_count
from ..treatment.store import TreatmentStore, plan_id_for
from .patients import require_patient, stale

router = APIRouter()
clinician = require_roles(*CLINICAL_ROLES)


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


def _session(ctx: Context, plan: dict, number: int) -> dict:
    s = _store(ctx).get_session(plan["patient_id"], plan["id"], number)
    if s is None:
        raise _err(404, f"Session {number:02d} not found", err_code="session_not_found")
    return s


def _clinical(ctx: Context, patient_id: str, assessment_session: Optional[int]):
    pctx = cx.patient_context(ctx.repo, patient_id, assessment_session)
    res = cx.clinic_resources(ctx.repo)
    return pctx, res, cx.flags(pctx, res)


def _summary(s: dict) -> dict:
    c = s.get("content") or {}
    return {"number": s["number"], "status": s.get("status"), "date": s.get("date", ""),
            "approved": s.get("approved_version_no") is not None, "has_plan": bool(c),
            "recommendation": c.get("recommendation", "")}


def _refresh_plan_sessions(ctx: Context, plan: dict) -> dict:
    """Keep the plan's session list (used by the sidebar) in step. Retries once on a concurrent edit."""
    st = _store(ctx)
    for _ in range(3):
        cur = st.get_plan(plan["patient_id"], plan["id"])
        sessions = st.list_sessions(plan["patient_id"], plan["id"])
        cur["sessions"] = [_summary(s) for s in sessions]
        cur["session_count"] = len(sessions)
        try:
            return st.save_plan(cur, cur["version"], ctx.user_id)
        except StaleVersion:
            continue
    return st.get_plan(plan["patient_id"], plan["id"])


def _doctor(ctx: Context) -> dict:
    user = repository.get_user_by_email(ctx.email) or {}
    prof = ctx.repo.get_clinic_profile() or {}
    staff = next((m for m in prof.get("staff") or [] if (m.get("email") or "").lower() == ctx.email.lower()), {})
    creds = staff.get("qualification") or ((prof.get("credentials") or {}).get("owner_qualification")
                                           if ctx.role == "owner" else "")
    reg = (prof.get("credentials") or {}).get("council_registration") if ctx.role == "owner" else ""
    return {"full_name": user.get("full_name") or staff.get("name") or ctx.email, "credentials": creds or "",
            "registration": reg or ""}


def _chat_notes(st: TreatmentStore, plan: dict, before: int) -> str:
    """What was discussed in earlier sessions' chats (the doctor's points and approved changes)."""
    out = []
    for n in range(1, before):
        for m in st.list_chat(plan["patient_id"], plan["id"], n)[-12:]:
            if m["role"] == "user":
                out.append(f"S{n:02d} physiotherapist: {m['text'][:300]}")
            elif m.get("proposal_status") == "approved":
                out.append(f"S{n:02d} approved change: {m.get('proposal_summary', '')[:200]}")
    return "\n".join(out[-16:])


# ============================================================================ overview and context

@router.get("/overview")
def overview(ctx: Context = Depends(clinician)):
    """Every patient with their plans and sessions, for the sidebar (two queries for the whole clinic)."""
    plans = _store(ctx).list_clinic_plans()
    by_patient = {}
    for p in plans:
        by_patient.setdefault(p["patient_id"], []).append(
            {"id": p["id"], "assessment_session": p["assessment_session"], "status": p["status"],
             "approved_version_no": p.get("approved_version_no"), "sessions": p.get("sessions", []),
             "updated_at": p["updated_at"]})
    out = []
    for pt in ctx.repo.list_patients():
        out.append({"patient_id": pt["id"], "full_name": pt["full_name"], "phone": pt.get("phone", ""),
                    "plans": sorted(by_patient.get(pt["id"], []), key=lambda x: x["assessment_session"])})
    out.sort(key=lambda r: (not r["plans"], r["full_name"].lower()))
    return {"patients": out, "ai_enabled": llm.enabled()}


@router.get("/patients/{patient_id}/context")
def patient_context(patient_id: str, assessment_session: Optional[int] = Query(None, ge=1, le=999),
                    ctx: Context = Depends(clinician)):
    require_patient(ctx, patient_id)
    pctx, res, fl = _clinical(ctx, patient_id, assessment_session)
    plans = _store(ctx).list_patient_plans(patient_id)
    ctx.audit("treatment.context.view", "patient", patient_id)
    return {"context": pctx, "clinic": res, "flags": fl,
            "plans": [{"id": p["id"], "assessment_session": p["assessment_session"], "status": p["status"],
                       "sessions": p.get("sessions", [])} for p in plans]}


@router.get("/usage")
def usage(ctx: Context = Depends(clinician)):
    return llm.usage_summary(ctx.clinic_id)


# ============================================================================ plans

@router.post("/patients/{patient_id}/plans", status_code=status.HTTP_201_CREATED)
def open_plan(patient_id: str, body: CreatePlanIn, ctx: Context = Depends(clinician)):
    """Open (or create) the plan for one assessment. Calling it twice returns the same plan."""
    require_patient(ctx, patient_id)
    a = ctx.repo.get_clinical("assessment", patient_id, body.assessment_session)
    if a is None:
        raise _err(404, f"No assessment for session {body.assessment_session}", err_code="assessment_not_found")
    st = _store(ctx)
    existing = st.get_plan(patient_id, plan_id_for(body.assessment_session))
    if existing:
        return existing
    plan = st.create_plan(patient_id, body.assessment_session, ctx.user_id)
    ctx.audit("treatment.plan.create", "patient", patient_id, plan_id=plan["id"])
    return plan


@router.get("/patients/{patient_id}/plans/{plan_id}")
def get_plan(patient_id: str, plan_id: str, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    st = _store(ctx)
    sessions = st.list_sessions(patient_id, plan_id)
    doc = st.get_document(patient_id, plan_id)
    ctx.audit("treatment.plan.view", "patient", patient_id, plan_id=plan_id)
    return {"plan": plan, "sessions": sessions, "pdfs": st.list_pdf_records(patient_id, plan_id)[:10],
            "document": {"exists": bool(doc), "based_on_version": (doc or {}).get("based_on_version"),
                         "version": (doc or {}).get("version")}}


@router.post("/patients/{patient_id}/plans/{plan_id}/generate")
def generate(patient_id: str, plan_id: str, body: GenerateIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    a = pctx["assessment"]
    if not a or (a.get("status") or "completed") != "completed":
        raise _err(422, "Complete the assessment before generating a treatment plan.", err_code="assessment_incomplete")
    if fl["red_flags"] and not body.acknowledge_flags:
        raise _err(422, "Red flags need your review before a plan is generated.", err_code="red_flags",
                   red_flags=fl["red_flags"])
    st = _store(ctx)
    import hashlib
    import json as _json
    discussion = _chat_notes(st, plan, 2)  # the Session 01 discussion feeds a regenerated plan
    key = hashlib.sha256(_json.dumps([cx.for_ai(pctx, res, fl), body.doctor_instructions, discussion],
                                     sort_keys=True, default=str).encode()).hexdigest()[:20]
    last = plan.get("last_generation") or {}
    if not body.force and last.get("hash") == key and plan.get("content_source") == "ai":
        return {"plan": plan, "issues": last.get("issues", []), "reused": True, "usage": None}
    instructions = body.doctor_instructions
    if discussion:
        instructions = (instructions + "\n\nEarlier discussion in this patient's session chat:\n" + discussion).strip()
    try:
        content, session_content, issues, usage = service.generate_plan(
            ctx.clinic_id, pctx, res, fl, instructions, body.acknowledge_flags)
    except llm.AIError as e:
        ctx.audit("treatment.plan.generate_failed", "patient", patient_id, plan_id=plan_id, code=e.code)
        raise _ai_err(e) from None
    ver = st.add_plan_version(plan, content, "ai", "draft", ctx.user_id, "AI draft", usage)
    plan.update({"content": content, "content_source": "ai", "current_version_no": ver["no"], "status": "draft",
                 "last_generation": {"hash": key, "at": ver["created_at"], "issues": issues, "usage": usage,
                                     "red_flags_acknowledged": bool(fl["red_flags"] and body.acknowledge_flags)}})
    try:
        plan = st.save_plan(plan, plan["version"], ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    # Session 01 gets the AI's first-session plan, unless it was already completed
    s1 = st.get_session(patient_id, plan_id, 1)
    if s1 is None:
        try:
            s1 = st.create_session(plan, 1, ctx.user_id)
        except Conflict:
            s1 = st.get_session(patient_id, plan_id, 1)
    if s1.get("status") != "completed":
        sv = st.add_session_version(s1, session_content, "ai", "draft", ctx.user_id, "AI draft")
        s1.update({"content": session_content, "content_source": "ai", "current_version_no": sv["no"]})
        try:
            st.save_session(s1, s1["version"], ctx.user_id)
        except StaleVersion:
            issues.append("Session 01 was being edited by someone else; its AI draft is in its version history.")
    plan = _refresh_plan_sessions(ctx, plan)
    ctx.audit("treatment.plan.generate", "patient", patient_id, plan_id=plan_id, version=ver["no"],
              model=usage.get("model"), usd=str(usage.get("usd")), red_flags=",".join(fl["red_flags"]))
    return {"plan": plan, "issues": issues, "reused": False, "usage": usage}


@router.put("/patients/{patient_id}/plans/{plan_id}")
def save_plan(patient_id: str, plan_id: str, body: SavePlanIn, ctx: Context = Depends(clinician)):
    """Doctor edits. Autosave sends snapshot=false (no new version); 'Save version' sends snapshot=true."""
    plan = _plan(ctx, patient_id, plan_id)
    if plan["version"] != body.version:
        raise stale(StaleVersion(plan))
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content, issues = service.check_plan(body.content.model_dump(), res, fl)
    for e in content["exercises"]:
        if e.get("source") == "ai" and plan.get("content"):
            old = {x["id"]: x for x in plan["content"].get("exercises", [])}.get(e["id"])
            if old and {k: old.get(k) for k in ("sets", "reps", "steps", "intensity", "hold_or_duration")} != \
                    {k: e.get(k) for k in ("sets", "reps", "steps", "intensity", "hold_or_duration")}:
                e["source"] = "doctor"
    plan.update({"content": content, "content_source": "doctor",
                 "status": "draft" if plan["status"] in ("approved", "draft", "empty") else plan["status"]})
    if body.snapshot:
        ver = _store(ctx).add_plan_version(plan, content, "doctor", "draft", ctx.user_id, body.note or "Doctor edit")
        plan["current_version_no"] = ver["no"]
    try:
        plan = _store(ctx).save_plan(plan, body.version, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    if body.snapshot:
        ctx.audit("treatment.plan.edit", "patient", patient_id, plan_id=plan_id, version=plan["current_version_no"])
    return {"plan": plan, "issues": issues}


@router.post("/patients/{patient_id}/plans/{plan_id}/approve")
def approve_plan(patient_id: str, plan_id: str, body: ApproveIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    if plan["version"] != body.version:
        raise stale(StaleVersion(plan))
    if not plan.get("content"):
        raise _err(422, "There is no plan to approve yet.", err_code="nothing_to_approve")
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content, issues = service.check_plan(PlanContent.model_validate(plan["content"]).model_dump(), res, fl)
    if issues:
        raise _err(422, "Fix or reject these exercises before approving.", err_code="plan_has_issues", issues=issues)
    kept = [e for e in content["exercises"] if e.get("review") != "rejected"]
    if not kept:
        raise _err(422, "Keep at least one exercise in the plan.", err_code="plan_has_issues", issues=[])
    for e in kept:
        e["review"] = "approved"
    st = _store(ctx)
    ver = st.add_plan_version(plan, content, plan.get("content_source") or "doctor", "approved", ctx.user_id,
                              body.note or "Approved")
    if plan.get("approved_version_no"):
        try:
            st.mark_version(patient_id, plan_id, plan["approved_version_no"], "superseded")
        except Exception:  # noqa: BLE001
            pass
    plan.update({"content": content, "status": "approved", "current_version_no": ver["no"],
                 "approved_version_no": ver["no"], "approved_by": ctx.user_id, "approved_at": ver["created_at"]})
    try:
        plan = st.save_plan(plan, body.version, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    ctx.audit("treatment.plan.approve", "patient", patient_id, plan_id=plan_id, version=ver["no"])
    return {"plan": plan}


@router.get("/patients/{patient_id}/plans/{plan_id}/versions")
def plan_versions(patient_id: str, plan_id: str, ctx: Context = Depends(clinician)):
    _plan(ctx, patient_id, plan_id)
    return [{k: v for k, v in x.items() if k != "content"} for x in _store(ctx).list_plan_versions(patient_id, plan_id)]


@router.get("/patients/{patient_id}/plans/{plan_id}/versions/{no}")
def plan_version(patient_id: str, plan_id: str, no: int, ctx: Context = Depends(clinician)):
    _plan(ctx, patient_id, plan_id)
    v = _store(ctx).get_plan_version(patient_id, plan_id, no)
    if not v:
        raise _err(404, "Version not found", err_code="version_not_found")
    return v


@router.post("/patients/{patient_id}/plans/{plan_id}/versions/{no}/restore")
def restore_version(patient_id: str, plan_id: str, no: int, body: ApproveIn, ctx: Context = Depends(clinician)):
    """Bring an earlier version back as the editable draft (a new version; nothing is overwritten)."""
    plan = _plan(ctx, patient_id, plan_id)
    if plan["version"] != body.version:
        raise stale(StaleVersion(plan))
    st = _store(ctx)
    v = st.get_plan_version(patient_id, plan_id, no)
    if not v:
        raise _err(404, "Version not found", err_code="version_not_found")
    ver = st.add_plan_version(plan, v["content"], "doctor", "draft", ctx.user_id, f"Restored from version {no}")
    plan.update({"content": v["content"], "content_source": "doctor", "current_version_no": ver["no"],
                 "status": "draft"})
    plan = st.save_plan(plan, body.version, ctx.user_id)
    ctx.audit("treatment.plan.restore", "patient", patient_id, plan_id=plan_id, from_version=no, version=ver["no"])
    return {"plan": plan}


# ============================================================================ sessions

@router.post("/patients/{patient_id}/plans/{plan_id}/sessions", status_code=status.HTTP_201_CREATED)
def new_session(patient_id: str, plan_id: str, body: NewSessionIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    st = _store(ctx)
    sessions = st.list_sessions(patient_id, plan_id)
    if sessions and not sessions[-1].get("content"):
        raise _err(422, f"Session {sessions[-1]['number']:02d} has no plan yet. Plan it before adding another.",
                   err_code="previous_session_empty")
    number = (sessions[-1]["number"] + 1) if sessions else 1
    try:
        s = st.create_session(plan, number, ctx.user_id, body.appointment_id, body.date)
    except Conflict:
        raise _err(409, f"Session {number:02d} was just created by someone else. Reload.", err_code="session_exists") from None
    _refresh_plan_sessions(ctx, plan)
    ctx.audit("treatment.session.create", "patient", patient_id, plan_id=plan_id, session=number)
    return s


@router.get("/patients/{patient_id}/plans/{plan_id}/sessions/{number}")
def get_session(patient_id: str, plan_id: str, number: int, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    st = _store(ctx)
    digest = cx.progress_digest(st.list_sessions(patient_id, plan_id), number)
    return {"session": s, "chat": st.list_chat(patient_id, plan_id, number),
            "versions": [{k: v for k, v in x.items() if k != "content"}
                         for x in st.list_session_versions(patient_id, plan_id, number)],
            "previous": digest}


@router.post("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/generate")
def generate_session(patient_id: str, plan_id: str, number: int, body: GenerateIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    if number == 1:
        raise _err(422, "Session 01 is planned with the overall plan. Use Generate AI Treatment Plan.",
                   err_code="use_plan_generate")
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the overall treatment plan first.", err_code="plan_not_approved")
    if s.get("status") == "completed":
        raise _err(422, "This session is already completed.", err_code="session_completed")
    st = _store(ctx)
    approved = st.get_plan_version(patient_id, plan_id, plan["approved_version_no"])
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    digest = cx.progress_digest(st.list_sessions(patient_id, plan_id), number)
    try:
        content, issues, usage = service.generate_next_session(
            ctx.clinic_id, pctx, res, fl, approved["content"], digest, number, _chat_notes(st, plan, number))
    except llm.AIError as e:
        raise _ai_err(e) from None
    if body.doctor_instructions:
        content["clinical_notes"] = (content.get("clinical_notes", "") + "\nDoctor's request: "
                                     + body.doctor_instructions).strip()
    sv = st.add_session_version(s, content, "ai", "draft", ctx.user_id, "AI draft", usage)
    s.update({"content": content, "content_source": "ai", "current_version_no": sv["no"],
              "baseline": {"decision": digest["baseline_decision"], "reasons": digest["baseline_reasons"]}})
    try:
        s = st.save_session(s, s["version"], ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    _refresh_plan_sessions(ctx, plan)
    ctx.audit("treatment.session.generate", "patient", patient_id, plan_id=plan_id, session=number,
              usd=str(usage.get("usd")), decision=content.get("recommendation"))
    return {"session": s, "issues": issues, "usage": usage, "previous": digest}


@router.put("/patients/{patient_id}/plans/{plan_id}/sessions/{number}")
def save_session(patient_id: str, plan_id: str, number: int, body: SaveSessionIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    if s["version"] != body.version:
        raise stale(StaleVersion(s))
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content = body.content.model_dump()
    issues = service.check_session(content, res, fl)
    s.update({"content": content, "content_source": "doctor"})
    st = _store(ctx)
    if body.snapshot:
        sv = st.add_session_version(s, content, "doctor", "draft", ctx.user_id, body.note or "Doctor edit")
        s["current_version_no"] = sv["no"]
    try:
        s = st.save_session(s, body.version, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    if body.snapshot:
        ctx.audit("treatment.session.edit", "patient", patient_id, plan_id=plan_id, session=number)
        _refresh_plan_sessions(ctx, plan)
    return {"session": s, "issues": issues}


@router.post("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/approve")
def approve_session(patient_id: str, plan_id: str, number: int, body: ApproveIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    if s["version"] != body.version:
        raise stale(StaleVersion(s))
    if not s.get("content"):
        raise _err(422, "This session has no plan yet.", err_code="nothing_to_approve")
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content = SessionContent.model_validate(s["content"]).model_dump()
    issues = service.check_session(content, res, fl)
    if issues:
        raise _err(422, "Fix these before approving the session.", err_code="session_has_issues", issues=issues)
    for e in content["exercises"]:
        if e.get("review") != "rejected":
            e["review"] = "approved"
    st = _store(ctx)
    sv = st.add_session_version(s, content, s.get("content_source") or "doctor", "approved", ctx.user_id,
                                body.note or "Approved")
    s.update({"content": content, "current_version_no": sv["no"], "approved_version_no": sv["no"],
              "approved_by": ctx.user_id, "approved_at": sv["created_at"]})
    try:
        s = st.save_session(s, body.version, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    _refresh_plan_sessions(ctx, plan)
    ctx.audit("treatment.session.approve", "patient", patient_id, plan_id=plan_id, session=number, version=sv["no"])
    return {"session": s}


@router.put("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/progress")
def record_progress(patient_id: str, plan_id: str, number: int, body: ProgressIn, ctx: Context = Depends(clinician)):
    """What actually happened: completion, pain, feedback, findings. This is what Session N+1 is planned from."""
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    if s["version"] != body.version:
        raise stale(StaleVersion(s))
    ids = {e["id"] for e in (s.get("content") or {}).get("exercises", [])}
    pr = body.progress.model_dump()
    pr["completed_exercise_ids"] = [i for i in pr["completed_exercise_ids"] if i in ids]
    s.update({"progress": pr, "status": "completed" if body.completed else "planned",
              "completed_at": repository.now_iso() if body.completed else None, "progress_by": ctx.user_id})
    try:
        s = _store(ctx).save_session(s, body.version, ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    _refresh_plan_sessions(ctx, plan)
    ctx.audit("treatment.session.progress", "patient", patient_id, plan_id=plan_id, session=number,
              completed=str(body.completed))
    return {"session": s}


@router.get("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/versions/{no}")
def session_version(patient_id: str, plan_id: str, number: int, no: int, ctx: Context = Depends(clinician)):
    _plan(ctx, patient_id, plan_id)
    v = _store(ctx).get_session_version(patient_id, plan_id, number, no)
    if not v:
        raise _err(404, "Version not found", err_code="version_not_found")
    return v


@router.post("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/versions/{no}/restore")
def restore_session_version(patient_id: str, plan_id: str, number: int, no: int, body: ApproveIn,
                            ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    if s["version"] != body.version:
        raise stale(StaleVersion(s))
    st = _store(ctx)
    v = st.get_session_version(patient_id, plan_id, number, no)
    if not v:
        raise _err(404, "Version not found", err_code="version_not_found")
    sv = st.add_session_version(s, v["content"], "doctor", "draft", ctx.user_id, f"Restored from version {no}")
    s.update({"content": v["content"], "content_source": "doctor", "current_version_no": sv["no"]})
    s = st.save_session(s, body.version, ctx.user_id)
    ctx.audit("treatment.session.restore", "patient", patient_id, plan_id=plan_id, session=number, from_version=no)
    return {"session": s}


# ============================================================================ session chat

@router.post("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/chat")
def chat(patient_id: str, plan_id: str, number: int, body: ChatIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    st = _store(ctx)
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    history = st.list_chat(patient_id, plan_id, number)
    digest = cx.progress_digest(st.list_sessions(patient_id, plan_id), number)
    plan_content = plan.get("content")
    try:
        ans, usage = service.chat(ctx.clinic_id, pctx, res, fl, plan_content, s, digest, history, body.message)
    except llm.AIError as e:
        raise _ai_err(e) from None
    q = st.add_chat(patient_id, plan_id, number, {"role": "user", "text": body.message, "by": ctx.user_id})
    changes = [c.model_dump() for c in ans.changes] if ans.proposal_summary and ans.changes else []
    a = st.add_chat(patient_id, plan_id, number, {
        "role": "assistant", "text": ans.reply, "proposal_summary": ans.proposal_summary if changes else "",
        "changes": changes, "proposal_status": "pending" if changes else "none",
        "based_on_session_version": s["version"], "usage": usage})
    ctx.audit("treatment.chat", "patient", patient_id, plan_id=plan_id, session=number, usd=str(usage.get("usd")),
              proposal=str(bool(changes)))
    return {"messages": [q, a], "usage": usage}


@router.post("/patients/{patient_id}/plans/{plan_id}/sessions/{number}/chat/{message_id}/decision")
def chat_decision(patient_id: str, plan_id: str, number: int, message_id: str, body: ProposalDecisionIn,
                  ctx: Context = Depends(clinician)):
    """The doctor approves or rejects a change the chat proposed. Approving makes a new session version
    (doctor-approved source "chat"); it never silently replaces an approved plan."""
    plan = _plan(ctx, patient_id, plan_id)
    s = _session(ctx, plan, number)
    st = _store(ctx)
    msg = next((m for m in st.list_chat(patient_id, plan_id, number) if m["id"] == message_id), None)
    if not msg or msg.get("proposal_status") != "pending":
        raise _err(404, "No pending proposal with that id.", err_code="proposal_not_found")
    if body.decision == "reject":
        try:
            st.update_chat(patient_id, plan_id, number, msg, {"proposal_status": "rejected", "decided_by": ctx.user_id})
        except Conflict:
            raise _err(409, "This proposal was already decided.", err_code="proposal_decided") from None
        ctx.audit("treatment.chat.reject", "patient", patient_id, plan_id=plan_id, session=number)
        return {"session": s, "applied": []}
    pctx, res, fl = _clinical(ctx, patient_id, plan["assessment_session"])
    content, notes = service.apply_changes(s.get("content") or SessionContent().model_dump(), msg.get("changes", []),
                                           res, fl)
    sv = st.add_session_version(s, content, "chat", "draft", ctx.user_id, "Chat proposal: " + msg.get("proposal_summary", ""))
    s.update({"content": content, "content_source": "chat", "current_version_no": sv["no"]})
    try:
        s = st.save_session(s, s["version"], ctx.user_id)
    except StaleVersion as exc:
        raise stale(exc) from None
    try:
        st.update_chat(patient_id, plan_id, number, msg, {"proposal_status": "approved", "decided_by": ctx.user_id})
    except Conflict:
        pass
    ctx.audit("treatment.chat.approve", "patient", patient_id, plan_id=plan_id, session=number, version=sv["no"])
    return {"session": s, "applied": notes}


# ============================================================================ document and PDF

def _fresh_document(ctx: Context, plan: dict) -> dict:
    st = _store(ctx)
    approved = st.get_plan_version(plan["patient_id"], plan["id"], plan["approved_version_no"])
    patient = require_patient(ctx, plan["patient_id"])
    res = cx.clinic_resources(ctx.repo)
    a = ctx.repo.get_clinical("assessment", plan["patient_id"], plan["assessment_session"])
    return service.build_document(patient, res, plan, approved, st.list_sessions(plan["patient_id"], plan["id"]),
                                  a, _doctor(ctx))


@router.get("/patients/{patient_id}/plans/{plan_id}/document")
def get_document(patient_id: str, plan_id: str, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the treatment plan before preparing the PDF.", err_code="plan_not_approved")
    saved = _store(ctx).get_document(patient_id, plan_id)
    if saved and saved.get("based_on_version") == plan["approved_version_no"]:
        return {"document": saved.get("document"), "version": saved["version"], "saved": True, "outdated_draft": False}
    return {"document": _fresh_document(ctx, plan), "version": (saved or {}).get("version") or 0, "saved": False,
            "outdated_draft": bool(saved)}


@router.put("/patients/{patient_id}/plans/{plan_id}/document")
def save_document(patient_id: str, plan_id: str, body: DocumentIn, ctx: Context = Depends(clinician)):
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the treatment plan first.", err_code="plan_not_approved")
    if body.document.get("based_on_version") != plan["approved_version_no"]:
        raise _err(409, "The plan was approved again since this document was made. Reload the document.",
                   err_code="document_outdated")
    import json as _json
    if len(_json.dumps(body.document)) > 300_000:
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
def make_pdf(patient_id: str, plan_id: str, ctx: Context = Depends(clinician)):
    """The final PDF, always from the latest approved plan (and the doctor's saved edits to that version)."""
    plan = _plan(ctx, patient_id, plan_id)
    if not plan.get("approved_version_no"):
        raise _err(422, "Approve the treatment plan first.", err_code="plan_not_approved")
    st = _store(ctx)
    saved = st.get_document(patient_id, plan_id)
    if saved and saved.get("based_on_version") == plan["approved_version_no"]:
        doc = saved["document"]
    else:
        doc = _fresh_document(ctx, plan)
    approved_at = (plan.get("approved_at") or "")[:10]
    pdf = build_pdf(doc, f"Version {plan['approved_version_no']}, {approved_at}")
    import hashlib
    digest = hashlib.sha256(pdf).hexdigest()
    st.add_pdf_record(patient_id, plan_id, {"based_on_version": plan["approved_version_no"], "sha256": digest,
                                            "bytes": len(pdf), "pages": page_count(pdf), "by": ctx.user_id,
                                            "document_version": (saved or {}).get("version")})
    ctx.audit("treatment.pdf.generate", "patient", patient_id, plan_id=plan_id, version=plan["approved_version_no"])
    name = "".join(ch for ch in (doc.get("patient") or {}).get("name", "patient") if ch.isalnum() or ch in " -")[:40]
    fname = f"Treatment plan - {name.strip() or 'patient'} - v{plan['approved_version_no']}.pdf"
    return Response(pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"', "Cache-Control": "no-store",
                             "X-Plan-Version": str(plan["approved_version_no"])})
