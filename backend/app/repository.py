"""All DynamoDB reads and writes live here, so routes never build keys themselves."""

import json
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional

from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError

from .db import get_table

KEY_FIELDS = {"PK", "SK", "GSI1PK", "GSI1SK", "GSI2PK", "GSI2SK", "type"}
# Cancelled appointments stay in the trash for 7 days, then DynamoDB's TTL deletes them for good (free).
# A patient whose only record was that appointment goes to the trash with it and is deleted with it.
TRASH_RETENTION_DAYS = 7
CANCELLED_RETENTION_SECONDS = TRASH_RETENTION_DAYS * 24 * 60 * 60
CLINICAL_KINDS = {"assessment": "ASSESSMENT", "session_plan": "SESSIONPLAN", "treatment_plan": "TREATMENTPLAN"}


class Conflict(Exception):
    """Raised when a record already exists (e.g. duplicate email)."""


class SlotTaken(Conflict):
    """Raised when another active appointment already holds the date and time."""


# ---------- helpers ----------

def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id() -> str:
    return uuid.uuid4().hex


def _to_dynamo(value: Any) -> Any:
    """DynamoDB needs Decimal instead of float; round-trip through JSON to convert nested data."""
    return json.loads(json.dumps(value, default=str), parse_float=Decimal)


def _from_dynamo(value: Any) -> Any:
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    return value


def _clean(item: Optional[dict]) -> Optional[dict]:
    if item is None:
        return None
    return _from_dynamo({k: v for k, v in item.items() if k not in KEY_FIELDS})


def _query_all(**kwargs) -> List[dict]:
    table = get_table()
    items: List[dict] = []
    while True:
        resp = table.query(**kwargs)
        items.extend(resp.get("Items", []))
        if "LastEvaluatedKey" not in resp:
            return items
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]


def _put(item: dict, condition=None) -> None:
    kwargs = {"Item": _to_dynamo(item)}
    if condition is not None:
        kwargs["ConditionExpression"] = condition
    try:
        get_table().put_item(**kwargs)
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise Conflict() from exc
        raise


# ---------- users ----------

def get_user_by_email(email: str) -> Optional[dict]:
    resp = get_table().get_item(Key={"PK": f"USER#{email.lower()}", "SK": "PROFILE"})
    return _from_dynamo(resp.get("Item")) if resp.get("Item") else None


def create_user(
    email: str, password_hash: str, full_name: str, phone: str, role: str, clinic_name: str = ""
) -> dict:
    email = email.lower()
    user = {
        "id": new_id(),
        "email": email,
        "full_name": full_name,
        "phone": phone,
        "clinic_name": clinic_name,
        "role": role,
        "password_hash": password_hash,
        "created_at": now_iso(),
    }
    _put({"PK": f"USER#{email}", "SK": "PROFILE", "type": "user", **user}, Attr("PK").not_exists())
    return user


def update_user(email: str, changes: Dict[str, Any]) -> dict:
    user = get_user_by_email(email)
    if user is None:
        raise KeyError(email)
    user.update(changes)
    _put(user)
    return user


# ---------- patients ----------

def _patient_item(p: dict) -> dict:
    return {
        "PK": f"PATIENT#{p['id']}",
        "SK": "PROFILE",
        "GSI1PK": "PATIENT",
        "GSI1SK": f"{p['full_name'].lower()}#{p['id']}",
        "type": "patient",
        **p,
    }


def create_patient(data: dict, created_by: str) -> dict:
    patient = {**data, "id": new_id(), "created_by": created_by, "created_at": now_iso(), "updated_at": now_iso()}
    _put(_patient_item(patient))
    return patient


def list_patients(include_trashed: bool = False) -> List[dict]:
    items = _query_all(IndexName="GSI1", KeyConditionExpression=Key("GSI1PK").eq("PATIENT"))
    patients = [_clean(i) for i in items]
    return [p for p in patients if not _is_expired(p) and (include_trashed or not p.get("expires_at"))]


def get_patient(patient_id: str) -> Optional[dict]:
    resp = get_table().get_item(Key={"PK": f"PATIENT#{patient_id}", "SK": "PROFILE"})
    patient = _clean(resp.get("Item"))
    return None if patient is None or _is_expired(patient) else patient


def _patient_has_other_records(patient_id: str, except_appt_id: str) -> bool:
    """True if the patient has anything besides this appointment: another live appointment,
    an assessment, plan or voice note. Such a patient is never put in the trash."""
    for appt in list_patient_appointments(patient_id, include_cancelled=True):
        if appt["id"] != except_appt_id and appt["status"] != "Cancelled":
            return True
    resp = get_table().query(
        KeyConditionExpression=Key("PK").eq(f"PATIENT#{patient_id}"), ProjectionExpression="SK", Limit=5
    )
    return any(i["SK"] != "PROFILE" for i in resp.get("Items", []))


def _set_patient_expiry(patient_id: str, expires_at: Optional[int]) -> None:
    """Puts a patient in the trash (expires_at = when DynamoDB deletes it) or takes it out (None)."""
    key = {"PK": f"PATIENT#{patient_id}", "SK": "PROFILE"}
    try:
        if expires_at is None:
            get_table().update_item(
                Key=key, UpdateExpression="REMOVE expires_at, trashed_at", ConditionExpression="attribute_exists(PK)"
            )
        else:
            get_table().update_item(
                Key=key,
                UpdateExpression="SET expires_at = :e, trashed_at = :t",
                ConditionExpression="attribute_exists(PK)",
                ExpressionAttributeValues={":e": expires_at, ":t": now_iso()},
            )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def keep_patient(patient_id: str) -> None:
    """Called whenever a patient gets new data, so a patient in the trash is taken back out."""
    resp = get_table().get_item(Key={"PK": f"PATIENT#{patient_id}", "SK": "PROFILE"}, ProjectionExpression="expires_at")
    if resp.get("Item", {}).get("expires_at") is not None:
        _set_patient_expiry(patient_id, None)


def update_patient(patient_id: str, changes: dict) -> Optional[dict]:
    patient = get_patient(patient_id)
    if patient is None:
        return None
    name_changed = "full_name" in changes and changes["full_name"] != patient["full_name"]
    patient.update(changes)
    patient["updated_at"] = now_iso()
    patient.pop("expires_at", None)
    patient.pop("trashed_at", None)
    _put(_patient_item(patient))
    if name_changed:  # keep the copy of the name on appointments in sync
        for appt in list_patient_appointments(patient_id, include_cancelled=True):
            appt["patient_name"] = patient["full_name"]
            _put(_appointment_item(appt))
    return patient


# ---------- appointments ----------

def _appointment_item(a: dict) -> dict:
    item = {
        "PK": f"APPT#{a['id']}",
        "SK": "APPT",
        "GSI1PK": "APPT",
        "GSI1SK": f"{a['date']}#{a['time']}#{a['id']}",
        "GSI2PK": f"PATIENT#{a['patient_id']}",
        "GSI2SK": f"APPT#{a['date']}#{a['time']}#{a['id']}",
        "type": "appointment",
        **a,
    }
    if item.get("expires_at") is None:
        item.pop("expires_at", None)
    return item


def _is_expired(a: dict) -> bool:
    # DynamoDB TTL deletes expired items within ~48h in AWS; DynamoDB Local never does, so filter here too.
    return a.get("expires_at") is not None and a["expires_at"] <= int(time.time())


def _slot_key(date: str, time_: str) -> dict:
    return {"PK": f"SLOT#{date}#{time_}", "SK": "SLOT"}


def _is_active(a: dict) -> bool:
    return a["status"] != "Cancelled"


def _holds_slot(a: dict) -> bool:
    """Only scheduled, not cancelled appointments own a time slot. Unscheduled requests have no date/time."""
    return _is_active(a) and bool(a.get("date")) and bool(a.get("time"))


def _transact(ops: List[dict]) -> None:
    """Write several items all-or-nothing. A failed slot condition means the time is taken."""
    try:
        get_table().meta.client.transact_write_items(TransactItems=ops)
    except ClientError as exc:
        reasons = exc.response.get("CancellationReasons", [])
        if exc.response["Error"]["Code"] == "TransactionCanceledException" and any(
            r.get("Code") == "ConditionalCheckFailed" for r in reasons
        ):
            raise SlotTaken() from exc
        raise


def _put_op(item: dict, condition: Optional[str] = None, values: Optional[dict] = None) -> dict:
    op = {"TableName": get_table().name, "Item": _to_dynamo(item)}
    if condition:
        op["ConditionExpression"] = condition
    if values:
        op["ExpressionAttributeValues"] = values
    return {"Put": op}


def _claim_slot_op(a: dict) -> dict:
    # Each active appointment owns a SLOT item; the condition makes double booking impossible,
    # even when two people book the same time at the same moment.
    return _put_op(
        {**_slot_key(a["date"], a["time"]), "type": "slot", "appt_id": a["id"]},
        "attribute_not_exists(PK) OR appt_id = :me",
        {":me": a["id"]},
    )


def _release_slot_op(a: dict) -> dict:
    return {
        "Delete": {
            "TableName": get_table().name,
            "Key": _slot_key(a["date"], a["time"]),
            "ConditionExpression": "attribute_not_exists(PK) OR appt_id = :me",
            "ExpressionAttributeValues": {":me": a["id"]},
        }
    }


def create_appointment(data: dict, patient_name: str) -> dict:
    appt = {**data, "id": new_id(), "patient_name": patient_name, "created_at": now_iso(), "updated_at": now_iso()}
    ops = [_put_op(_appointment_item(appt), "attribute_not_exists(PK)")]
    if _holds_slot(appt):
        ops.insert(0, _claim_slot_op(appt))
    _transact(ops)
    keep_patient(appt["patient_id"])
    return appt


def get_appointment(appt_id: str) -> Optional[dict]:
    resp = get_table().get_item(Key={"PK": f"APPT#{appt_id}", "SK": "APPT"})
    appt = _clean(resp.get("Item"))
    return None if appt is None or _is_expired(appt) else appt


def list_appointments(include_cancelled: bool = False, date_from: str = "", date_to: str = "") -> List[dict]:
    cond = Key("GSI1PK").eq("APPT")
    if date_from and date_to:
        cond = cond & Key("GSI1SK").between(date_from, date_to + "#~")
    items = [_clean(i) for i in _query_all(IndexName="GSI1", KeyConditionExpression=cond)]
    return [a for a in items if not _is_expired(a) and (include_cancelled or a["status"] != "Cancelled")]


def list_cancelled_appointments() -> List[dict]:
    items = [a for a in list_appointments(include_cancelled=True) if a["status"] == "Cancelled"]
    return sorted(items, key=lambda a: a.get("updated_at", ""), reverse=True)


def list_patient_appointments(patient_id: str, include_cancelled: bool = False) -> List[dict]:
    items = _query_all(
        IndexName="GSI2",
        KeyConditionExpression=Key("GSI2PK").eq(f"PATIENT#{patient_id}") & Key("GSI2SK").begins_with("APPT#"),
        ScanIndexForward=False,
    )
    appts = [_clean(i) for i in items]
    return [a for a in appts if not _is_expired(a) and (include_cancelled or a["status"] != "Cancelled")]


def find_slot_conflict(date: str, time_: str, exclude_id: str = "") -> Optional[dict]:
    items = _query_all(
        IndexName="GSI1",
        KeyConditionExpression=Key("GSI1PK").eq("APPT") & Key("GSI1SK").begins_with(f"{date}#{time_}#"),
    )
    for item in items:
        appt = _clean(item)
        if appt["id"] != exclude_id and appt["status"] != "Cancelled" and not _is_expired(appt):
            return appt
    return None


def update_appointment(appt_id: str, changes: dict) -> Optional[dict]:
    old = get_appointment(appt_id)
    if old is None:
        return None
    appt = {**old, **changes}
    if appt["status"] == "Cancelled":
        appt.setdefault("cancelled_at", now_iso())
        appt["expires_at"] = int(time.time()) + CANCELLED_RETENTION_SECONDS
    else:
        appt.pop("expires_at", None)
        appt.pop("cancelled_at", None)
    appt["updated_at"] = now_iso()

    moved = (old["date"], old["time"]) != (appt["date"], appt["time"])
    ops = []
    if _holds_slot(old) and (not _holds_slot(appt) or moved):
        ops.append(_release_slot_op(old))
    if _holds_slot(appt) and (not _holds_slot(old) or moved):
        ops.append(_claim_slot_op(appt))
    ops.append(_put_op(_appointment_item(appt), "attribute_exists(PK)"))
    _transact(ops)

    # A patient with nothing but this appointment goes to the trash with it, and comes back on restore.
    was_cancelled, is_cancelled = old["status"] == "Cancelled", appt["status"] == "Cancelled"
    if is_cancelled and not was_cancelled and not _patient_has_other_records(appt["patient_id"], appt_id):
        _set_patient_expiry(appt["patient_id"], appt["expires_at"])
    elif was_cancelled and not is_cancelled:
        keep_patient(appt["patient_id"])
    return appt


# ---------- clinical records (assessment, session plan, treatment plan) ----------

def save_clinical(kind: str, patient_id: str, session_number: int, data: dict, user_id: str) -> dict:
    prefix = CLINICAL_KINDS[kind]
    sk = f"{prefix}#{session_number:04d}"
    existing = get_table().get_item(Key={"PK": f"PATIENT#{patient_id}", "SK": sk}).get("Item")
    record = {
        **data,
        "id": existing["id"] if existing else new_id(),
        "patient_id": patient_id,
        "session_number": session_number,
        "created_at": existing["created_at"] if existing else now_iso(),
        "updated_at": now_iso(),
        "updated_by": user_id,
    }
    _put({"PK": f"PATIENT#{patient_id}", "SK": sk, "type": kind, **record})
    keep_patient(patient_id)
    return _from_dynamo(record)


def get_clinical(kind: str, patient_id: str, session_number: Optional[int] = None) -> Optional[dict]:
    prefix = CLINICAL_KINDS[kind]
    if session_number is not None:
        resp = get_table().get_item(Key={"PK": f"PATIENT#{patient_id}", "SK": f"{prefix}#{session_number:04d}"})
        return _clean(resp.get("Item"))
    resp = get_table().query(
        KeyConditionExpression=Key("PK").eq(f"PATIENT#{patient_id}") & Key("SK").begins_with(f"{prefix}#"),
        ScanIndexForward=False,
        Limit=1,
    )
    items = resp.get("Items", [])
    return _clean(items[0]) if items else None


def list_clinical(kind: str, patient_id: str) -> List[dict]:
    prefix = CLINICAL_KINDS[kind]
    items = _query_all(
        KeyConditionExpression=Key("PK").eq(f"PATIENT#{patient_id}") & Key("SK").begins_with(f"{prefix}#")
    )
    return [_clean(i) for i in items]


# ---------- clinic profile (one per signed-in user, set up from the Android app) ----------

# Keys:
#   CLINIC#<clinic_id> / PROFILE            the clinic profile (one per clinic)
#   MEMBER#<user_id>   / CLINIC#<clinic_id>  a user's membership of a clinic, with their role.
#                                            GSI1 (CLINICSTAFF#<clinic_id>) lists a clinic's members.
# A doctor's own clinic uses their user id as the clinic id, so repeated logins or two
# devices onboarding at once always write the same records and can never make a duplicate.
# Staff accounts added later get a MEMBER# record pointing at the same clinic id.

CLINIC_EDIT_ROLES = {"owner", "admin"}


def _membership(user_id: str) -> Optional[dict]:
    items = _query_all(KeyConditionExpression=Key("PK").eq(f"MEMBER#{user_id}"), ConsistentRead=True)
    return _clean(items[0]) if items else None


def _legacy_clinic_profile(old: dict) -> dict:
    """The earlier Clinic Setup dialog's flat record, mapped onto the onboarding sections as a draft."""
    days = {"monday": "Mon", "tuesday": "Tue", "wednesday": "Wed", "thursday": "Thu", "friday": "Fri",
            "saturday": "Sat", "sunday": "Sun"}
    equipment = [{"name": n, "quantity": 1, "category": "", "custom": True}
                 for n in (old.get("machines") or []) + (old.get("instruments") or []) if n]
    return {
        "clinic": {
            "name": old.get("clinic_name", ""), "address": old.get("address", ""),
            "working_days": [days.get(str(d).lower(), str(d)[:3].title()) for d in old.get("working_days") or []],
        },
        "services": {"selected": [], "custom": old.get("specializations") or []},
        "equipment": equipment,
        "credentials": {"registration_number": old.get("reg_number", ""),
                        "owner_qualification": old.get("qualification", "")},
        "home_visit": {"available": bool(old.get("home_visit_available"))},
        "capacity": {"session_duration_mins": int(old.get("session_duration_mins") or 0)},
        "legacy": True,
    }


def get_clinic_profile(user_id: str) -> Optional[dict]:
    """The signed-in user's clinic, or None when they have none yet."""
    member = _membership(user_id)
    clinic_id = member["clinic_id"] if member else user_id
    resp = get_table().get_item(Key={"PK": f"CLINIC#{clinic_id}", "SK": "PROFILE"}, ConsistentRead=True)
    item = _clean(resp.get("Item"))
    if item is None:
        return None
    if "status" not in item:  # saved by the earlier Clinic Setup dialog: offer it as a pre-filled draft
        draft = _legacy_clinic_profile(item)
        draft.update({"id": clinic_id, "owner_id": user_id, "status": "draft", "onboarding_step": 1,
                      "created_at": item.get("updated_at") or now_iso(), "updated_at": item.get("updated_at") or now_iso()})
        return {**draft, "my_role": "owner"}
    return {**item, "my_role": member["role"] if member else "owner"}


def can_edit_clinic(profile: Optional[dict]) -> bool:
    return profile is None or profile.get("my_role") in CLINIC_EDIT_ROLES


def save_clinic_profile(user: dict, data: dict, status: str, onboarding_step: int = 5) -> dict:
    """Create or update the user's clinic. `status` is "draft" (onboarding in progress) or "completed"."""
    existing = get_clinic_profile(user["id"])
    clinic_id = existing["id"] if existing else user["id"]
    now = now_iso()
    created = bool(existing) and not existing.get("legacy")
    profile = {
        **data,
        "id": clinic_id,
        "owner_id": existing["owner_id"] if created else user["id"],
        "status": status,
        "onboarding_step": onboarding_step,
        "created_at": existing["created_at"] if created else now,
        "updated_at": now,
        "updated_by": user["id"],
        "completed_at": (existing or {}).get("completed_at") or (now if status == "completed" else None),
    }
    if not existing or (existing.get("my_role") == "owner" and not _membership(user["id"])):
        _put({"PK": f"MEMBER#{user['id']}", "SK": f"CLINIC#{clinic_id}", "GSI1PK": f"CLINICSTAFF#{clinic_id}",
              "GSI1SK": user["id"], "type": "clinic_member", "clinic_id": clinic_id, "user_id": user["id"],
              "role": "owner", "created_at": now})
    _put({"PK": f"CLINIC#{clinic_id}", "SK": "PROFILE", "type": "clinic", **profile})
    name = (data.get("clinic") or {}).get("name", "")
    if status == "completed" and name and user.get("clinic_name") != name:
        update_user(user["email"], {"clinic_name": name})
    return {**_from_dynamo(_to_dynamo(profile)), "my_role": (existing or {}).get("my_role", "owner")}


# ---------- rate limits (sign-in, sign-up and email sending) ----------

def hit_rate_limit(key: str, limit: int, window_seconds: int) -> bool:
    """Count one attempt for `key`. Returns False once more than `limit` happen in the current window.
    Counters delete themselves through the table's TTL, so this stays free."""
    window = int(time.time()) // window_seconds
    resp = get_table().update_item(
        Key={"PK": f"RATE#{key}", "SK": f"W#{window}"},
        UpdateExpression="ADD hits :one SET expires_at = if_not_exists(expires_at, :exp)",
        ExpressionAttributeValues={":one": 1, ":exp": (window + 2) * window_seconds},
        ReturnValues="UPDATED_NEW",
    )
    return int(resp["Attributes"]["hits"]) <= limit


# ---------- voice notes (each recording's transcript and AI clinical notes, many per session) ----------

def save_voice_note(patient_id: str, session_number: int, data: dict, user_id: str) -> dict:
    created = now_iso()
    note = {
        **data,
        "id": new_id(),
        "patient_id": patient_id,
        "session_number": session_number,
        "created_at": created,
        "created_by": user_id,
    }
    sk = f"VOICENOTE#{session_number:04d}#{created}#{note['id'][:8]}"
    _put({"PK": f"PATIENT#{patient_id}", "SK": sk, "type": "voice_note", **note})
    keep_patient(patient_id)
    return _from_dynamo(_to_dynamo(note))


def list_voice_notes(patient_id: str, session_number: Optional[int] = None) -> List[dict]:
    prefix = f"VOICENOTE#{session_number:04d}#" if session_number is not None else "VOICENOTE#"
    items = _query_all(KeyConditionExpression=Key("PK").eq(f"PATIENT#{patient_id}") & Key("SK").begins_with(prefix))
    return [_clean(i) for i in items]
