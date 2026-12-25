"""What the clinic made in the designer, in its own partition (CLINIC#<clinic>#DOCS): designs (T#), which one each document uses
(ACTIVE), earlier versions (H#), branding, stamp, second logo, signatures and the pictures and videos of exercises. Only settings:
no PDF is kept here."""

import json
import zlib
from typing import Dict, List, Optional, Sequence

from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import Binary
from botocore.exceptions import ClientError

from ..repository import StaleVersion, new_id, now_iso
from . import templates
from .catalog import KINDS, complete
from .model import Branding
from .plans import plain_name

MAX_TEMPLATES, MAX_HISTORY, MAX_MEDIA = 20, 30, 150


class NotFound(ValueError):
    pass


class TooMany(ValueError):
    pass


def _pack(design: dict) -> Binary:
    return Binary(zlib.compress(json.dumps(design, separators=(",", ":")).encode(), 9))


def _unpack(value) -> dict:
    return json.loads(zlib.decompress(bytes(value)))


class DocumentStore:
    def __init__(self, repo):
        self.r, self.t, self.pk = repo, repo.t, f"{repo.p}#DOCS"

    def _get(self, sk: str) -> dict:
        return self.t.get_item(Key={"PK": self.pk, "SK": sk}, ConsistentRead=True).get("Item") or {}

    def _list(self, prefix: str, fields: Optional[Sequence[str]] = None) -> List[dict]:
        return self.t.query_partition(
            "PK",
            self.pk,
            Key("SK").begins_with(prefix),
            **(
                {
                    "ProjectionExpression": ", ".join(f"#f{n}" for n in range(len(fields))),
                    "ExpressionAttributeNames": {f"#f{n}": f for n, f in enumerate(fields)},
                }
                if fields
                else {}
            ),
        )

    def _put(self, sk: str, kind: str, record: dict, expected: Optional[int] = None) -> None:
        """`expected`: None = whatever is there, 0 = nothing yet, n = version n."""
        item = {"PK": self.pk, "SK": sk, "type": kind, **record}
        how: dict = {}
        if expected is not None:
            how = (
                {"ConditionExpression": "version = :v", "ExpressionAttributeValues": {":v": expected}}
                if expected
                else {"ConditionExpression": "attribute_not_exists(PK)"}
            )
        try:
            self.t.put_item(Item=item, **how)
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                raise StaleVersion() from None
            raise

    def _delete(self, sk: str) -> None:
        self.t.delete_item(Key={"PK": self.pk, "SK": sk})

    # ---------- designs ----------

    def active(self) -> Dict[str, str]:
        found = self._get("ACTIVE")
        return {kind: str(found.get(kind) or "standard") for kind in KINDS}

    def set_active(self, kind: str, template: str, user_id: str) -> None:
        self.template(kind, template)
        now = {**self.active(), kind: template}
        self._put("ACTIVE", "document_active", {**now, "updated_at": now_iso(), "updated_by": user_id})

    def template(self, kind: str, template: str) -> dict:
        if template in templates.TEMPLATES:
            name, about, _ = templates.TEMPLATES[template]
            return {"id": template, "name": name, "about": about, "own": False, "version": 0, "design": templates.design(kind, template)}
        found = self._get(f"T#{kind}#{template}")
        if not found:
            raise NotFound("This template was deleted. Choose another one.")
        return {**_about(found), "design": complete(kind, _unpack(found["design"]))}

    def templates(self, kind: str) -> List[dict]:
        own = [
            _about(i)
            for i in self._list(
                f"T#{kind}#", ("SK", "id", "name", "base", "version", "created_at", "created_by", "updated_at", "updated_by")
            )
        ]
        return [
            *(
                {"id": key, "name": name, "about": about, "own": False, "version": 0}
                for key, (name, about, _) in templates.TEMPLATES.items()
            ),
            *sorted(own, key=lambda t: t["created_at"]),
        ]

    def create(self, kind: str, name: str, design: dict, base: str, user_id: str) -> dict:
        if sum(t["own"] for t in self.templates(kind)) >= MAX_TEMPLATES:
            raise TooMany(f"You have {MAX_TEMPLATES} templates of your own for this document. Delete one you don't use first.")
        now = now_iso()
        record = {
            "id": new_id()[:12],
            "name": name,
            "base": base,
            "design": _pack(design),
            "version": 1,
            "created_at": now,
            "created_by": user_id,
            "updated_at": now,
            "updated_by": user_id,
        }
        self._put(f"T#{kind}#{record['id']}", "document_template", record, 0)
        return {**_about(record), "design": design}

    def save(self, kind: str, template: str, changes: dict, expected: int, user_id: str) -> dict:
        """The version before goes to the history, unless only the name changed."""
        old = self._get(f"T#{kind}#{template}")
        if not old:
            raise NotFound("This template was deleted. Use Save as New Template to keep your changes.")
        record = {k: v for k, v in old.items() if k not in ("PK", "SK", "type")}
        before = _unpack(old["design"])
        design = changes.get("design") or before
        record.update(
            {
                "name": changes.get("name") or old["name"],
                "design": _pack(design),
                "version": int(old["version"]) + 1,
                "updated_at": now_iso(),
                "updated_by": user_id,
            }
        )
        self._put(f"T#{kind}#{template}", "document_template", record, expected)
        if design != before:
            self._remember(kind, old)
        return {**_about(record), "design": complete(kind, design)}

    def delete(self, kind: str, template: str, user_id: str) -> None:
        old = self._get(f"T#{kind}#{template}")
        if not old:
            raise NotFound("This template was deleted already.")
        if self.active()[kind] == template:
            self.set_active(kind, "standard", user_id)
        self._remember(kind, old)  # so it can be brought back
        self._delete(f"T#{kind}#{template}")

    # ---------- history ----------

    def _remember(self, kind: str, old: dict) -> None:
        at = str(old["updated_at"])
        self._put(
            f"H#{kind}#{at}#{old['id']}#{int(old['version'])}",
            "document_history",
            {
                "id": f"{at}#{old['id']}#{int(old['version'])}",
                "template": old["id"],
                "name": old["name"],
                "design": old["design"],
                "version": old["version"],
                "updated_at": at,
                "updated_by": old["updated_by"],
            },
        )
        kept = sorted(i["SK"] for i in self._list(f"H#{kind}#", ("SK",)))
        for sk in kept[:-MAX_HISTORY]:
            self._delete(sk)

    def history(self, kind: str) -> List[dict]:
        rows = self._list(f"H#{kind}#", ("SK", "id", "template", "name", "version", "updated_at", "updated_by"))
        return sorted(
            ({k: int(v) if k == "version" else v for k, v in r.items() if k != "SK"} for r in rows),
            key=lambda r: (r["updated_at"], r["version"]),
            reverse=True,
        )

    def version(self, kind: str, version: str) -> dict:
        found = self._get(f"H#{kind}#{version}")
        if not found:
            raise NotFound("This version is no longer kept.")
        return {
            **{k: found[k] for k in ("id", "template", "name", "updated_at", "updated_by")},
            "design": complete(kind, _unpack(found["design"])),
        }

    def restore(self, kind: str, version: str, user_id: str) -> dict:
        """The earlier design becomes the template's design again. A deleted template comes back under its name."""
        old = self.version(kind, version)
        now = self._get(f"T#{kind}#{old['template']}")
        if now:
            return self.save(kind, old["template"], {"design": old["design"]}, int(now["version"]), user_id)
        return self.create(kind, old["name"], old["design"], "standard", user_id)

    # ---------- branding ----------

    def branding(self) -> dict:
        found = self._get("BRANDING")
        known = {k: found[k] for k in Branding.model_fields if k in found}
        return {**Branding.model_validate(known).model_dump(), "version": int(found.get("version") or 0)}

    def save_branding(self, data: dict, expected: int, user_id: str) -> dict:
        self._put(
            "BRANDING", "document_branding", {**data, "version": expected + 1, "updated_at": now_iso(), "updated_by": user_id}, expected
        )
        return self.branding()

    def apply_branding(self, user_id: str) -> int:
        """Every design takes colours, letters, header and footer from Branding again. What stands where is not touched. A ready-made
        template with its own look is copied first."""
        active, changed = self.active(), 0
        clear = {
            "primary": "",
            "secondary": "",
            "accent": "",
            "text": "",
            "heading_font": "",
            "body_font": "",
            "header": None,
            "footer": None,
        }
        for kind in KINDS:
            for t in self.templates(kind):
                if not t["own"] and (t["id"] != active[kind] or t["id"] == "standard"):
                    continue
                full = self.template(kind, t["id"])
                design = full["design"]
                if all(design["look"][k] == v for k, v in clear.items()):
                    continue
                design = {**design, "look": {**design["look"], **clear}}
                if t["own"]:
                    self.save(kind, t["id"], {"design": design}, t["version"], user_id)
                else:
                    made = self.create(kind, f"{t['name']} in our branding", design, t["id"], user_id)
                    self.set_active(kind, made["id"], user_id)
                changed += 1
        return changed

    # ---------- pictures, signatures, exercises ----------

    def picture(self, name: str) -> Optional[bytes]:
        found = self._get(f"PICTURE#{name}")
        return bytes(found["image"]) if found else None

    def save_picture(self, name: str, image: Optional[bytes], user_id: str) -> None:
        if image is None:
            self._delete(f"PICTURE#{name}")
        else:
            self._put(f"PICTURE#{name}", "document_picture", {"image": Binary(image), "updated_at": now_iso(), "updated_by": user_id})

    def signature(self, user_id: str) -> Optional[dict]:
        found = self._get(f"SIGNATURE#{user_id}")
        return {"image": bytes(found["image"]), "bills": bool(found["bills"])} if found else None

    def save_signature(self, user_id: str, image: Optional[bytes], bills: bool = False) -> None:
        if image is None:
            self._delete(f"SIGNATURE#{user_id}")
        else:
            self._put(f"SIGNATURE#{user_id}", "signature", {"image": Binary(image), "bills": bills, "updated_at": now_iso()})

    def media(self) -> List[dict]:
        rows = self._list("MEDIA#", ("SK", "name", "video", "has_image"))
        return sorted(
            ({"id": r["SK"][6:], "name": r["name"], "video": r["video"], "has_image": bool(r["has_image"])} for r in rows),
            key=lambda r: r["name"].lower(),
        )

    def one_media(self, slug: str) -> Optional[dict]:
        """The picture has a record of its own, so that the list stays quick and cheap to read."""
        found = self._get(f"MEDIA#{slug}")
        return (
            {"name": found["name"], "video": found["video"], "image": self.picture(f"exercise-{slug}") if found["has_image"] else None}
            if found
            else None
        )

    def save_media(self, name: str, video: str, image: Optional[bytes], keep_image: bool, user_id: str) -> str:
        slug = plain_name(name)[:100]
        old = self._get(f"MEDIA#{slug}")
        if not old and len(self.media()) >= MAX_MEDIA:
            raise TooMany(f"There is room for {MAX_MEDIA} exercises. Delete one you don't use first.")
        self._put(
            f"MEDIA#{slug}",
            "exercise_media",
            {
                "name": name,
                "video": video,
                "updated_at": now_iso(),
                "updated_by": user_id,
                "has_image": bool(image) or bool(keep_image and old and old["has_image"]),
            },
        )
        if image or not keep_image:
            self.save_picture(f"exercise-{slug}", image, user_id)
        return slug

    def delete_media(self, slug: str) -> None:
        self._delete(f"MEDIA#{slug}")
        self._delete(f"PICTURE#exercise-{slug}")

    # ---------- printing ----------

    def for_printing(self, kind: str, owner: str, doctor: str, exercises: Sequence[str], design: Optional[dict] = None) -> dict:
        """What a PDF of this kind needs besides the letterhead. `design`: one that isn't saved yet, for the preview."""
        if design is None:
            try:
                design = self.template(kind, self.active()[kind])["design"]
            except NotFound:
                design = templates.design(kind, "standard")
        branding = self.branding()
        shown = [s["opts"] for s in design["sections"] if s["on"]]
        out = {
            "design": design,
            "branding": branding,
            "tagline": branding["tagline"],
            "media": {},
            "stamp": None,
            "bill_signature": None,
            "doctor_signature": None,
        }
        if any(o.get("stamp") for o in shown):
            out["stamp"] = self.picture("stamp")
        if any(o.get("signature") for o in shown):
            if kind in ("invoice", "receipt"):
                saved = self.signature(owner) if owner else None
                out["bill_signature"] = saved["image"] if saved and saved["bills"] else None
            elif doctor:
                out["doctor_signature"] = (self.signature(doctor) or {}).get("image")
        if any(o.get("pictures") or o.get("videos") for o in shown):
            out["media"] = {n: m for n in {plain_name(e)[:100] for e in exercises} if n and (m := self.one_media(n))}
        if branding["use_alt_logo"] and (other := self.picture("alt_logo")):
            out.update(alt_logo=True, other_logo=other)
        return out


def _about(record: dict) -> dict:
    return {
        "id": record["id"],
        "name": record["name"],
        "about": "",
        "own": True,
        "base": record.get("base") or "standard",
        "version": int(record["version"]),
        "created_at": record["created_at"],
        "created_by": record["created_by"],
        "updated_at": record["updated_at"],
        "updated_by": record["updated_by"],
    }
