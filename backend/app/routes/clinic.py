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

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, EmailStr, Field

from .. import permissions, repository, scheduling, sessions, team
from ..clinic_models import ClinicDraftIn, ClinicProfile, ClinicProfileIn, missing_required
from ..error_messages import api_error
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
    qualification: str = Field(default="", max_length=120)
    experience_years: int = Field(default=0, ge=0, le=70)
    listed_id: str = Field(default="", max_length=64, description="Gives access to this person of the old staff list")


class PositionChange(Position):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    qualification: Optional[str] = Field(default=None, max_length=120)
    experience_years: Optional[int] = Field(default=None, ge=0, le=70)
    keep_access: bool = Field(default=False, description="true = what they may do stays exactly as it is now; "
                              "false = the usual access of the new designation")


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
    qualification: str = ""
    experience_years: int = 0


class InviteOut(BaseModel):
    email: str
    role: str
    full_name: str = ""
    phone: str = ""
    designation: str = ""
    designation_label: str = ""
    qualification: str = ""
    experience_years: int = 0
    created_at: str = ""


class ListedOut(BaseModel):
    """On the clinic's staff list from before the team had accounts: a name for appointments, without access to the app."""
    id: str
    full_name: str
    email: str = ""
    phone: str = ""
    designation: str = Field(description="What fits their old role best. The clinic still chooses.")
    designation_label: str = ""
    qualification: str = ""
    experience_years: int = 0


class StaffList(BaseModel):
    members: List[StaffMemberOut]
    invites: List[InviteOut]
    listed: List[ListedOut] = []


class ListedRemoved(BaseModel):
    version: int = Field(description="The clinic profile's new version")


# Roles of the old list. The others get "other" with their own word, which has the least access.
OF_LISTED = {"Physiotherapist": "physiotherapist", "Doctor": "doctor", "Rehabilitation assistant": "therapy_assistant",
             "Receptionist": "front_desk"}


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
    left_out = {"trash_days", "staff"} - body.model_fields_set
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
    profiles, people = team.profiles(ctx.repo), scheduling.roster(ctx.repo)
    members = [_out(ctx, m, profiles.get(m["user_id"])) for m in people.active
               if m["user_id"] == ctx.user_id or ctx.can("staff.view")]
    order = {r: i for i, r in enumerate(repository.ROLES)}
    members.sort(key=lambda m: (order.get(m["role"], 9), m.get("full_name", "").lower()))
    if not ctx.can("staff.manage"):
        return {"members": members, "invites": []}
    return {"members": members, "invites": [_named(i) for i in people.waiting],
            "listed": [{**t, "full_name": t["name"], "designation_label": t.get("role") or "",
                        "designation": OF_LISTED.get(t.get("role"), "other")} for t in people.listed]}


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
    people = scheduling.roster(ctx.repo)
    if any(m["email"] == email for m in people.active):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "already_member",
                                                      "message": f"{email} is already in your clinic."})
    # Known by name only until now, or here before: they keep the id that their patients and appointments have
    before = next((t["id"] for t in people.listed if t["id"] == body.listed_id), "")
    if body.listed_id and not before:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This person is not on the list any more. Please open the page again.")
    before = before or next((p["staff_id"] for p in [*people.waiting, *ctx.repo.list_staff()]
                             if p["email"] == email and p.get("staff_id")), "")
    d = permissions.DESIGNATIONS[body.key]
    inv = repository.create_invite(ctx.clinic_id, ctx.repo.clinic_name(), email, d.role, ctx.user_id, designation=d.key,
                                   designation_title=body.designation_title.strip() if d.key == "other" else "",
                                   full_name=body.full_name.strip(), phone=body.phone.strip(), qualification=body.qualification.strip(),
                                   experience_years=body.experience_years, staff_id=before)
    ctx.audit("staff.invited", "invite", email, role=d.role, designation=d.key)
    return _named(inv)


@router.delete("/staff/listed/{listed_id}", response_model=ListedRemoved)
def remove_listed(listed_id: str, ctx: Context = Depends(staff_admin)):
    """Takes a name without access off the old staff list."""
    entry = next((t for t in scheduling.roster(ctx.repo).listed if t["id"] == listed_id), None)
    if entry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not on the list")
    try:
        version = ctx.repo.drop_listed(lambda t: scheduling.listed_id(t) != listed_id)
    except repository.StaleVersion as exc:
        raise stale(exc) from None
    ctx.audit("staff.unlisted", "clinic", ctx.clinic_id, name=entry["name"])
    return {"version": version}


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
    if body.qualification is not None:
        changes["qualification"] = body.qualification.strip()
    if body.experience_years is not None:
        changes["experience_years"] = body.experience_years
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
               description="Removes a colleague from this clinic: every device of theirs that has it open is signed out at once. "
               "Their account, and the other clinics they work in, stay as they are.")
def remove_member(user_id: str, ctx: Context = Depends(staff_admin), _recent: Context = Depends(require_recent_auth)):
    member = _target_member(ctx, user_id)
    by = ctx.member.get("full_name") or ctx.email
    repository.change_member(user_id, ctx.clinic_id, {"status": "removed", "removed_at": repository.now_iso(), "removed_by": ctx.user_id})
    count = sessions.revoke_all(user_id, "removed_from_clinic", clinic_id=ctx.clinic_id)
    ctx.audit("staff.removed", "user", user_id, email=member.get("email"), designation=permissions.title_of(member))
    ctx.audit("access.revoked", "user", user_id, sessions_signed_out=count)
    ctx.repo.log_access({"user_id": user_id, "name": member.get("full_name") or member.get("email", ""), "by": ctx.user_id, "by_name": by,
                         "note": f"Removed from the clinic. All access ended, {count} {'device' if count == 1 else 'devices'} signed out",
                         "reason": "", "changes": []})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- audit log ----------

@router.get("/audit", response_model=List[AuditEntry],
            description="Who viewed or changed what, newest first, for one month (YYYY-MM). Owner and admins only.")
def audit_log(month: str = Query(default="", pattern=r"^(\d{4}-\d{2})?$"), limit: int = Query(200, ge=1, le=1000),
              ctx: Context = Depends(require("audit.view"))):
    month = month or datetime.now(timezone.utc).strftime("%Y-%m")
    return ctx.repo.list_audit(month, limit)
