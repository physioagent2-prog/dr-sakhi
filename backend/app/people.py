"""Colleagues seen from the server: who may do what, to choose who gets a notice or a question."""

from typing import Dict, List, Optional

from . import permissions, scheduling, team
from .security import Context


def as_member(ctx: Context, member: dict) -> Context:
    """What `member` may do and see, checked the same way as for their own requests."""
    return Context(
        user_id=member["user_id"],
        email=member["email"],
        clinic_id=ctx.clinic_id,
        role=member["role"],
        session_id="",
        auth_ts=0,
        member=member,
        allowed=permissions.granted(member),
    )


def active(ctx: Context) -> List[Context]:
    return [as_member(ctx, m) for m in ctx.repo.list_staff() if m.get("status", "active") == "active"]


def one(ctx: Context, user_id: str) -> Optional[Context]:
    return next((c for c in active(ctx) if c.user_id == user_id), None)


def with_permission(ctx: Context, *keys: str) -> List[str]:
    return [c.user_id for c in active(ctx) if c.can(*keys)]


def user_of(ctx: Context, staff_id: str) -> str:
    """The account of someone who takes appointments. "" when they have none."""
    return next((c.user_id for c in active(ctx) if c.staff_id == staff_id), "") if staff_id else ""


def cards(repo) -> Dict[str, dict]:
    """Everyone who treats or works here, by staff id, with their photo."""
    photos = team.profiles(repo)
    return {m["id"]: {**m, "photo": photos.get(m["user_id"], {}).get("photo", "")} for m in scheduling.members(repo)}
