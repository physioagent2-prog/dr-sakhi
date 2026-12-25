"""The bell: what happened that one person should know. One place for staff and doctors alike.

    CLINIC#<c>#NOTICE#<user_id>   <id>       one notice, deleted by DynamoDB after KEEP_DAYS
    CLINIC#<c>#NOTICESTATE        <user_id>  how many are new, so that asking every minute costs one tiny read

Sending never breaks what the user was doing: a failure is only logged.
"""

import logging
import time
from typing import Iterable, List, Optional

from .records import new_rid
from .repository import _clean, _to_dynamo, now_iso

logger = logging.getLogger("drsakhi.notices")
KEEP_DAYS = 180
SHOWN = 80


def _state(repo, user_id: str) -> dict:
    return {"PK": f"{repo.p}#NOTICESTATE", "SK": user_id}


def send(
    ctx, to: Iterable[Optional[str]], kind: str, title: str, text: str = "", patient_id: str = "", target: str = "", urgent: bool = False
) -> None:
    """To every user in `to`, but never to the one who did it. `target` is the id of the note, update, ... behind it."""
    for uid in {u for u in to if u and u != ctx.user_id}:
        try:
            item = {
                "PK": f"{ctx.repo.p}#NOTICE#{uid}",
                "SK": new_rid(),
                "type": "notice",
                "kind": kind,
                "title": title,
                "text": text[:300],
                "patient_id": patient_id,
                "target": target,
                "urgent": urgent,
                "by_name": ctx.member.get("full_name") or "",
                "at": now_iso(),
                "expires_at": int(time.time()) + KEEP_DAYS * 86400,
            }
            ctx.repo.t.put_item(Item=_to_dynamo(item))
            ctx.repo.t.update_item(Key=_state(ctx.repo, uid), UpdateExpression="ADD unread :one", ExpressionAttributeValues={":one": 1})
        except Exception:  # noqa: BLE001
            logger.exception("notice %s failed", kind)


def unread(repo, user_id: str) -> int:
    return int((repo.t.get_item(Key=_state(repo, user_id)).get("Item") or {}).get("unread") or 0)


def listed(repo, user_id: str) -> List[dict]:
    """The latest, newest first, each with `new` when it came after the last look."""
    seen = (repo.t.get_item(Key=_state(repo, user_id)).get("Item") or {}).get("seen", "")
    items = repo.t.query_partition("PK", f"{repo.p}#NOTICE#{user_id}", ScanIndexForward=False, Limit=SHOWN)[:SHOWN]
    now = time.time()
    return [{**_clean(i), "id": i["SK"], "new": i["SK"] > seen} for i in items if int(i["expires_at"]) > now]


def mark_seen(repo, user_id: str, last: str) -> None:
    """Everything up to the notice `last` was on the screen."""
    later = [i for i in listed(repo, user_id) if i["id"] > last]
    repo.t.update_item(
        Key=_state(repo, user_id), UpdateExpression="SET unread = :n, seen = :s", ExpressionAttributeValues={":n": len(later), ":s": last}
    )
