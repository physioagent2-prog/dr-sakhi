"""Patients of the signed-in user's clinic. The clinic comes from the session, never from the request,
so another clinic's patient id simply isn't found (404), whatever is put in the URL or body."""

from typing import List

from fastapi import APIRouter, Depends, HTTPException, status

from .. import repository
from ..error_messages import api_error
from ..schemas import Patient, PatientIn, PatientProfile, PatientUpdate
from ..security import Context, require, require_any

router = APIRouter()


def require_patient(ctx: Context, patient_id: str, consistent: bool = False) -> dict:
    patient = ctx.repo.get_patient(patient_id, consistent=consistent)
    if patient is None or not ctx.sees(patient):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    return patient


CONTACT = {"phone": "", "email": None, "address": ""}
PERSONAL_EXTRA = {"age", "age_on", "problem", "referred_by"}     # what registration asks; anything else in `extra` can be clinical


def shown(ctx: Context, patient: dict) -> dict:
    """The patient as this person may see it."""
    out = dict(patient)
    if not ctx.can("patients.contact"):
        out.update(CONTACT)
    if not ctx.can("patients.history"):
        out["medical_history"] = ""
        if out.get("extra"):
            out["extra"] = {k: v for k, v in out["extra"].items() if k in PERSONAL_EXTRA}
    return out


def _allowed_changes(ctx: Context, patient: dict, changes: dict) -> dict:
    """Only what they may change. What they can't see came back empty from their app and must not wipe what is saved."""
    history, contact = ctx.can("patients.history_edit"), ctx.can("patients.edit", "patients.contact")
    out = {}
    for k, v in changes.items():
        if k == "extra":
            kept, new = patient.get("extra") or {}, v or {}
            source = {f: new if (ctx.can("patients.edit") if f in PERSONAL_EXTRA else history) else kept for f in {**kept, **new}}
            out[k] = {f: s[f] for f, s in source.items() if f in s}
        elif history if k == "medical_history" else contact if k in CONTACT else ctx.can("patients.edit"):
            out[k] = v
    return {k: v for k, v in out.items() if v != patient.get(k)}


def stale(exc: repository.StaleVersion) -> HTTPException:
    err = api_error("stale_version")
    if exc.current is not None:
        err.detail = {**err.detail, "current_version": exc.current.get("version", 0)}
    return err


@router.get("", response_model=List[Patient])
def list_patients(ctx: Context = Depends(require("patients.view"))):
    return [shown(ctx, p) for p in ctx.repo.list_patients() if ctx.sees(p)]


@router.post("", response_model=Patient, status_code=status.HTTP_201_CREATED)
def create_patient(body: PatientIn, ctx: Context = Depends(require("patients.register"))):
    data = body.model_dump(mode="json")
    data["full_name"] = data["full_name"].strip()
    patient = ctx.repo.create_patient(data, created_by=ctx.user_id)
    ctx.audit("patient.create", "patient", patient["id"])
    return shown(ctx, patient)


@router.get("/{patient_id}", response_model=Patient)
def get_patient(patient_id: str, ctx: Context = Depends(require("patients.view"))):
    patient = require_patient(ctx, patient_id)
    ctx.audit("patient.view", "patient", patient_id)
    return shown(ctx, patient)


@router.get("/{patient_id}/profile", response_model=PatientProfile)
def get_patient_profile(patient_id: str, ctx: Context = Depends(require("patients.view"))):
    patient = require_patient(ctx, patient_id)
    ctx.audit("patient.view", "patient", patient_id)
    from .appointments import visible

    return {"patient": shown(ctx, patient), "appointments": visible(ctx, ctx.repo.list_patient_appointments(patient_id))}


@router.patch("/{patient_id}", response_model=Patient,
              description="Send the `version` you loaded. If someone saved in between, 409 stale_version.")
def update_patient(patient_id: str, body: PatientUpdate, ctx: Context = Depends(require_any("patients.edit", "patients.history_edit"))):
    patient = require_patient(ctx, patient_id)
    changes = body.model_dump(mode="json", exclude_unset=True)
    expected = changes.pop("version", None)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    changes = _allowed_changes(ctx, patient, changes)
    try:
        updated = ctx.repo.update_patient(patient_id, changes, expected_version=expected, user_id=ctx.user_id)
    except repository.StaleVersion as exc:
        raise stale(exc) from None
    if updated is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    ctx.audit("patient.update", "patient", patient_id, fields=sorted(changes))
    return shown(ctx, updated)
