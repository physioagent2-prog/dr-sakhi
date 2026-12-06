"""Patients of the signed-in user's clinic. The clinic comes from the session, never from the request,
so another clinic's patient id simply isn't found (404), whatever is put in the URL or body."""

from typing import List

from fastapi import APIRouter, Depends, HTTPException, status

from .. import repository
from ..error_messages import api_error
from ..schemas import Patient, PatientIn, PatientProfile, PatientUpdate
from ..security import Context, get_context

router = APIRouter()


def require_patient(ctx: Context, patient_id: str, consistent: bool = False) -> dict:
    patient = ctx.repo.get_patient(patient_id, consistent=consistent)
    if patient is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    return patient


def stale(exc: repository.StaleVersion) -> HTTPException:
    err = api_error("stale_version")
    if exc.current is not None:
        err.detail = {**err.detail, "current_version": exc.current.get("version", 0)}
    return err


@router.get("", response_model=List[Patient])
def list_patients(ctx: Context = Depends(get_context)):
    return ctx.repo.list_patients()


@router.post("", response_model=Patient, status_code=status.HTTP_201_CREATED)
def create_patient(body: PatientIn, ctx: Context = Depends(get_context)):
    data = body.model_dump(mode="json")
    data["full_name"] = data["full_name"].strip()
    patient = ctx.repo.create_patient(data, created_by=ctx.user_id)
    ctx.audit("patient.create", "patient", patient["id"])
    return patient


@router.get("/{patient_id}", response_model=Patient)
def get_patient(patient_id: str, ctx: Context = Depends(get_context)):
    patient = require_patient(ctx, patient_id)
    ctx.audit("patient.view", "patient", patient_id)
    return patient


@router.get("/{patient_id}/profile", response_model=PatientProfile)
def get_patient_profile(patient_id: str, ctx: Context = Depends(get_context)):
    patient = require_patient(ctx, patient_id)
    ctx.audit("patient.view", "patient", patient_id)
    return {"patient": patient, "appointments": ctx.repo.list_patient_appointments(patient_id)}


@router.patch("/{patient_id}", response_model=Patient,
              description="Send the `version` you loaded. If someone saved in between, 409 stale_version.")
def update_patient(patient_id: str, body: PatientUpdate, ctx: Context = Depends(get_context)):
    require_patient(ctx, patient_id)
    changes = body.model_dump(mode="json", exclude_unset=True)
    expected = changes.pop("version", None)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    try:
        updated = ctx.repo.update_patient(patient_id, changes, expected_version=expected, user_id=ctx.user_id)
    except repository.StaleVersion as exc:
        raise stale(exc) from None
    if updated is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    ctx.audit("patient.update", "patient", patient_id, fields=sorted(changes))
    return updated
