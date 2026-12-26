"""Every member's own Staff Profile. It belongs to the person inside one clinic: the clinic's details are only shown, and nothing
here changes a designation or what somebody may do (routes/clinic.py and routes/access.py do that).

GET    /api/staff/me           my clinic, my designation and my profile
PUT    /api/staff/me           save it
PUT    /api/staff/me/photo     send a picture as the request body
DELETE /api/staff/me/photo
GET    /api/staff/{id}/photo   a colleague's picture
"""

import re
from datetime import date
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, field_validator

from .. import brand, permissions, repository, team
from ..billing.calc import today_ist
from ..security import Context, get_context, get_current_user, require
from .brand import PICTURE, _bad, _image, _upload

router = APIRouter()


def _phone(v: str) -> str:
    v = re.sub(r"[\s().-]", "", v)
    if v and not re.fullmatch(r"\+?\d{10,15}", v):
        raise ValueError("Enter a valid mobile number with at least 10 digits.")
    return v


class ProfileIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    phone: str = Field(default="", max_length=30)
    date_of_birth: Optional[date] = None
    gender: Literal["", "Female", "Male", "Other"] = ""
    address: str = Field(default="", max_length=300)
    emergency_name: str = Field(default="", max_length=120)
    emergency_phone: str = Field(default="", max_length=30)
    details: str = Field(default="", max_length=1000)

    _strip = field_validator("full_name", "address", "emergency_name", "details", mode="before")(
        classmethod(lambda cls, v: v.strip() if isinstance(v, str) else v))
    _numbers = field_validator("phone", "emergency_phone")(classmethod(lambda cls, v: _phone(v)))

    @field_validator("date_of_birth")
    @classmethod
    def _born(cls, v: Optional[date]):
        if v and not 14 <= team.age(v.isoformat()) <= 100:
            raise ValueError("Please check the date of birth.")
        return v


class MyClinic(BaseModel):
    name: str = ""
    address: str = ""
    owner_name: str = ""
    ready: bool = Field(default=False, description="The owner has finished setting up the clinic")


class MyProfile(ProfileIn):
    full_name: str = ""
    user_id: str
    email: str
    designation: str
    designation_label: str
    age: Optional[int] = Field(default=None, description="From the date of birth. It is never stored.")
    photo: str = Field(default="", description="Changes with the picture. Empty = no picture")
    complete: bool = False
    missing: List[str] = []
    needed: List[str] = Field(default=[], description="Everything a complete profile has")
    joined_at: str = ""
    earlier: bool = Field(default=False, description="Joined the clinic before there were staff profiles")
    clinic: MyClinic


def _me(ctx: Context, member: dict) -> dict:
    profile = ctx.repo.get_clinic_profile(ctx.role) or {}
    clinic = profile.get("clinic") or {}
    saved = team.profile(ctx.repo, ctx.user_id)
    owner = next((m for m in ctx.repo.list_staff() if m["role"] == "owner"), {})
    d = permissions.designation_of(member)
    joined = member.get("accepted_at") or member.get("created_at", "")
    out = {"phone": member.get("phone", ""), **saved, "full_name": member.get("full_name", "")}
    return {
        **{k: v for k, v in out.items() if k in MyProfile.model_fields}, "user_id": ctx.user_id, "email": ctx.email,
        "designation": d.key if d else "owner", "designation_label": permissions.title_of(member),
        "age": team.age(saved.get("date_of_birth")),
        "needed": list(team.REQUIRED.values()), "missing": team.missing(out), "complete": not team.missing(out),
        "joined_at": joined, "earlier": joined < team.SINCE,
        "clinic": {"name": clinic.get("name") or ctx.repo.clinic_name(), "owner_name": owner.get("full_name", ""),
                   "address": ", ".join(str(clinic[k]) for k in ("address", "city", "state", "pincode") if clinic.get(k)),
                   "ready": profile.get("status") == "completed"},
    }


@router.get("/me", response_model=MyProfile)
def read_mine(ctx: Context = Depends(get_context)):
    return _me(ctx, ctx.member)


@router.put("/me", response_model=MyProfile)
def save_mine(body: ProfileIn, ctx: Context = Depends(get_context), user: dict = Depends(get_current_user)):
    data = body.model_dump(mode="json")
    if body.date_of_birth and body.date_of_birth > today_ist():
        raise HTTPException(422, "Please check the date of birth.")
    name = data.pop("full_name")
    team.save_profile(ctx.repo, ctx.user_id, {**data, "complete": not team.missing({**data, "full_name": name})})
    member = ctx.member
    if name != member.get("full_name"):
        member = repository.change_member(ctx.user_id, ctx.clinic_id, {"full_name": name})
        repository.update_user(user["email"], {"full_name": name})
    ctx.audit("staff.profile_saved", "user", ctx.user_id)
    return _me(ctx, member)


@router.put("/me/photo", response_model=MyProfile, openapi_extra=PICTURE)
async def save_photo(request: Request, ctx: Context = Depends(get_context)):
    try:
        image = brand.face_picture(await _upload(request))
    except brand.BadPicture as exc:
        raise _bad(exc) from None
    team.save_photo(ctx.repo, ctx.user_id, image)
    return _me(ctx, ctx.member)


@router.delete("/me/photo", response_model=MyProfile)
def delete_photo(ctx: Context = Depends(get_context)):
    team.save_photo(ctx.repo, ctx.user_id, None)
    return _me(ctx, ctx.member)


@router.get("/{user_id}/photo", response_class=Response)
def read_photo(user_id: str, ctx: Context = Depends(get_context)):
    if user_id != ctx.user_id:
        ctx.need("staff.view")
    image = team.photo(ctx.repo, user_id)
    if image is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No picture")
    return _image(image)


@router.get("/{user_id}", response_model=MyProfile)
def read_colleague(user_id: str, ctx: Context = Depends(require("staff.manage"))):
    """What a colleague filled in, for those who manage the staff."""
    member = repository.get_membership(user_id, ctx.clinic_id)
    if member is None or member.get("status", "active") != "active":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team member not found")
    there = Context(user_id=user_id, email=member["email"], clinic_id=ctx.clinic_id, role=member["role"], session_id="", auth_ts=0,
                    member=member, allowed=ctx.allowed)
    return _me(there, member)
