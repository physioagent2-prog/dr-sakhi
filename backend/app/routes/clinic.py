"""The signed-in user's clinic: profile (onboarding and edits), team and audit log.

GET  /api/clinic/profile        the clinic, or null when onboarding has not started
PUT  /api/clinic/profile/draft  save onboarding progress; any field may still be empty
PUT  /api/clinic/profile        save the full profile; every mandatory field must be filled
GET  /api/clinic/staff          members and pending invites
POST /api/clinic/staff/invites  add a colleague by email (owner/admin, password confirmed recently)
...  see each route below
"""

from datetime import datetime, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, EmailStr, Field

from .. import permissions, repository, sessions, team
from ..clinic_models import ClinicDraftIn, ClinicProfile, ClinicProfileIn, missing_required
from ..error_messages import api_error
from ..schemas import TokenResponse
from ..security import Context, get_context, get_current_user, no_access, require, require_recent_auth
from . import access
from .patients import stale

router = APIRouter()
staff_admin = require("staff.manage")
InviteRole = Literal["admin", "doctor", "staff"]


Designation = Literal[tuple(permissions.DESIGNATIONS)]      # type: ignore[valid-type]


class Position(BaseModel):
    """What someone does in the clinic. `role` is the older, shorter form of it and is still understood."""

    designation: Optional[Designation] = None
    designation_title: str = Field(default="", max_length=60, description='The clinic\'s own word, for the designation "other"')
    role: Optional[InviteRole] = None

    @property
    def key(self) -> str:
        return self.designation or permissions.OF_ROLE[self.role or "doctor"]


class InviteIn(Position):
    email: EmailStr
    full_name: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=20)


class PositionChange(Position):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    keep_access: bool = Field(default=False, description="true = what they may do stays exactly as it is now; "
                              "false = the usual access of the new designation")


class AcceptInvite(BaseModel):
    clinic_id: str = Field(min_length=1, max_length=64)


class StaffMemberOut(BaseModel):
    user_id: str
    email: str
    full_name: str = ""
    role: str
    status: str = "active"
    created_at: str = ""
    you: bool = False
    photo: str = ""
    profile_complete: bool = False
    designation: str = ""
    designation_label: str = ""


class InviteOut(BaseModel):
    email: str
    role: str
    full_name: str = ""
    designation: str = ""
    designation_label: str = ""
    created_at: str = ""


class StaffList(BaseModel):
    members: List[StaffMemberOut]
    invites: List[InviteOut]


class AuditEntry(BaseModel):
    at: str
    action: str
    actor_id: str = ""
    actor_email: str = ""
    target_type: str = ""
    target_id: str = ""
    ip: str = ""
    details: dict = {}


# ---------- profile ----------

def _check_can_edit(ctx: Context) -> None:
    if not ctx.can("clinic.edit"):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            {"code": "clinic_forbidden", "message": "Only the clinic owner, or someone they allow, can change the clinic profile."},
        )


def _profile_data(body: ClinicProfileIn) -> dict:
    left_out = {"trash_days"} - body.model_fields_set
    return body.model_dump(mode="json", exclude={"onboarding_step", "version"} | left_out)


@router.get("/profile", response_model=Optional[ClinicProfile])
def get_profile(ctx: Context = Depends(get_context)):
    """Everyone's app needs the clinic's name, hours and address. The rest is for those who may open the clinic profile."""
    profile = ctx.repo.get_clinic_profile(ctx.role)
    if profile and not ctx.can("clinic.view"):
        return {k: profile[k] for k in ("id", "owner_id", "status", "onboarding_step", "my_role", "created_at", "updated_at",
                                        "completed_at", "version", "clinic", "capacity", "trash_days") if k in profile}
    return profile


@router.put("/profile/draft", response_model=ClinicProfile)
def save_draft(body: ClinicDraftIn, ctx: Context = Depends(get_context), user: dict = Depends(get_current_user)):
    _check_can_edit(ctx)
    existing = ctx.repo.get_clinic_profile(ctx.role)
    if existing and existing.get("status") == "completed":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            {"code": "clinic_completed", "message": "Your clinic profile is already saved. Use Edit Profile to change it."},
        )
    data = _profile_data(body)
    try:
        saved = ctx.repo.save_clinic_profile(user, ctx.role, data, "draft", body.onboarding_step, body.version)
    except repository.StaleVersion as exc:
        raise stale(exc) from None
    return saved


@router.put("/profile", response_model=ClinicProfile)
def save_profile(body: ClinicProfileIn, ctx: Context = Depends(get_context), user: dict = Depends(get_current_user)):
    _check_can_edit(ctx)
    missing = missing_required(body)
    if missing:
        raise HTTPException(
            422,
            {"code": "clinic_incomplete", "message": missing[0]["message"], "missing": missing},
        )
    try:
        saved = ctx.repo.save_clinic_profile(user, ctx.role, _profile_data(body), "completed",
                                             expected_version=body.version)
    except repository.StaleVersion as exc:
        raise stale(exc) from None
    ctx.audit("clinic.profile_saved", "clinic", ctx.clinic_id)
    return saved


# ---------- team ----------

@router.get("/staff", response_model=StaffList, description="Everyone in the clinic, and invites not accepted yet.")
def list_staff(ctx: Context = Depends(get_context)):
    profiles = team.profiles(ctx.repo)
    members = [_out(ctx, m, profiles.get(m["user_id"])) for m in ctx.repo.list_staff() if m.get("status", "active") == "active"
               and (m["user_id"] == ctx.user_id or ctx.can("staff.view"))]
    order = {r: i for i, r in enumerate(repository.ROLES)}
    members.sort(key=lambda m: (order.get(m["role"], 9), m.get("full_name", "").lower()))
    invites = [_named(i) for i in ctx.repo.list_invites()] if ctx.can("staff.manage") else []
    return {"members": members, "invites": invites}


def _named(m: dict) -> dict:
    d = permissions.designation_of(m)
    return {**m, "designation": d.key if d else "owner", "designation_label": permissions.title_of(m)}


def _out(ctx: Context, m: dict, profile: Optional[dict] = None) -> dict:
    p = profile or {}
    return {**_named(m), "you": m["user_id"] == ctx.user_id, "photo": p.get("photo", ""), "profile_complete": bool(p.get("complete"))}


def _may_give(ctx: Context, designation: str) -> None:
    """Nobody can make a colleague more powerful than they are themselves: that would be a way around their own access."""
    if ctx.is_owner:
        return
    if designation == "clinic_admin":
        raise api_error("forbidden_role")
    more = permissions.DESIGNATIONS[designation].defaults - ctx.allowed
    if more:
        err = no_access(sorted(more)[0])
        err.detail["message"] = (f"{permissions.DESIGNATIONS[designation].label} has more access than you have. "
                                 "Ask the clinic owner to choose this designation.")
        raise err


@router.post("/staff/invites", response_model=InviteOut, status_code=status.HTTP_201_CREATED,
             description="Adds a colleague by email. They join this clinic the next time they sign in "
             "(or sign up) with that email. Needs the password entered in the last few minutes.")
def invite(body: InviteIn, ctx: Context = Depends(staff_admin), _recent: Context = Depends(require_recent_auth)):
    email = body.email.lower()
    _may_give(ctx, body.key)
    if any(m["email"] == email and m.get("status", "active") == "active" for m in ctx.repo.list_staff()):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "already_member",
                                                      "message": f"{email} is already in your clinic."})
    d = permissions.DESIGNATIONS[body.key]
    inv = repository.create_invite(ctx.clinic_id, ctx.repo.clinic_name(), email, d.role, ctx.user_id, designation=d.key,
                                   designation_title=body.designation_title.strip() if d.key == "other" else "",
                                   full_name=body.full_name.strip(), phone=body.phone.strip())
    ctx.audit("staff.invited", "invite", email, role=d.role, designation=d.key)
    return _named(inv)


@router.delete("/staff/invites/{email}", status_code=status.HTTP_204_NO_CONTENT)
def cancel_invite(email: str, ctx: Context = Depends(staff_admin)):
    if repository.pending_invite(email, ctx.clinic_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invite not found")
    repository.delete_invite(ctx.clinic_id, email)
    ctx.audit("staff.invite_cancelled", "invite", email.lower())
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _target_member(ctx: Context, user_id: str) -> dict:
    member = repository.get_membership(user_id, ctx.clinic_id) if user_id else None
    if member is None or member.get("status", "active") != "active":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team member not found")
    if member["role"] == "owner" or user_id == ctx.user_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, {"code": "cannot_change_owner",
                                                         "message": "The owner's own access can't be changed here."})
    if not ctx.is_owner and (member["role"] == "admin" or permissions.granted(member) - ctx.allowed):
        raise api_error("forbidden_role")
    return member


@router.patch("/staff/{user_id}", response_model=StaffMemberOut)
def change_position(user_id: str, body: PositionChange, ctx: Context = Depends(staff_admin),
                    _recent: Context = Depends(require_recent_auth)):
    """A new designation, or a corrected name. The app asks first whether to use the designation's usual access or to keep
    what this person has; nothing is replaced silently. It works on their very next action."""
    member = _target_member(ctx, user_id)
    changes: dict = {}
    if body.full_name:
        changes["full_name"] = body.full_name.strip()
    if body.designation or body.role:
        d = permissions.DESIGNATIONS[body.key]
        before = permissions.switched_on(member)
        if not body.keep_access:
            _may_give(ctx, d.key)
        changes.update(role=d.role, designation=d.key, designation_title=body.designation_title.strip() if d.key == "other" else "",
                       overrides=permissions.overrides_for(d.key, before) if body.keep_access else {})
        saved = access.save(ctx, member, changes, note=f"Designation: {permissions.title_of(member)} to "
                                                       f"{permissions.title_of({**member, **changes})}")
        ctx.audit("staff.role_changed", "user", user_id, old_role=member["role"], new_role=d.role,
                  old_designation=permissions.title_of(member), new_designation=permissions.title_of(saved))
    else:
        saved = repository.change_member(user_id, ctx.clinic_id, changes) if changes else member
    return _out(ctx, saved)


@router.delete("/staff/{user_id}", status_code=status.HTTP_204_NO_CONTENT,
               description="Removes a colleague. All their devices are signed out at once.")
def remove_member(user_id: str, ctx: Context = Depends(staff_admin), _recent: Context = Depends(require_recent_auth)):
    member = _target_member(ctx, user_id)
    repository.set_membership_status(user_id, ctx.clinic_id, "removed")
    count = sessions.revoke_all(user_id, "removed_from_clinic", clinic_id=ctx.clinic_id)
    ctx.audit("staff.removed", "user", user_id, email=member.get("email"), sessions_signed_out=count)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/invites/accept", response_model=TokenResponse,
             description="Join a clinic you were invited to. Allowed while your own clinic has no patients "
             "and no other members (nothing is deleted). Signs this device in to the new clinic.")
def accept_invite(body: AcceptInvite, request: Request, response: Response, ctx: Context = Depends(get_context),
                  user: dict = Depends(get_current_user)):
    from .auth import _start_session

    inv = repository.pending_invite(user["email"], body.clinic_id)
    if inv is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invite not found")
    others = [m for m in ctx.repo.list_staff() if m["user_id"] != ctx.user_id and m.get("status", "active") == "active"]
    if ctx.role != "owner" or others or ctx.repo.has_patients():
        raise HTTPException(status.HTTP_409_CONFLICT, {
            "code": "clinic_in_use",
            "message": "Your current clinic already has patients or team members, so it can't be left from here. "
                       "Contact support to move clinics."})
    if repository.accept_invite(user, inv) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invite not found")
    repository.set_membership_status(ctx.user_id, ctx.clinic_id, "left")
    ctx.audit("staff.left_for_invite", "clinic", inv["clinic_id"])
    sessions.revoke_all(ctx.user_id, "clinic_switched")
    return _start_session(user, request, response)


# ---------- audit log ----------

@router.get("/audit", response_model=List[AuditEntry],
            description="Who viewed or changed what, newest first, for one month (YYYY-MM). Owner and admins only.")
def audit_log(month: str = Query(default="", pattern=r"^(\d{4}-\d{2})?$"), limit: int = Query(200, ge=1, le=1000),
              ctx: Context = Depends(require("audit.view"))):
    month = month or datetime.now(timezone.utc).strftime("%Y-%m")
    return ctx.repo.list_audit(month, limit)
