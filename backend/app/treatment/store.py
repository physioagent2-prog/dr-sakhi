"""Treatment plan storage, inside the patient's own partition of the clinic (so the per-clinic IAM role and
GuardedTable already keep clinics apart).

    CLINIC#<c>#PATIENT#<p>   TXPLAN#<plan>                     plan (current editable content, pointers)
                             TXV#<plan>#<0001>                 plan version snapshot (immutable)
                             TXC#<plan>#000#<time>#<id>        Treatment Assistant message
                             TXD#<plan>                        PDF document draft (doctor-edited)
                             TXF#<plan>#<time>                 record of each generated PDF
                             TXCARE#<plan>                     what the dashboard shows of an approved plan
    GSI1  CLINIC#<c>#TXPLAN / <updated_at>#<patient>#<plan>   list every plan in the clinic in one query
          CLINIC#<c>#TXCARE / <patient>#<plan>                list every approved plan without its long content

TXCARE is a copy of the plan's own `care` (weeks, sessions, fee, doctor, staff). Both are written in one transaction.
A plan id is the assessment it was made from ("a0001"); a later plan for the same assessment adds a number ("a0001-2").
Both are created with a conditional put, so a double click never makes two plans. The appointments of a plan are normal
appointments with its `plan_id` (repository.py). TXS#/TXSV# items are session plans of an older version, no longer used
here; billing still reads which of them were completed.
Every write of a plan checks the version the client loaded (optimistic locking).
"""

import hashlib
from datetime import datetime, timezone
from typing import List, Optional, Tuple

from boto3.dynamodb.conditions import Key

from ..repository import Conflict, StaleVersion, _clean, _from_dynamo, _to_dynamo, new_id, now_iso


def plan_id_for(assessment_session: int, number: int = 1) -> str:
    return f"a{assessment_session:04d}" + (f"-{number}" if number > 1 else "")


class TreatmentStore:
    def __init__(self, repo):
        self.r = repo
        self.t = repo.t
        self.p = repo.p

    def pk(self, patient_id: str) -> str:
        return f"{self.p}#PATIENT#{patient_id}"

    def _get(self, pk, sk, consistent=True):
        return _clean(self.t.get_item(Key={"PK": pk, "SK": sk}, ConsistentRead=consistent).get("Item"))

    def _put_new(self, item: dict) -> None:
        try:
            self.r._put(item, "attribute_not_exists(PK)")
        except Conflict:
            raise

    def _put_versioned(self, item: dict, expected: int) -> None:
        try:
            self.r._put(item, "version = :v", {":v": expected})
        except Conflict:
            raise StaleVersion() from None

    def _query(self, pk: str, prefix: str, forward=True, limit=None) -> List[dict]:
        kw = {"ScanIndexForward": forward}
        if limit:
            kw["Limit"] = limit
        items = self.t.query_partition("PK", pk, Key("SK").begins_with(prefix), **kw)
        return [_clean(i) for i in items]

    # ------------------------------------------------------------------ plans
    def get_plan(self, patient_id: str, plan_id: str) -> Optional[dict]:
        return self._get(self.pk(patient_id), f"TXPLAN#{plan_id}")

    def list_patient_plans(self, patient_id: str) -> List[dict]:
        return self._query(self.pk(patient_id), "TXPLAN#")

    def list_clinic_plans(self) -> List[dict]:
        items = self.t.query_partition("GSI1PK", f"{self.p}#TXPLAN", index="GSI1", ScanIndexForward=False)
        return [_clean(i) for i in items]

    def _plan_item(self, plan: dict) -> dict:
        return {"PK": self.pk(plan["patient_id"]), "SK": f"TXPLAN#{plan['id']}", "type": "treatment_plan_v2",
                "GSI1PK": f"{self.p}#TXPLAN", "GSI1SK": f"{plan['updated_at']}#{plan['patient_id']}#{plan['id']}",
                **plan}

    def create_plan(self, patient_id: str, assessment_session: int, user_id: str, number: int = 1) -> dict:
        now = now_iso()
        plan = {"id": plan_id_for(assessment_session, number), "patient_id": patient_id, "clinic_id": self.r.clinic_id,
                "assessment_session": assessment_session, "status": "empty", "content": None,
                "content_source": None, "current_version_no": 0, "approved_version_no": None,
                "last_generation": None, "doctor_instructions": "", "care": None,
                "created_by": user_id, "created_at": now, "updated_by": user_id, "updated_at": now, "version": 1}
        try:
            self._put_new(self._plan_item(plan))
        except Conflict:
            return self.get_plan(patient_id, plan["id"])
        return _from_dynamo(_to_dynamo(plan))

    def next_plan(self, plan: dict, expected: int, user_id: str) -> Tuple[dict, List[dict]]:
        """The plan as it will be saved, and the writes for it (with its copy for the dashboard)."""
        plan = {**plan, "updated_at": now_iso(), "updated_by": user_id, "version": expected + 1}
        ops = [self.r._put_op(self._plan_item(plan), "version = :v", {":v": expected})]
        if plan.get("care"):
            care = {**plan["care"], "patient_id": plan["patient_id"], "plan_id": plan["id"]}
            ops.append(self.r._put_op({"PK": self.pk(plan["patient_id"]), "SK": f"TXCARE#{plan['id']}", "type": "treatment_care",
                                       "GSI1PK": f"{self.p}#TXCARE", "GSI1SK": f"{plan['patient_id']}#{plan['id']}", **care}))
        return _from_dynamo(_to_dynamo(plan)), ops

    def list_care(self) -> List[dict]:
        return [_clean(i) for i in self.t.query_partition("GSI1PK", f"{self.p}#TXCARE", index="GSI1")]

    def save_plan(self, plan: dict, expected: int, user_id: str) -> dict:
        plan = {**plan, "updated_at": now_iso(), "updated_by": user_id, "version": expected + 1}
        self._put_versioned(self._plan_item(plan), expected)
        return _from_dynamo(_to_dynamo(plan))

    def plan_version(self, plan: dict, content: dict, source: str, status: str, user_id: str, note: str = "",
                     usage: Optional[dict] = None) -> Tuple[dict, dict]:
        """The next entry of the plan's history (never changed afterwards), and the item to store."""
        no = int(plan.get("current_version_no") or 0) + 1
        v = {"plan_id": plan["id"], "patient_id": plan["patient_id"], "no": no, "content": content,
             "source": source, "status": status, "note": note, "usage": usage,
             "content_hash": hashlib.sha256(repr(content).encode()).hexdigest()[:16],
             "created_by": user_id, "created_at": now_iso()}
        return v, {"PK": self.pk(plan["patient_id"]), "SK": f"TXV#{plan['id']}#{no:04d}", "type": "treatment_plan_version", **v}

    def list_plan_versions(self, patient_id: str, plan_id: str) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXV#{plan_id}#", forward=False)

    def get_plan_version(self, patient_id: str, plan_id: str, no: int) -> Optional[dict]:
        return self._get(self.pk(patient_id), f"TXV#{plan_id}#{no:04d}")

    def mark_version(self, patient_id: str, plan_id: str, no: int, status: str) -> None:
        self.t.update_item(Key={"PK": self.pk(patient_id), "SK": f"TXV#{plan_id}#{no:04d}"},
                           UpdateExpression="SET #s = :s", ExpressionAttributeNames={"#s": "status"},
                           ExpressionAttributeValues={":s": status}, ConditionExpression="attribute_exists(PK)")

    # ------------------------------------------------------------------ chat
    def add_chat(self, patient_id: str, plan_id: str, msg: dict) -> dict:
        # To the microsecond: a question and its answer are saved in the same second and are listed by this time
        m = {"id": new_id()[:12], "created_at": datetime.now(timezone.utc).isoformat(timespec="microseconds"), **msg}
        self._put_new({"PK": self.pk(patient_id), "SK": f"TXC#{plan_id}#000#{m['created_at']}#{m['id']}",
                       "type": "treatment_chat", "plan_id": plan_id, **m})
        return m

    def list_chat(self, patient_id: str, plan_id: str) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXC#{plan_id}#000#")

    def update_chat(self, patient_id: str, plan_id: str, msg: dict, changes: dict,
                    expect_status: str = "pending") -> None:
        names = {f"#k{i}": k for i, k in enumerate(changes)}
        values = {f":v{i}": v for i, v in enumerate(changes.values())}
        values[":expect"] = expect_status
        try:
            self.t.update_item(
                Key={"PK": self.pk(patient_id), "SK": f"TXC#{plan_id}#000#{msg['created_at']}#{msg['id']}"},
                UpdateExpression="SET " + ", ".join(f"#k{i} = :v{i}" for i in range(len(changes))),
                ConditionExpression="proposal_status = :expect",
                ExpressionAttributeNames=names, ExpressionAttributeValues=_to_dynamo(values))
        except Exception as exc:  # noqa: BLE001
            if "ConditionalCheckFailed" in str(exc):
                raise Conflict() from None
            raise

    # ------------------------------------------------------------------ document + pdf records
    def get_document(self, patient_id: str, plan_id: str) -> Optional[dict]:
        return self._get(self.pk(patient_id), f"TXD#{plan_id}")

    def save_document(self, patient_id: str, plan_id: str, doc: dict, expected: Optional[int], user_id: str) -> dict:
        rec = {"plan_id": plan_id, "patient_id": patient_id, **doc, "updated_at": now_iso(), "updated_by": user_id,
               "version": (expected or 0) + 1}
        item = {"PK": self.pk(patient_id), "SK": f"TXD#{plan_id}", "type": "treatment_document", **rec}
        if expected:
            self._put_versioned(item, expected)
        else:
            try:
                self._put_new(item)
            except Conflict:
                raise StaleVersion() from None
        return _from_dynamo(_to_dynamo(rec))

    def add_pdf_record(self, patient_id: str, plan_id: str, rec: dict) -> dict:
        r = {"plan_id": plan_id, "created_at": now_iso(), **rec}
        self._put_new({"PK": self.pk(patient_id), "SK": f"TXF#{plan_id}#{r['created_at']}#{new_id()[:6]}",
                       "type": "treatment_pdf", **r})
        return r

    def list_pdf_records(self, patient_id: str, plan_id: str) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXF#{plan_id}#", forward=False)
