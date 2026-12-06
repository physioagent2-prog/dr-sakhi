"""Treatment plan storage, inside the patient's own partition of the clinic (so the per-clinic IAM role and
GuardedTable already keep clinics apart).

    CLINIC#<c>#PATIENT#<p>   TXPLAN#<plan>                     plan (current editable content, pointers)
                             TXV#<plan>#<0001>                 plan version snapshot (immutable)
                             TXS#<plan>#<001>                  session (own plan, notes, progress)
                             TXSV#<plan>#<001>#<0001>          session version snapshot (immutable)
                             TXC#<plan>#<001>#<time>#<id>      session chat message
                             TXD#<plan>                        PDF document draft (doctor-edited)
                             TXF#<plan>#<time>                 record of each generated PDF
    GSI1  CLINIC#<c>#TXPLAN / <updated_at>#<patient>#<plan>   list every plan in the clinic in one query

A plan id is the assessment it was made from ("a0001"), so one assessment can never get two plans.
Sessions are numbered 1.. and created with a conditional put, so a double click cannot make two Session 02s.
Every write of a plan or session checks the version the client loaded (optimistic locking).
"""

import hashlib
from typing import List, Optional

from boto3.dynamodb.conditions import Key

from ..repository import Conflict, StaleVersion, _clean, _from_dynamo, _to_dynamo, new_id, now_iso


def plan_id_for(assessment_session: int) -> str:
    return f"a{assessment_session:04d}"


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

    def create_plan(self, patient_id: str, assessment_session: int, user_id: str) -> dict:
        now = now_iso()
        plan = {"id": plan_id_for(assessment_session), "patient_id": patient_id, "clinic_id": self.r.clinic_id,
                "assessment_session": assessment_session, "status": "empty", "content": None,
                "content_source": None, "current_version_no": 0, "approved_version_no": None,
                "last_generation": None, "session_count": 0, "sessions": [],
                "created_by": user_id, "created_at": now, "updated_by": user_id, "updated_at": now, "version": 1}
        try:
            self._put_new(self._plan_item(plan))
        except Conflict:
            return self.get_plan(patient_id, plan["id"])
        return _from_dynamo(_to_dynamo(plan))

    def save_plan(self, plan: dict, expected: int, user_id: str) -> dict:
        plan = {**plan, "updated_at": now_iso(), "updated_by": user_id, "version": expected + 1}
        self._put_versioned(self._plan_item(plan), expected)
        return _from_dynamo(_to_dynamo(plan))

    def add_plan_version(self, plan: dict, content: dict, source: str, status: str, user_id: str,
                         note: str = "", usage: Optional[dict] = None) -> dict:
        no = int(plan.get("current_version_no") or 0) + 1
        v = {"plan_id": plan["id"], "patient_id": plan["patient_id"], "no": no, "content": content,
             "source": source, "status": status, "note": note, "usage": usage,
             "content_hash": hashlib.sha256(repr(content).encode()).hexdigest()[:16],
             "created_by": user_id, "created_at": now_iso()}
        self._put_new({"PK": self.pk(plan["patient_id"]), "SK": f"TXV#{plan['id']}#{no:04d}",
                       "type": "treatment_plan_version", **v})
        return v

    def list_plan_versions(self, patient_id: str, plan_id: str) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXV#{plan_id}#", forward=False)

    def get_plan_version(self, patient_id: str, plan_id: str, no: int) -> Optional[dict]:
        return self._get(self.pk(patient_id), f"TXV#{plan_id}#{no:04d}")

    def mark_version(self, patient_id: str, plan_id: str, no: int, status: str) -> None:
        self.t.update_item(Key={"PK": self.pk(patient_id), "SK": f"TXV#{plan_id}#{no:04d}"},
                           UpdateExpression="SET #s = :s", ExpressionAttributeNames={"#s": "status"},
                           ExpressionAttributeValues={":s": status}, ConditionExpression="attribute_exists(PK)")

    # ------------------------------------------------------------------ sessions
    def _session_item(self, s: dict) -> dict:
        return {"PK": self.pk(s["patient_id"]), "SK": f"TXS#{s['plan_id']}#{s['number']:03d}",
                "type": "treatment_session", **s}

    def get_session(self, patient_id: str, plan_id: str, number: int) -> Optional[dict]:
        return self._get(self.pk(patient_id), f"TXS#{plan_id}#{number:03d}")

    def list_sessions(self, patient_id: str, plan_id: str) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXS#{plan_id}#")

    def create_session(self, plan: dict, number: int, user_id: str, appointment_id: str = "", date: str = "") -> dict:
        now = now_iso()
        s = {"id": f"{plan['id']}-s{number:03d}", "plan_id": plan["id"], "patient_id": plan["patient_id"],
             "clinic_id": self.r.clinic_id, "number": number, "appointment_id": appointment_id, "date": date,
             "status": "planned", "content": None, "content_source": None, "current_version_no": 0,
             "approved_version_no": None, "progress": None, "completed_at": None,
             "created_by": user_id, "created_at": now, "updated_by": user_id, "updated_at": now, "version": 1}
        self._put_new(self._session_item(s))  # Conflict if this number already exists
        return _from_dynamo(_to_dynamo(s))

    def save_session(self, s: dict, expected: int, user_id: str) -> dict:
        s = {**s, "updated_at": now_iso(), "updated_by": user_id, "version": expected + 1}
        self._put_versioned(self._session_item(s), expected)
        return _from_dynamo(_to_dynamo(s))

    def add_session_version(self, s: dict, content: dict, source: str, status: str, user_id: str,
                            note: str = "", usage: Optional[dict] = None) -> dict:
        no = int(s.get("current_version_no") or 0) + 1
        v = {"plan_id": s["plan_id"], "session": s["number"], "no": no, "content": content, "source": source,
             "status": status, "note": note, "usage": usage, "created_by": user_id, "created_at": now_iso()}
        self._put_new({"PK": self.pk(s["patient_id"]), "SK": f"TXSV#{s['plan_id']}#{s['number']:03d}#{no:04d}",
                       "type": "treatment_session_version", **v})
        return v

    def list_session_versions(self, patient_id: str, plan_id: str, number: int) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXSV#{plan_id}#{number:03d}#", forward=False)

    def get_session_version(self, patient_id: str, plan_id: str, number: int, no: int) -> Optional[dict]:
        return self._get(self.pk(patient_id), f"TXSV#{plan_id}#{number:03d}#{no:04d}")

    # ------------------------------------------------------------------ chat
    def add_chat(self, patient_id: str, plan_id: str, number: int, msg: dict) -> dict:
        m = {"id": new_id()[:12], "created_at": now_iso(), **msg}
        self._put_new({"PK": self.pk(patient_id), "SK": f"TXC#{plan_id}#{number:03d}#{m['created_at']}#{m['id']}",
                       "type": "treatment_chat", "plan_id": plan_id, "session": number, **m})
        return m

    def list_chat(self, patient_id: str, plan_id: str, number: int) -> List[dict]:
        return self._query(self.pk(patient_id), f"TXC#{plan_id}#{number:03d}#")

    def update_chat(self, patient_id: str, plan_id: str, number: int, msg: dict, changes: dict,
                    expect_status: str = "pending") -> None:
        names = {f"#k{i}": k for i, k in enumerate(changes)}
        values = {f":v{i}": v for i, v in enumerate(changes.values())}
        values[":expect"] = expect_status
        try:
            self.t.update_item(
                Key={"PK": self.pk(patient_id), "SK": f"TXC#{plan_id}#{number:03d}#{msg['created_at']}#{msg['id']}"},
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
