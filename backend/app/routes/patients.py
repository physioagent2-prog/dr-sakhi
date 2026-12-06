from typing import List

from fastapi import APIRouter, Depends, HTTPException, status

from .. import repository
from ..schemas import Patient, PatientIn, PatientProfile, PatientUpdate
from ..security import get_current_user

router = APIRouter(dependencies=[Depends(get_current_user)])


def _require_patient(patient_id: str) -> dict:
    patient = repository.get_patient(patient_id)
    if patient is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    return patient


@router.get("", response_model=List[Patient])
def list_patients():
    return repository.list_patients()


@router.post("", response_model=Patient, status_code=status.HTTP_201_CREATED)
def create_patient(body: PatientIn, user: dict = Depends(get_current_user)):
    data = body.model_dump(mode="json")
    data["full_name"] = data["full_name"].strip()
    return repository.create_patient(data, created_by=user["id"])


@router.get("/{patient_id}", response_model=Patient)
def get_patient(patient_id: str):
    return _require_patient(patient_id)


@router.get("/{patient_id}/profile", response_model=PatientProfile)
def get_patient_profile(patient_id: str):
    patient = _require_patient(patient_id)
    return {"patient": patient, "appointments": repository.list_patient_appointments(patient_id)}


@router.patch("/{patient_id}", response_model=Patient)
def update_patient(patient_id: str, body: PatientUpdate):
    _require_patient(patient_id)
    changes = body.model_dump(mode="json", exclude_unset=True)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    return repository.update_patient(patient_id, changes)
