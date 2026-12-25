"""The bell in the header. Every member reads only their own.

GET  /api/notifications/summary    how many are new, asked once a minute
GET  /api/notifications            the latest ones
POST /api/notifications/seen       everything up to this one was on the screen
"""

from typing import List

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from .. import notices
from ..security import Context, get_context

router = APIRouter()


class Seen(BaseModel):
    last: str = Field(min_length=20, max_length=40, pattern="^[0-9a-f]+$")


@router.get("/summary")
def summary(ctx: Context = Depends(get_context)) -> dict:
    return {"unread": notices.unread(ctx.repo, ctx.user_id)}


@router.get("")
def read(ctx: Context = Depends(get_context)) -> List[dict]:
    """Without the ones about patients they can no longer open."""
    found = notices.listed(ctx.repo, ctx.user_id)
    mine = ctx.my_patients() if any(n.get("patient_id") for n in found) else None
    return [n for n in found if not n.get("patient_id") or mine is None or n["patient_id"] in mine]


@router.post("/seen")
def seen(body: Seen, ctx: Context = Depends(get_context)) -> dict:
    notices.mark_seen(ctx.repo, ctx.user_id, body.last)
    return {"unread": notices.unread(ctx.repo, ctx.user_id)}
