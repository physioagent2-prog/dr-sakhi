"""Assessments, session plans and treatment plans, stored one per patient per session number."""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, status

from .. import repository
from ..schemas import AssessmentIn, ClinicalRecord, SessionPlanIn, TreatmentPlanIn
from ..security import get_current_user

router = APIRouter(dependencies=[Depends(get_current_user)])


def _require_patient(patient_id: str) -> None:
    if repository.get_patient(patient_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")


def _register(kind: str, path: str, model):
    @router.put(f"/{{patient_id}}/{path}", response_model=ClinicalRecord, name=f"save_{kind}")
    def save(patient_id: str, body: model, user: dict = Depends(get_current_user)):  # type: ignore[valid-type]
        _require_patient(patient_id)
        data = body.model_dump(mode="json")
        session_number = data.pop("session_number")
        return repository.save_clinical(kind, patient_id, session_number, data, user["id"])

    @router.get(f"/{{patient_id}}/{path}", response_model=List[ClinicalRecord], name=f"list_{kind}")
    def list_all(patient_id: str):
        _require_patient(patient_id)
        return repository.list_clinical(kind, patient_id)

    @router.get(f"/{{patient_id}}/{path}/latest", response_model=Optional[ClinicalRecord], name=f"latest_{kind}")
    def latest(patient_id: str, session_number: Optional[int] = None):
        _require_patient(patient_id)
        return repository.get_clinical(kind, patient_id, session_number)


_register("assessment", "assessments", AssessmentIn)
_register("session_plan", "session-plans", SessionPlanIn)
_register("treatment_plan", "treatment-plans", TreatmentPlanIn)
