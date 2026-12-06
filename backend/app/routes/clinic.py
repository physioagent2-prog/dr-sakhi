"""The signed-in user's clinic profile: timings, equipment and specialisations (Clinic Setup in the Android app)."""

from typing import Optional

from fastapi import APIRouter, Depends

from .. import repository
from ..schemas import ClinicProfile, ClinicProfileIn
from ..security import get_current_user

router = APIRouter()


@router.get("/profile", response_model=Optional[ClinicProfile])
def get_profile(user: dict = Depends(get_current_user)):
    return repository.get_clinic_profile(user["id"])


@router.put("/profile", response_model=ClinicProfile)
def save_profile(body: ClinicProfileIn, user: dict = Depends(get_current_user)):
    return repository.save_clinic_profile(user["id"], body.model_dump(mode="json"))
