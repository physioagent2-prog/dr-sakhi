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

from .. import repository, sessions
from ..clinic_models import ClinicDraftIn, ClinicProfile, ClinicProfileIn, missing_required
from ..error_messages import api_error
from ..repository import STAFF_ADMIN_ROLES
from ..schemas import TokenResponse
from ..security import Context, get_context, get_current_user, require_recent_auth, require_roles
from .patients import stale

router = APIRouter()
staff_admin = require_roles(*STAFF_ADMIN_ROLES)
InviteRole = Literal["admin", "doctor", "staff"]


class InviteIn(BaseModel):
    email: EmailStr
    role: InviteRole = "doctor"


class RoleChange(BaseModel):
    role: InviteRole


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


class InviteOut(BaseModel):
    email: str
    role: str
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
    if not repository.can_edit_clinic(ctx.role):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            {"code": "clinic_forbidden", "message": "Only the clinic owner or an admin can change the clinic profile."},
        )


def _profile_data(body: ClinicProfileIn) -> dict:
    left_out = {"trash_days"} - body.model_fields_set
    return body.model_dump(mode="json", exclude={"onboarding_step", "version"} | left_out)


@router.get("/profile", response_model=Optional[ClinicProfile])
def get_profile(ctx: Context = Depends(get_context)):
    return ctx.repo.get_clinic_profile(ctx.role)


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
    members = [{**m, "you": m["user_id"] == ctx.user_id} for m in ctx.repo.list_staff()
               if m.get("status", "active") == "active"]
    order = {r: i for i, r in enumerate(repository.ROLES)}
    members.sort(key=lambda m: (order.get(m["role"], 9), m.get("full_name", "").lower()))
    invites = ctx.repo.list_invites() if ctx.role in STAFF_ADMIN_ROLES else []
    return {"members": members, "invites": invites}


@router.post("/staff/invites", response_model=InviteOut, status_code=status.HTTP_201_CREATED,
             description="Adds a colleague by email. They join this clinic the next time they sign in "
             "(or sign up) with that email. Needs the password entered in the last few minutes.")
def invite(body: InviteIn, ctx: Context = Depends(staff_admin), _recent: Context = Depends(require_recent_auth)):
    email = body.email.lower()
    if body.role == "admin" and ctx.role != "owner":
        raise api_error("forbidden_role")
    if any(m["email"] == email and m.get("status", "active") == "active" for m in ctx.repo.list_staff()):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "already_member",
                                                      "message": f"{email} is already in your clinic."})
    inv = repository.create_invite(ctx.clinic_id, ctx.repo.clinic_name(), email, body.role, ctx.user_id)
    ctx.audit("staff.invited", "invite", email, role=body.role)
    return inv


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
    if member["role"] == "admin" and ctx.role != "owner":
        raise api_error("forbidden_role")
    return member


@router.patch("/staff/{user_id}", response_model=StaffMemberOut)
def change_role(user_id: str, body: RoleChange, ctx: Context = Depends(staff_admin),
                _recent: Context = Depends(require_recent_auth)):
    member = _target_member(ctx, user_id)
    if body.role == "admin" and ctx.role != "owner":
        raise api_error("forbidden_role")
    repository.set_membership_status(user_id, ctx.clinic_id, "active", role=body.role)
    # Their open sessions take the new role on their very next request.
    for s in sessions.list_for_user(user_id):
        if s.get("clinic_id") == ctx.clinic_id:
            repository.get_table().update_item(Key={"PK": f"SESSION#{s['id']}", "SK": "SESSION"},
                                               UpdateExpression="SET #r = :r", ExpressionAttributeNames={"#r": "role"},
                                               ExpressionAttributeValues={":r": body.role})
    ctx.audit("staff.role_changed", "user", user_id, old_role=member["role"], new_role=body.role)
    return {**member, "role": body.role}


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
    repository.set_membership_status(ctx.user_id, ctx.clinic_id, "left")
    repository.accept_invite(user, inv)
    ctx.audit("staff.left_for_invite", "clinic", inv["clinic_id"])
    sessions.revoke_all(ctx.user_id, "clinic_switched")
    return _start_session(user, request, response)


# ---------- audit log ----------

@router.get("/audit", response_model=List[AuditEntry],
            description="Who viewed or changed what, newest first, for one month (YYYY-MM). Owner and admins only.")
def audit_log(month: str = Query(default="", pattern=r"^(\d{4}-\d{2})?$"), limit: int = Query(200, ge=1, le=1000),
              ctx: Context = Depends(staff_admin)):
    month = month or datetime.now(timezone.utc).strftime("%Y-%m")
    return ctx.repo.list_audit(month, limit)
