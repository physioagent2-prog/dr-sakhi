"""Billing records in DynamoDB. Every key starts with CLINIC#<clinic_id>, so the per-clinic IAM role and
GuardedTable keep clinics apart exactly as they do for patients.

    CLINIC#<c>#BILLING          SETTINGS                   GST, numbering, payment details, email identity
                                LOGO                       picture shown on documents
                                SERVICE#<id>               price list
                                COUNTER#<kind>#<26-27>     last number used (invoice, receipt, credit_note)
                                NUMBER#<number>            makes every document number unique
                                TXNREF#<method>#<ref>#<invoice>   a payment reference already recorded
    CLINIC#<c>#INVOICE#<i>      HEAD                       status, number, totals, paid, balance (small, changes)
                                   GSI1 CLINIC#<c>#INVOICE / <date>#<id>    GSI2 CLINIC#<c>#PATIENT#<p> / INVOICE#<date>#<id>
                                BODY                       lines, parties, terms: never written again once issued
                                PAYMENT#<id>               GSI1 CLINIC#<c>#PAYMENT / <date>#<id>
                                CREDITNOTE                 made when an issued invoice is cancelled
                                EMAIL#<id>                 one email and its delivery status
                                EMAILLOCK                  stops two people sending at the same moment
                                LOG#<time>#<id>            history, written in the same transaction as the change
    CLINIC#<c>#INVOICEDOC#<i>   <email id>                 the exact PDF that was emailed
    CLINIC#<c>#PATIENT#<p>      BILLING                    this patient has bills (so is never auto-deleted from the trash)
                                BILLED#<session>           a session that is on an issued invoice, so it can't be billed twice

Numbers have no gaps: the counter moves in the same transaction that issues the document.
"""

import hashlib
import random
import re
import time
from typing import Callable, List, Optional, Tuple

from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import Binary
from botocore.exceptions import ClientError

from .. import tenancy
from ..repository import Conflict, StaleVersion, _clean, _to_dynamo, new_id, now_iso
from .calc import BillingError

ATTEMPTS = 8
_RETRY = {"TransactionConflict", "ThrottlingError", "ProvisionedThroughputExceeded"}


class Contention(Exception):
    """Another request changed the same records at the same moment: read again and retry."""


class ConditionFailed(Exception):
    def __init__(self, names: List[str]):
        super().__init__(", ".join(names))
        self.names = names


def derived_id(*parts: str) -> str:
    """The same request always gets the same id, which is what makes a repeated request harmless."""
    return hashlib.sha256("\x1f".join(parts).encode()).hexdigest()[:32]


def reference_key(reference: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", reference.upper())


class BillingStore:
    def __init__(self, repo):
        self.r, self.t, self.p = repo, repo.t, repo.p
        self.clinic_pk = f"{self.p}#BILLING"

    # ---------- plumbing ----------
    def inv_pk(self, invoice_id: str) -> str:
        return f"{self.p}#INVOICE#{invoice_id}"

    def patient_pk(self, patient_id: str) -> str:
        return f"{self.p}#PATIENT#{patient_id}"

    def get(self, pk: str, sk: str) -> Optional[dict]:
        return _clean(self.t.get_item(Key={"PK": pk, "SK": sk}, ConsistentRead=True).get("Item"))

    def put(self, item: dict, condition: Optional[str] = None, values: Optional[dict] = None) -> None:
        self.r._put(item, condition, values)

    def op_put(self, item: dict, condition: Optional[str] = None, values: Optional[dict] = None) -> dict:
        return self.r._put_op(item, condition, values)

    def op_delete(self, pk: str, sk: str, condition: Optional[str] = None, values: Optional[dict] = None) -> dict:
        body = {"TableName": self.t.name, "Key": {"PK": pk, "SK": sk}}
        if condition:
            body["ConditionExpression"] = condition
        if values:
            body["ExpressionAttributeValues"] = _to_dynamo(values)
        return {"Delete": body}

    def transact(self, ops: List[Tuple[str, dict]]) -> None:
        """All or nothing. `ops` are (name, operation); ConditionFailed names the ones whose condition failed."""
        try:
            self.t.transact_write([op for _, op in ops])
        except ClientError as exc:
            code = exc.response["Error"]["Code"]
            if code in ("TransactionInProgressException", "ProvisionedThroughputExceededException", "ThrottlingException"):
                raise Contention() from exc
            if code != "TransactionCanceledException":
                raise
            codes = [r.get("Code") for r in exc.response.get("CancellationReasons", [])]
            failed = [ops[i][0] for i, c in enumerate(codes) if c == "ConditionalCheckFailed"]
            if failed:
                raise ConditionFailed(failed) from exc
            if any(c in _RETRY for c in codes):
                raise Contention() from exc
            raise

    @staticmethod
    def retry(attempt: Callable[[], dict]) -> dict:
        """Runs `attempt` again (it must read everything afresh) while others are changing the same records."""
        for n in range(ATTEMPTS):
            try:
                return attempt()
            except Contention:
                time.sleep(random.uniform(0.02, 0.08) * 2 ** min(n, 4))
        raise BillingError("busy", "The billing system is busy. Please try again in a moment.", 503)

    # ---------- settings, logo, price list ----------
    def settings(self) -> dict:
        return self.get(self.clinic_pk, "SETTINGS") or {}

    def save_settings(self, data: dict, expected: Optional[int], user_id: str) -> dict:
        rec = {**data, "version": (expected or 0) + 1, "updated_at": now_iso(), "updated_by": user_id}
        return self._save({"PK": self.clinic_pk, "SK": "SETTINGS", "type": "billing_settings"}, rec, expected)

    def _save(self, key: dict, rec: dict, expected: Optional[int]) -> dict:
        try:
            if expected:
                self.put({**key, **rec}, "version = :v", {":v": expected})
            else:
                self.put({**key, **rec}, "attribute_not_exists(PK)")
        except Conflict:
            raise StaleVersion() from None
        return rec

    def picture(self, sk: str) -> Optional[bytes]:
        item = self.t.get_item(Key={"PK": self.clinic_pk, "SK": sk}).get("Item")
        return bytes(item["image"]) if item else None

    def save_picture(self, sk: str, image: Optional[bytes]) -> None:
        if image is None:
            self.t.delete_item(Key={"PK": self.clinic_pk, "SK": sk})
        else:
            self.t.put_item(Item={"PK": self.clinic_pk, "SK": sk, "type": "clinic_picture", "image": Binary(image)})

    def logo(self) -> Optional[bytes]:
        return self.picture("LOGO")

    def services(self) -> List[dict]:
        items = self.t.query_partition("PK", self.clinic_pk, Key("SK").begins_with("SERVICE#"))
        return sorted((_clean(i) for i in items), key=lambda s: (s.get("category", "").lower(), s["name"].lower()))

    def save_service(self, service_id: Optional[str], data: dict, expected: Optional[int], user_id: str) -> dict:
        if service_id and not tenancy.valid_id(service_id):
            raise StaleVersion()
        rec = {**data, "id": service_id or new_id(), "version": (expected or 0) + 1, "updated_at": now_iso(), "updated_by": user_id}
        return self._save({"PK": self.clinic_pk, "SK": f"SERVICE#{rec['id']}", "type": "billing_service"}, rec, expected)

    # ---------- family plans ----------
    def family_item(self, plan: dict) -> dict:
        return {"PK": self.clinic_pk, "SK": f"FAMILY#{plan['id']}", "type": "family_plan", **plan}

    def family_plan(self, plan_id: str) -> Optional[dict]:
        return self.get(self.clinic_pk, f"FAMILY#{plan_id}") if tenancy.valid_id(plan_id) else None

    def family_plans(self) -> List[dict]:
        # All of the clinic's plans in one read: a few hundred small records at most.
        return [_clean(i) for i in self.t.query_partition("PK", self.clinic_pk, Key("SK").begins_with("FAMILY#"))]

    # ---------- numbering ----------
    def number_ops(self, kind: str, prefix: str, fy: str, first: int, target: str) -> Tuple[str, List[Tuple[str, dict]]]:
        """The next number, and the operations that claim it. Put them in the transaction that uses the number."""
        key = {"PK": self.clinic_pk, "SK": f"COUNTER#{kind}#{fy}"}
        counter = self.get(**{"pk": key["PK"], "sk": key["SK"]})
        seq = counter["seq"] + 1 if counter else first
        number = f"{prefix}/{fy}/{seq:04d}"
        if len(number) > 16:
            raise BillingError("number_too_long", "The next document number would be longer than the 16 characters GST allows. "
                               "Use a shorter prefix in Billing settings.")
        condition, values = ("seq = :old", {":old": counter["seq"]}) if counter else ("attribute_not_exists(PK)", None)
        return number, [
            ("counter", self.op_put({**key, "type": "billing_counter", "seq": seq}, condition, values)),
            ("number", self.op_put({"PK": self.clinic_pk, "SK": f"NUMBER#{number}", "type": "billing_number", "kind": kind,
                                    "target": target}, "attribute_not_exists(PK)")),
        ]

    # ---------- invoices ----------
    def head_item(self, head: dict) -> dict:
        day = head.get("invoice_date") or head["created_at"][:10]
        return {"PK": self.inv_pk(head["id"]), "SK": "HEAD", "type": "invoice",
                "GSI1PK": f"{self.p}#INVOICE", "GSI1SK": f"{day}#{head['id']}",
                "GSI2PK": self.patient_pk(head["patient_id"]), "GSI2SK": f"INVOICE#{day}#{head['id']}", **head}

    def op_head(self, head: dict, old: dict) -> Tuple[str, dict]:
        """Saves the head only if nobody changed it since `old` was read."""
        return "head", self.op_put(self.head_item(head), "version = :v", {":v": old["version"]})

    def body_item(self, invoice_id: str, body: dict) -> dict:
        return {"PK": self.inv_pk(invoice_id), "SK": "BODY", "type": "invoice_body", **body}

    def op_log(self, invoice_id: str, actor: dict, action: str, **details) -> Tuple[str, dict]:
        at = now_iso()
        return "log", self.op_put({
            "PK": self.inv_pk(invoice_id), "SK": f"LOG#{at}#{time.time_ns()}#{new_id()[:6]}", "type": "invoice_log", "at": at,
            "action": action, "actor_id": actor.get("user_id", ""), "actor_email": actor.get("email", ""),
            "details": {k: v for k, v in details.items() if v not in (None, "")}}, "attribute_not_exists(PK)")

    def head(self, invoice_id: str) -> Optional[dict]:
        return self.get(self.inv_pk(invoice_id), "HEAD") if tenancy.valid_id(invoice_id) else None

    def body(self, invoice_id: str) -> dict:
        return self.get(self.inv_pk(invoice_id), "BODY") or {}

    def everything(self, invoice_id: str) -> Optional[dict]:
        """The invoice with its payments, emails, credit note and history, read in one query."""
        if not tenancy.valid_id(invoice_id):
            return None
        out: dict = {"head": None, "body": {}, "payments": [], "emails": [], "credit_note": None, "log": []}
        for item in self.t.query_partition("PK", self.inv_pk(invoice_id), ConsistentRead=True):
            sk, rec = item["SK"], _clean(item)
            if sk == "HEAD":
                out["head"] = rec
            elif sk == "BODY":
                out["body"] = rec
            elif sk == "CREDITNOTE":
                out["credit_note"] = rec
            else:
                kind = {"PAYMENT": "payments", "EMAIL": "emails", "LOG": "log"}.get(sk.split("#")[0])
                if kind:
                    out[kind].append(rec)
        out["payments"].sort(key=lambda r: (r["created_at"], r["receipt_number"]))
        out["emails"].sort(key=lambda r: r["created_at"])
        return out if out["head"] else None

    def list_heads(self, date_from: str = "") -> List[dict]:
        cond = Key("GSI1SK").gte(date_from) if date_from else None
        items = self.t.query_partition("GSI1PK", f"{self.p}#INVOICE", cond, index="GSI1", ScanIndexForward=False)
        return [_clean(i) for i in items]

    def list_patient_heads(self, patient_id: str) -> List[dict]:
        items = self.t.query_partition("GSI2PK", self.patient_pk(patient_id), Key("GSI2SK").begins_with("INVOICE#"),
                                       index="GSI2", ScanIndexForward=False)
        return [_clean(i) for i in items]

    def list_payments(self, date_from: str = "", limit: Optional[int] = None) -> List[dict]:
        kw = {"Limit": limit} if limit else {}
        cond = Key("GSI1SK").gte(date_from) if date_from else None
        items = self.t.query_partition("GSI1PK", f"{self.p}#PAYMENT", cond, index="GSI1", ScanIndexForward=False, **kw)
        return [_clean(i) for i in items]

    # ---------- payments ----------
    def payment(self, invoice_id: str, payment_id: str) -> Optional[dict]:
        return self.get(self.inv_pk(invoice_id), f"PAYMENT#{payment_id}") if tenancy.valid_id(payment_id) else None

    def payment_item(self, p: dict) -> dict:
        return {"PK": self.inv_pk(p["invoice_id"]), "SK": f"PAYMENT#{p['id']}", "type": "invoice_payment",
                "GSI1PK": f"{self.p}#PAYMENT", "GSI1SK": f"{p['paid_on']}#{p['id']}", **p}

    def reference_sk(self, method: str, reference: str, invoice_id: str = "") -> str:
        return f"TXNREF#{method}#{reference_key(reference)}#{invoice_id}"

    def reference_uses(self, method: str, reference: str) -> List[dict]:
        items = self.t.query_partition("PK", self.clinic_pk, Key("SK").begins_with(self.reference_sk(method, reference)))
        return [_clean(i) for i in items]

    # ---------- sessions ----------
    def billed_sessions(self, patient_id: str) -> dict:
        items = self.t.query_partition("PK", self.patient_pk(patient_id), Key("SK").begins_with("BILLED#"), ConsistentRead=True)
        return {i["SK"][len("BILLED#"):]: _clean(i) for i in items}

    def treatment_sessions(self, patient_id: str) -> List[dict]:
        """Only the number, date and status of each treatment session: billing never reads clinical notes."""
        names = {"#n": "number", "#d": "date", "#s": "status"}
        items = self.t.query_partition("PK", self.patient_pk(patient_id), Key("SK").begins_with("TXS#"),
                                       ProjectionExpression="id, plan_id, #n, #d, #s, appointment_id, completed_at",
                                       ExpressionAttributeNames=names)
        return [_clean(i) for i in items]

    def agreed_fee(self, patient_id: str) -> int:
        """The fee per session of the patient's newest approved treatment plan. Nothing else of the plan is read."""
        items = self.t.query_partition("PK", self.patient_pk(patient_id), Key("SK").begins_with("TXPLAN#"),
                                       ProjectionExpression="care")
        care = [c for c in ((_clean(i) or {}).get("care") for i in items) if c and c.get("fee_paise")]
        return max(care, key=lambda c: c.get("approved_at") or "")["fee_paise"] if care else 0

    # ---------- emails ----------
    def email(self, invoice_id: str, email_id: str) -> Optional[dict]:
        return self.get(self.inv_pk(invoice_id), f"EMAIL#{email_id}") if tenancy.valid_id(email_id) else None

    def lock_email(self, invoice_id: str, seconds: int) -> bool:
        now = int(time.time())
        try:
            self.put({"PK": self.inv_pk(invoice_id), "SK": "EMAILLOCK", "type": "invoice_email_lock", "locked_until": now + seconds},
                     "attribute_not_exists(PK) OR locked_until < :now", {":now": now})
            return True
        except Conflict:
            return False

    def unlock_email(self, invoice_id: str) -> None:
        self.t.delete_item(Key={"PK": self.inv_pk(invoice_id), "SK": "EMAILLOCK"})

    def create_email(self, rec: dict) -> None:
        self.put({"PK": self.inv_pk(rec["invoice_id"]), "SK": f"EMAIL#{rec['id']}", "type": "invoice_email", **rec},
                 "attribute_not_exists(PK)")

    def update_email(self, invoice_id: str, email_id: str, changes: dict, only_from: Tuple[str, ...] = ()) -> bool:
        """Changes an email record; with `only_from`, only while its status is one of those."""
        names = {f"#{i}": k for i, k in enumerate(changes)}
        values = {f":{i}": v for i, v in enumerate(changes.values())}
        condition = "attribute_exists(PK)"
        if only_from:
            names["#st"] = "status"
            values.update({f":from{i}": s for i, s in enumerate(only_from)})
            condition += f" AND #st IN ({', '.join(f':from{i}' for i in range(len(only_from)))})"
        try:
            self.t.update_item(Key={"PK": self.inv_pk(invoice_id), "SK": f"EMAIL#{email_id}"},
                               UpdateExpression="SET " + ", ".join(f"#{i} = :{i}" for i in range(len(changes))),
                               ConditionExpression=condition, ExpressionAttributeNames=names,
                               ExpressionAttributeValues=_to_dynamo(values))
            return True
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
                return False
            raise

    def save_document(self, invoice_id: str, email_id: str, pdf: bytes) -> None:
        self.t.put_item(Item={"PK": f"{self.p}#INVOICEDOC#{invoice_id}", "SK": email_id, "type": "invoice_document",
                              "pdf": Binary(pdf)})

    def document(self, invoice_id: str, email_id: str) -> Optional[bytes]:
        if not (tenancy.valid_id(invoice_id) and tenancy.valid_id(email_id)):
            return None
        item = self.t.get_item(Key={"PK": f"{self.p}#INVOICEDOC#{invoice_id}", "SK": email_id}).get("Item")
        return bytes(item["pdf"]) if item else None
