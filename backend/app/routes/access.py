"""More > Staff Access & Permissions: who may open and do what.

GET  /api/access/catalogue             every permission in its group, and the usual ones of each designation
GET  /api/access/staff                 the team, with how much is switched on for each
GET  /api/access/staff/{id}            one person's switches
PUT  /api/access/staff/{id}            save the switches (password confirmed recently)
POST /api/access/staff/{id}/reset      back to the usual access of the designation
GET  /api/access/history               who changed what, for whom, and when

The owner can change everyone. Somebody with `access.manage` can change colleagues who have no more access than they have,
and only the switches they have themselves. Nobody changes their own. Nobody is signed out: the server reads the switches for
every request, so a change works at once (security.get_context).
"""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from .. import permissions, repository, team
from ..security import Context, require, require_any, require_recent_auth
from .patients import stale

router = APIRouter()
manager = require("access.manage")


class AccessIn(BaseModel):
    on: List[str] = Field(max_length=200, description="Every permission that is switched on")
    version: int = Field(ge=0, description="The version that was loaded. If someone saved in between, 409 stale_version.")
    reason: str = Field(default="", max_length=200)


class ResetIn(BaseModel):
    version: int = Field(ge=0)
    reason: str = Field(default="", max_length=200)


class MemberAccess(BaseModel):
    user_id: str
    full_name: str = ""
    email: str = ""
    photo: str = ""
    designation: str = ""
    designation_label: str = ""
    owner: bool = False
    you: bool = False
    can_change: bool = False
    custom: bool = Field(default=False, description="Differs from the usual access of the designation")
    enabled: int = 0
    total: int = len(permissions.ALL)
    status: str = Field(default="", description="full, default, custom or none")
    updated_at: str = ""
    updated_by: str = ""
    version: int = 0


class MemberAccessDetail(MemberAccess):
    on: List[str] = []
    defaults: List[str] = []
    locked: List[str] = Field(default=[], description="Switches the caller can't change, because they don't have them")


def _row(ctx: Context, m: dict, profile: Optional[dict] = None) -> dict:
    d = permissions.designation_of(m)
    on = permissions.granted(m)
    custom = bool(d) and on != d.defaults
    return {"user_id": m["user_id"], "full_name": m.get("full_name", ""), "email": m.get("email", ""),
            "photo": (profile or {}).get("photo", ""),
            "designation": d.key if d else "owner", "designation_label": permissions.title_of(m), "owner": d is None,
            "you": m["user_id"] == ctx.user_id, "can_change": _may_change(ctx, m), "custom": custom, "enabled": len(on),
            "status": "full" if d is None else "none" if not on else "custom" if custom else "default",
            "updated_at": m.get("access_updated_at", ""), "updated_by": m.get("access_updated_by", ""),
            "version": int(m.get("access_version") or 0)}


def _detail(ctx: Context, m: dict) -> dict:
    d = permissions.designation_of(m)
    return {**_row(ctx, m, team.profile(ctx.repo, m["user_id"])), "on": sorted(permissions.granted(m)),
            "defaults": sorted(d.defaults if d else permissions.ALL),
            "locked": [] if ctx.is_owner else sorted(permissions.ALL - _can_give(ctx))}


def _can_give(ctx: Context) -> frozenset:
    """Only the owner decides who manages access."""
    return permissions.ALL if ctx.is_owner else ctx.allowed - {"access.manage"}


def _may_change(ctx: Context, m: dict) -> bool:
    if m["role"] == "owner" or m["user_id"] == ctx.user_id or not ctx.can("access.manage"):
        return False
    return ctx.is_owner or (m["role"] != "admin" and "access.manage" not in permissions.granted(m))


def _member(ctx: Context, user_id: str) -> dict:
    m = repository.get_membership(user_id, ctx.clinic_id)
    if m is None or m.get("status", "active") != "active":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team member not found")
    return m


def _changeable(ctx: Context, user_id: str) -> dict:
    m = _member(ctx, user_id)
    if not _may_change(ctx, m):
        raise HTTPException(status.HTTP_403_FORBIDDEN, {
            "code": "forbidden_role",
            "message": "You can't change your own access." if user_id == ctx.user_id else
                       "The clinic owner always has full access." if m["role"] == "owner" else
                       "Only the clinic owner can change this person's access."})
    return m


def save(ctx: Context, member: dict, changes: dict, expected: Optional[int] = None, reason: str = "", note: str = "") -> dict:
    """Saves new access and writes down each switch that changed. Also used for a new designation (routes/clinic.py)."""
    before = permissions.granted(member)
    now = repository.now_iso()
    version = int(member.get("access_version") or 0)
    try:
        saved = repository.change_member(member["user_id"], ctx.clinic_id, {
            **changes, "access_version": version + 1, "access_updated_at": now,
            "access_updated_by": ctx.member.get("full_name") or ctx.email}, expected=version if expected is None else expected)
    except repository.StaleVersion as exc:
        cur = exc.current or {}
        raise stale(repository.StaleVersion({"version": int(cur.get("access_version") or 0)})) from None
    after = permissions.granted(saved)
    changed = [{"permission": k, "label": permissions.PERMISSIONS[k].label, "old": k in before, "new": k in after}
               for k in permissions.PERMISSIONS if (k in before) != (k in after)]
    ctx.repo.log_access({"user_id": member["user_id"], "name": saved.get("full_name") or saved.get("email", ""),
                         "by": ctx.user_id, "by_name": ctx.member.get("full_name") or ctx.email,
                         "note": note, "reason": reason.strip(), "changes": changed})
    ctx.audit("access.changed", "user", member["user_id"], count=len(changed))
    return saved


# ---------- routes ----------

@router.get("/catalogue")
def catalogue(ctx: Context = Depends(require("staff.view"))):
    return {
        "groups": [{"key": g.key, "title": g.title, "icon": g.icon, "items": [
            {"key": p.key, "label": p.label, "help": p.help, "requires": list(p.requires), "sensitive": p.sensitive}
            for p in g.items]} for g in permissions.GROUPS],
        "designations": [{"key": d.key, "label": d.label, "defaults": sorted(d.defaults),
                          "owner_only": d.key == "clinic_admin"} for d in permissions.DESIGNATIONS.values()],
    }


@router.get("/staff", response_model=List[MemberAccess])
def list_access(ctx: Context = Depends(require_any("access.manage", "access.history"))):
    photos = team.profiles(ctx.repo)
    rows = [_row(ctx, m, photos.get(m["user_id"])) for m in ctx.repo.list_staff() if m.get("status", "active") == "active"]
    return sorted(rows, key=lambda r: (not r["owner"], r["full_name"].lower()))


@router.get("/staff/{user_id}", response_model=MemberAccessDetail)
def read_access(user_id: str, ctx: Context = Depends(manager)):
    return _detail(ctx, _member(ctx, user_id))


@router.put("/staff/{user_id}", response_model=MemberAccessDetail)
def save_access(user_id: str, body: AccessIn, ctx: Context = Depends(manager), _recent: Context = Depends(require_recent_auth)):
    member = _changeable(ctx, user_id)
    unknown = set(body.on) - permissions.ALL
    if unknown:
        raise HTTPException(422, f"Unknown permission: {sorted(unknown)[0]}")
    # What the caller can't give or take stays as it is, whatever was sent
    mine = _can_give(ctx)
    before = permissions.granted(member)
    on = permissions.working({k for k in body.on if k in mine} | (before - mine))
    d = permissions.designation_of(member)
    saved = save(ctx, member, {"overrides": permissions.overrides_for(d.key, on)}, body.version, body.reason)
    return _detail(ctx, saved)


@router.post("/staff/{user_id}/reset", response_model=MemberAccessDetail)
def reset_access(user_id: str, body: ResetIn, ctx: Context = Depends(manager), _recent: Context = Depends(require_recent_auth)):
    member = _changeable(ctx, user_id)
    mine = _can_give(ctx)
    d = permissions.designation_of(member)
    on = permissions.working((d.defaults & mine) | (permissions.granted(member) - mine))
    saved = save(ctx, member, {"overrides": permissions.overrides_for(d.key, on)}, body.version, body.reason,
                 note=f"Back to the usual access of {d.label}")
    return _detail(ctx, saved)


@router.get("/history")
def history(user_id: str = Query(default="", max_length=64), ctx: Context = Depends(require_any("access.history", "access.manage"))):
    rows = ctx.repo.list_access_log()
    return [{k: r.get(k) for k in ("at", "user_id", "name", "by", "by_name", "note", "reason", "changes")}
            for r in rows if not user_id or r["user_id"] == user_id]
