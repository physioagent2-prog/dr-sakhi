"""Assessments, session plans and treatment plans, stored one per patient per session number.
Clinical notes are for clinicians: front-desk staff can't read or change them."""

from typing import List, Optional

from fastapi import APIRouter, Depends

from .. import repository
from ..repository import CLINICAL_ROLES
from ..schemas import AssessmentIn, ClinicalRecord, SessionPlanIn, TreatmentPlanIn
from ..security import Context, require_roles
from .patients import require_patient, stale

router = APIRouter()
clinician = require_roles(*CLINICAL_ROLES)


def _register(kind: str, path: str, model):
    @router.put(f"/{{patient_id}}/{path}", response_model=ClinicalRecord, name=f"save_{kind}",
                description="Send the `version` you loaded when editing; 409 stale_version if someone saved first.")
    def save(patient_id: str, body: model, ctx: Context = Depends(clinician)):  # type: ignore[valid-type]
        require_patient(ctx, patient_id)
        data = body.model_dump(mode="json")
        session_number = data.pop("session_number")
        expected = data.pop("version", None)
        try:
            record = ctx.repo.save_clinical(kind, patient_id, session_number, data, ctx.user_id, expected)
        except repository.StaleVersion as exc:
            raise stale(exc) from None
        ctx.audit(f"{kind}.save", "patient", patient_id, session_number=session_number, version=record["version"])
        return record

    @router.get(f"/{{patient_id}}/{path}", response_model=List[ClinicalRecord], name=f"list_{kind}")
    def list_all(patient_id: str, ctx: Context = Depends(clinician)):
        require_patient(ctx, patient_id)
        ctx.audit(f"{kind}.view", "patient", patient_id)
        return ctx.repo.list_clinical(kind, patient_id)

    @router.get(f"/{{patient_id}}/{path}/latest", response_model=Optional[ClinicalRecord], name=f"latest_{kind}")
    def latest(patient_id: str, session_number: Optional[int] = None, ctx: Context = Depends(clinician)):
        require_patient(ctx, patient_id)
        return ctx.repo.get_clinical(kind, patient_id, session_number)


_register("assessment", "assessments", AssessmentIn)
_register("session_plan", "session-plans", SessionPlanIn)
_register("treatment_plan", "treatment-plans", TreatmentPlanIn)
