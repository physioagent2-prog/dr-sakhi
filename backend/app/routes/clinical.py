"""Assessments, session plans and treatment plans, stored one per patient per session number.
Reading, making, changing and finishing an assessment are separate permissions (app/permissions.py)."""

from typing import List, Optional

from fastapi import APIRouter, Depends

from .. import repository
from ..schemas import AssessmentIn, ClinicalRecord, SessionPlanIn, TreatmentPlanIn
from ..security import Context, require
from .patients import require_patient, stale

router = APIRouter()


def _check_may_save(ctx: Context, kind: str, patient_id: str, session_number: int, data: dict) -> None:
    if kind != "assessment":
        ctx.need("plans.edit")
        return
    if not ctx.can("assessments.create", "assessments.edit"):
        old = ctx.repo.get_clinical(kind, patient_id, session_number)
        own_draft = bool(old) and old.get("status") == "draft" and old.get("created_by") == ctx.user_id
        ctx.need("assessments.create" if old is None or own_draft else "assessments.edit")
    if data.get("status") == "completed":
        ctx.need("assessments.finalize")


def _register(kind: str, path: str, model):
    reader = require("assessments.view" if kind == "assessment" else "plans.view")

    @router.put(f"/{{patient_id}}/{path}", response_model=ClinicalRecord, name=f"save_{kind}",
                description="Send the `version` you loaded when editing; 409 stale_version if someone saved first.")
    def save(patient_id: str, body: model, ctx: Context = Depends(reader)):  # type: ignore[valid-type]
        require_patient(ctx, patient_id)
        data = body.model_dump(mode="json")
        session_number = data.pop("session_number")
        expected = data.pop("version", None)
        _check_may_save(ctx, kind, patient_id, session_number, data)
        try:
            record = ctx.repo.save_clinical(kind, patient_id, session_number, data, ctx.user_id, expected)
        except repository.StaleVersion as exc:
            raise stale(exc) from None
        ctx.audit(f"{kind}.save", "patient", patient_id, session_number=session_number, version=record["version"])
        return record

    @router.get(f"/{{patient_id}}/{path}", response_model=List[ClinicalRecord], name=f"list_{kind}")
    def list_all(patient_id: str, ctx: Context = Depends(reader)):
        require_patient(ctx, patient_id)
        ctx.audit(f"{kind}.view", "patient", patient_id)
        return ctx.repo.list_clinical(kind, patient_id)

    @router.get(f"/{{patient_id}}/{path}/latest", response_model=Optional[ClinicalRecord], name=f"latest_{kind}")
    def latest(patient_id: str, session_number: Optional[int] = None, ctx: Context = Depends(reader)):
        require_patient(ctx, patient_id)
        return ctx.repo.get_clinical(kind, patient_id, session_number)


_register("assessment", "assessments", AssessmentIn)
_register("session_plan", "session-plans", SessionPlanIn)
_register("treatment_plan", "treatment-plans", TreatmentPlanIn)
