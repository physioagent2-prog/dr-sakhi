"""Small records that belong to a patient, or only to the clinic, and are also listed for the whole clinic:

    recovery    what a staff member writes after a session (recovery.py)
    note        a doctor's observation, question or instruction, with the answers (notes.py)
    feedback    what a patient thinks of the treatment (feedback.py)

    CLINIC#<c>#PATIENT#<p>   RECOVERY#<appointment> | NOTE#<id> | FEEDBACK#<request>
    CLINIC#<c>#NOTES         <id>                          a note that is not about a patient
    GSI1  CLINIC#<c>#RECOVERY | #NOTE | #FEEDBACK / <id>    ids sort by time

A patient with any of them is never put in the trash with a cancelled appointment (ClinicRepo._patient_has_other_records).
"""

import secrets
from datetime import datetime, timedelta, timezone
from typing import Callable, List, Optional

from boto3.dynamodb.conditions import Key

from .billing.calc import today_ist
from .repository import Conflict, _clean, now_iso


def new_rid() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f") + secrets.token_hex(4)


class Records:
    def __init__(self, repo, kind: str):
        self.r, self.t, self.kind, self.prefix = repo, repo.t, kind, kind.upper()
        self.pk = f"{repo.p}#{self.prefix}"

    def _keys(self, rec: dict) -> dict:
        sk = rec.get("unique") or rec["id"]
        key = (
            {"PK": self.r._patient_pk(rec["patient_id"]), "SK": f"{self.prefix}#{sk}"}
            if rec.get("patient_id")
            else {"PK": f"{self.pk}S", "SK": sk}
        )
        return {**key, "GSI1PK": self.pk, "GSI1SK": rec["id"], "type": self.kind}

    def add(self, data: dict) -> dict:
        """`unique` in the data makes a second one for the same thing impossible (Conflict)."""
        now = now_iso()
        rec = {
            **data,
            "id": new_rid(),
            "clinic_id": self.r.clinic_id,
            "created_at": now,
            "updated_at": now,
            "day": today_ist().isoformat(),
            "version": 1,
        }
        self.r._put({**self._keys(rec), **rec}, "attribute_not_exists(PK)")
        return rec

    def recent(self, days: int) -> List[dict]:
        """Of the whole clinic, newest first."""
        since = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y%m%d")
        return [
            _clean(i) for i in self.t.query_partition("GSI1PK", self.pk, Key("GSI1SK").gte(since), index="GSI1", ScanIndexForward=False)
        ]

    def of_patient(self, patient_id: str) -> List[dict]:
        """Oldest first."""
        items = self.t.query_partition("PK", self.r._patient_pk(patient_id), Key("SK").begins_with(f"{self.prefix}#"), ConsistentRead=True)
        return sorted((_clean(i) for i in items), key=lambda r: r["id"])

    def get(self, rid: str) -> Optional[dict]:
        found = self.t.query_partition("GSI1PK", self.pk, Key("GSI1SK").eq(rid), index="GSI1") if rid.isalnum() else []
        if not found:
            return None
        return _clean(self.t.get_item(Key={"PK": found[0]["PK"], "SK": found[0]["SK"]}, ConsistentRead=True).get("Item"))

    def edit(self, rid: str, change: Callable[[dict], Optional[dict]]) -> Optional[dict]:
        """Saves what `change` makes of the newest version (None = leave it). Two people at once both get through, one after
        the other, so nobody's words are lost."""
        for _ in range(8):
            rec = self.get(rid)
            new = change(dict(rec)) if rec else None
            if new is None:
                return rec
            new.update(version=rec["version"] + 1, updated_at=now_iso())
            try:
                self.r._put({**self._keys(new), **new}, "version = :v", {":v": rec["version"]})
                return new
            except Conflict:
                continue
        raise Conflict()
