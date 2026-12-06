"""The signed-in doctor's clinic profile: first-time onboarding (saved as a draft step by step) and Profile edits.

GET  /api/clinic/profile        the clinic, or null when the doctor has not started onboarding
PUT  /api/clinic/profile/draft  save onboarding progress; any field may still be empty
PUT  /api/clinic/profile        save the full profile; every mandatory field must be filled
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status

from .. import repository
from ..clinic_models import ClinicDraftIn, ClinicProfile, ClinicProfileIn, missing_required
from ..security import get_current_user

router = APIRouter()


def _check_can_edit(existing: Optional[dict]) -> None:
    if not repository.can_edit_clinic(existing):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            {"code": "clinic_forbidden", "message": "Only the clinic owner or an admin can change the clinic profile."},
        )


@router.get("/profile", response_model=Optional[ClinicProfile])
def get_profile(user: dict = Depends(get_current_user)):
    return repository.get_clinic_profile(user["id"])


@router.put("/profile/draft", response_model=ClinicProfile)
def save_draft(body: ClinicDraftIn, user: dict = Depends(get_current_user)):
    existing = repository.get_clinic_profile(user["id"])
    _check_can_edit(existing)
    if existing and existing.get("status") == "completed":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            {"code": "clinic_completed", "message": "Your clinic profile is already saved. Use Edit Profile to change it."},
        )
    data = body.model_dump(mode="json", exclude={"onboarding_step"})
    return repository.save_clinic_profile(user, data, "draft", body.onboarding_step)


@router.put("/profile", response_model=ClinicProfile)
def save_profile(body: ClinicProfileIn, user: dict = Depends(get_current_user)):
    existing = repository.get_clinic_profile(user["id"])
    _check_can_edit(existing)
    missing = missing_required(body)
    if missing:
        raise HTTPException(
            422,
            {"code": "clinic_incomplete", "message": missing[0]["message"], "missing": missing},
        )
    return repository.save_clinic_profile(user, body.model_dump(mode="json"), "completed")
