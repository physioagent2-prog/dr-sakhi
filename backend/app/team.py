"""What a member of the clinic keeps about themselves: contact details, date of birth and a photo.

    CLINIC#<c>#STAFFPROFILE / <user_id>    the details, and the id of the photo
    CLINIC#<c>#STAFFPHOTO   / <user_id>    the picture, kept apart so that lists stay small

The name, the designation and the permissions are on the membership (repository.py), so a profile can never change them.
"""

from datetime import date
from typing import Dict, List, Optional

from boto3.dynamodb.types import Binary

from .billing.calc import today_ist
from .repository import new_id, now_iso

REQUIRED = {"full_name": "Full name", "phone": "Mobile number", "date_of_birth": "Date of birth", "address": "Address"}
SINCE = "2026-12-25T19:30"      # staff profiles went live: whoever joined before is told about them once (js/profile-notice.js)


def missing(profile: dict) -> List[str]:
    return [label for k, label in REQUIRED.items() if not profile.get(k)]


def age(born: Optional[str]) -> Optional[int]:
    if not born:
        return None
    d, today = date.fromisoformat(born), today_ist()
    return today.year - d.year - ((today.month, today.day) < (d.month, d.day))


def _key(repo, user_id: str, what: str = "PROFILE") -> dict:
    return {"PK": f"{repo.p}#STAFF{what}", "SK": user_id}


def profile(repo, user_id: str) -> dict:
    return repo.t.get_item(Key=_key(repo, user_id), ConsistentRead=True).get("Item") or {}


def profiles(repo) -> Dict[str, dict]:
    """By user id."""
    return {i["SK"]: i for i in repo.t.query_partition("PK", f"{repo.p}#STAFFPROFILE")}


def _save(repo, user_id: str, changes: dict) -> None:
    changes = {"type": "staff_profile", **changes, "updated_at": now_iso()}
    repo.t.update_item(Key=_key(repo, user_id), UpdateExpression="SET " + ", ".join(f"#k{i} = :v{i}" for i in range(len(changes))),
                       ExpressionAttributeNames={f"#k{i}": k for i, k in enumerate(changes)},
                       ExpressionAttributeValues={f":v{i}": v for i, v in enumerate(changes.values())})


def save_profile(repo, user_id: str, data: dict) -> None:
    _save(repo, user_id, data)


def save_photo(repo, user_id: str, image: Optional[bytes]) -> None:
    if image is None:
        repo.t.delete_item(Key=_key(repo, user_id, "PHOTO"))
    else:
        repo.t.put_item(Item={**_key(repo, user_id, "PHOTO"), "type": "staff_photo", "image": Binary(image), "updated_at": now_iso()})
    _save(repo, user_id, {"photo": new_id()[:10] if image else ""})


def photo(repo, user_id: str) -> Optional[bytes]:
    item = repo.t.get_item(Key=_key(repo, user_id, "PHOTO")).get("Item")
    return bytes(item["image"]) if item else None
