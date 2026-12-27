"""All DynamoDB reads and writes live here, so routes never build keys themselves.

Two kinds of data share the one table:

* Identity data, read with the Lambda's own role: ``USER#<email>``, ``MEMBER#<user_id>`` (which clinic a user
  belongs to and their role there), ``INVITE#<email>``, ``SESSION#<id>`` and ``RATE#`` counters.
* Clinic data, read only through ``ClinicRepo`` and ``tenancy.clinic_table``: every partition key starts with
  ``CLINIC#<clinic_id>``. The clinic id always comes from the signed-in session, never from the request.

Clinic data keys::

    CLINIC#<c>                    PROFILE                        clinic profile
    CLINIC#<c>#PATIENT#<p>        PROFILE                        patient       GSI1 CLINIC#<c>#PATIENT / name#id
    CLINIC#<c>#PATIENT#<p>        ASSESSMENT#0001, VOICENOTE#..  clinical records of the patient
    CLINIC#<c>#PATIENT#<p>        SCAN#0001#<time>#<id>          scanned sheet: text of each page
    CLINIC#<c>#PATIENT#<p>        SCANPAGE#<scan id>#01          the original picture of one page
    CLINIC#<c>#APPT#<a>           APPT                           appointment   GSI1 CLINIC#<c>#APPT / date#time#id
                                                                               GSI2 CLINIC#<c>#PATIENT#<p> / APPT#...
    CLINIC#<c>#SLOT#<date>#<time> SLOT                           holds the time of an appointment without staff
    CLINIC#<c>#SLOT#<date>#<m>    DAY                            a staff member's day: which minutes are booked, by whom
    CLINIC#<c>#AUDIT#<yyyy-mm>    <time>#<id>                    audit log
    CLINIC#<c>#ACCESSLOG          <time>#<id>                    who changed whose access, and what
"""

import json
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from boto3.dynamodb.conditions import Attr, Key
from boto3.dynamodb.types import Binary
from botocore.exceptions import ClientError

from . import tenancy
from .db import get_table

KEY_FIELDS = {"PK", "SK", "GSI1PK", "GSI1SK", "GSI2PK", "GSI2SK", "type"}
# Cancelled appointments stay in the trash for the time the clinic chose in its profile (`trash_days`, 2 months
# unless changed), then DynamoDB's TTL deletes them for good (free).
# A patient whose only record was that appointment goes to the trash with it and is deleted with it.
DEFAULT_TRASH_DAYS = 60
CLINICAL_KINDS = {"assessment": "ASSESSMENT", "session_plan": "SESSIONPLAN", "treatment_plan": "TREATMENTPLAN"}

# Clinic roles. What each person may really do is in permissions.py
ROLES = ("owner", "admin", "doctor", "staff")


DEFAULT_SESSION_MINUTES = 60


def minute_of(time_: str) -> int:
    """"09:30" -> 570"""
    return int(time_[:2]) * 60 + int(time_[3:5])


def appointment_minutes(appt: dict) -> int:
    return int(appt.get("duration_minutes") or DEFAULT_SESSION_MINUTES)


def clash_in(appts: List[dict], wanted: dict, exclude_ids=frozenset()) -> Optional[dict]:
    """The appointment that is in the way of `wanted`, if any. The same staff member can't have two that overlap.
    An appointment without staff keeps its start time for the whole clinic, because anyone may take it."""
    start, staff_id = minute_of(wanted["time"]), wanted.get("staff_id") or ""
    for appt in appts:
        if appt.get("id") in exclude_ids or appt["status"] == "Cancelled" or appt["date"] != wanted["date"] or not appt["time"]:
            continue
        theirs = minute_of(appt["time"])
        if staff_id and appt.get("staff_id") == staff_id:
            if start < theirs + appointment_minutes(appt) and theirs < start + appointment_minutes(wanted):
                return appt
        elif start == theirs and not (staff_id and appt.get("staff_id")):
            return appt
    return None


class Conflict(Exception):
    """Raised when a record already exists (e.g. duplicate email)."""


class SlotTaken(Conflict):
    """Raised when another active appointment already holds the date and time. `appt` is the one that wanted it."""

    def __init__(self, appt: Optional[dict] = None):
        super().__init__()
        self.appt = appt


class StaleVersion(Conflict):
    """Raised when someone else saved the record after it was loaded (optimistic locking)."""

    def __init__(self, current: Optional[dict] = None):
        super().__init__("stale")
        self.current = current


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


def _conditional_failed(exc: ClientError) -> bool:
    return exc.response["Error"]["Code"] == "ConditionalCheckFailedException"


def _put(item: dict, condition=None, table=None) -> None:
    kwargs = {"Item": _to_dynamo(item)}
    if condition is not None:
        kwargs["ConditionExpression"] = condition
    try:
        (table or get_table()).put_item(**kwargs)
    except ClientError as exc:
        if _conditional_failed(exc):
            raise Conflict() from exc
        raise


def _now() -> int:
    return int(time.time())


def _is_expired(a: dict) -> bool:
    # DynamoDB TTL deletes expired items within ~48h in AWS; DynamoDB Local never does, so filter here too.
    return a.get("expires_at") is not None and a["expires_at"] <= _now()


# =====================================================================================
# Identity data (Lambda role): users, memberships, invites, rate limits
# =====================================================================================

def get_user_by_email(email: str) -> Optional[dict]:
    resp = get_table().get_item(Key={"PK": f"USER#{email.lower()}", "SK": "PROFILE"})
    return _from_dynamo(resp.get("Item")) if resp.get("Item") else None


def create_user(
    email: str, password_hash: str, full_name: str, phone: str, role: str, clinic_name: str = "", start: str = ""
) -> dict:
    """`start`: "" = signing in for the first time opens a clinic of their own. "team" (their clinic adds them) and "ask" (not said
    yet) = it does not (resolve_clinic)."""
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
        **({"start": start} if start else {}),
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


# ---------- clinic membership ----------
#   MEMBER#<user_id> / CLINIC#<clinic_id>   GSI1 CLINIC#<clinic_id>#STAFF / <user_id>
# A doctor's own clinic uses their user id as the clinic id, so repeated logins or two devices
# signing in at once always write the same records and can never make a duplicate clinic.

def _member_item(user: dict, clinic_id: str, role: str, status: str = "active", **extra) -> dict:
    return {
        "PK": f"MEMBER#{user['id']}", "SK": f"CLINIC#{clinic_id}",
        "GSI1PK": f"CLINIC#{clinic_id}#STAFF", "GSI1SK": user["id"],
        "type": "clinic_member", "clinic_id": clinic_id, "user_id": user["id"], "email": user["email"],
        "full_name": user.get("full_name", ""), "role": role, "status": status,
        "created_at": extra.pop("created_at", None) or now_iso(), "updated_at": now_iso(), **extra,
    }


def list_memberships(user_id: str) -> List[dict]:
    items = _query_all(KeyConditionExpression=Key("PK").eq(f"MEMBER#{user_id}"), ConsistentRead=True)
    return [_clean(i) for i in items]


def get_membership(user_id: str, clinic_id: str) -> Optional[dict]:
    resp = get_table().get_item(Key={"PK": f"MEMBER#{user_id}", "SK": f"CLINIC#{clinic_id}"}, ConsistentRead=True)
    return _clean(resp.get("Item"))


def put_membership(user: dict, clinic_id: str, role: str, status: str = "active", **extra) -> dict:
    item = _member_item(user, clinic_id, role, status, **extra)
    _put(item)
    return _clean(item)


def set_membership_status(user_id: str, clinic_id: str, status: str, role: Optional[str] = None) -> None:
    expr, values = "SET #s = :s, updated_at = :u", {":s": status, ":u": now_iso()}
    if role:
        expr += ", #r = :r"
        values[":r"] = role
    get_table().update_item(
        Key={"PK": f"MEMBER#{user_id}", "SK": f"CLINIC#{clinic_id}"},
        UpdateExpression=expr,
        ConditionExpression="attribute_exists(PK)",
        ExpressionAttributeNames={"#s": "status", **({"#r": "role"} if role else {})},
        ExpressionAttributeValues=values,
    )


def clinic_choices(user: dict) -> List[dict]:
    """Every clinic this person may open now: {clinic_id, since} with `member` (they belong to it) or `invite` (the clinic added
    their email and they did not come in yet). Clinics that removed them are not in it.

    Somebody who made an account before their clinic added them has a clinic of their own that was never set up. It is left out
    when there is another one."""
    members = {m["clinic_id"]: m for m in list_memberships(user["id"]) if m.get("status", "active") == "active"}
    out = [{"clinic_id": c, "member": m, "since": m.get("accepted_at") or m.get("created_at") or ""} for c, m in members.items()]
    out += [{"clinic_id": i["clinic_id"], "invite": i, "since": i.get("created_at") or ""}
            for i in pending_invites(user["email"]) if i["clinic_id"] not in members]
    own = members.get(user["id"])
    if own and len(out) > 1 and not _in_use(user, own):
        out = [c for c in out if c["clinic_id"] != user["id"]]
    return out


def _in_use(user: dict, own: dict) -> bool:
    clinic = ClinicRepo(own["clinic_id"], user["id"])
    return ((clinic.get_clinic_profile() or {}).get("status") == "completed" or clinic.has_patients()
            or any(m["user_id"] != user["id"] and m.get("status", "active") == "active" for m in clinic.list_staff()))


def open_clinic(user: dict, choice: dict) -> Optional[dict]:
    """The membership of a clinic from clinic_choices(). An invitation is accepted by it; None when the clinic took it back a
    moment ago."""
    if "invite" in choice:
        member = accept_invite(user, choice["invite"])
        if member is None:                                  # taken back, or just accepted on another device
            member = get_membership(user["id"], choice["clinic_id"])
            return member if member and member.get("status", "active") == "active" else None
        own = get_membership(user["id"], user["id"])
        if own and own.get("status", "active") == "active" and own["clinic_id"] != choice["clinic_id"] and not _in_use(user, own):
            set_membership_status(user["id"], own["clinic_id"], "left")
        return member
    m = choice["member"]
    if "status" not in m:  # made by an earlier version: fill in the new fields once
        m = put_membership(user, m["clinic_id"], m.get("role", "owner"), created_at=m.get("created_at"))
    return m


def remember_clinic(user: dict, clinic_id: str) -> None:
    """The next sign-ins open this clinic without asking, until they switch or another clinic adds them."""
    update_user(user["email"], {"last_clinic_id": clinic_id, "clinic_chosen_at": now_iso()})


def resolve_clinic(user: dict) -> Optional[dict]:
    """Which clinic a sign-in opens, and the person's role there.

    1. One clinic (as a member, or added by email): that one.
    2. Several: the one they chose last. None = they have to choose: they never did, the chosen one removed them, or a clinic
       added them since.
    3. None at all: a user who was removed from their clinics gets no access (raises PermissionError). Somebody who said that their
       clinic adds them, or did not say anything yet, waits (None). Any other new one runs their own clinic, whose id is their
       user id (owner)."""
    choices = clinic_choices(user)
    if len(choices) > 1:
        last = next((c for c in choices if c["clinic_id"] == user.get("last_clinic_id")), None)
        chosen_at = user.get("clinic_chosen_at") or ""
        if last is None or any("invite" in c and c is not last and c["since"] > chosen_at for c in choices):
            return None
        choices = [last]
    if choices:
        member = open_clinic(user, choices[0])
        return member or resolve_clinic(user)
    if list_memberships(user["id"]):
        raise PermissionError("access_revoked")
    if user.get("start"):
        return None
    return own_clinic(user)


def own_clinic(user: dict) -> Optional[dict]:
    """A clinic of their own. Doing it twice, or on two devices, makes one."""
    try:
        _put(_member_item(user, user["id"], "owner"), Attr("PK").not_exists())
    except Conflict:
        pass
    return get_membership(user["id"], user["id"])


# ---------- invites (an owner or admin adds a colleague by email) ----------
#   INVITE#<email> / CLINIC#<clinic_id>   GSI1 CLINIC#<clinic_id>#INVITES / <email>

def create_invite(clinic_id: str, clinic_name: str, email: str, role: str, invited_by: str, **more) -> dict:
    email = email.lower()
    invite = {"clinic_id": clinic_id, "clinic_name": clinic_name, "email": email, "role": role,
              "invited_by": invited_by, "status": "pending", "created_at": now_iso(), **more}
    _put({"PK": f"INVITE#{email}", "SK": f"CLINIC#{clinic_id}", "GSI1PK": f"CLINIC#{clinic_id}#INVITES",
          "GSI1SK": email, "type": "invite", **invite})
    return invite


def pending_invites(email: str) -> List[dict]:
    items = _query_all(KeyConditionExpression=Key("PK").eq(f"INVITE#{email.lower()}"), ConsistentRead=True)
    return [i for i in (_clean(x) for x in items) if i.get("status") == "pending"]


def pending_invite(email: str, clinic_id: str = "") -> Optional[dict]:
    for i in pending_invites(email):
        if not clinic_id or i["clinic_id"] == clinic_id:
            return i
    return None


def delete_invite(clinic_id: str, email: str) -> None:
    get_table().update_item(
        Key={"PK": f"INVITE#{email.lower()}", "SK": f"CLINIC#{clinic_id}"},
        UpdateExpression="SET #s = :s, updated_at = :u",
        ConditionExpression="attribute_exists(PK)",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={":s": "cancelled", ":u": now_iso()},
    )


def accept_invite(user: dict, invite: dict) -> Optional[dict]:
    """Joins the clinic with the designation the clinic gave. Both records change together, and only while the invite is still
    open: None when it was taken back a moment ago, or already used from another device."""
    now = now_iso()
    extra = {k: invite[k] for k in ("designation", "designation_title", "phone", "qualification", "experience_years", "staff_id")
             if invite.get(k)}
    named = {**user, "full_name": invite.get("full_name") or user.get("full_name") or user["email"].split("@")[0]}
    item = _member_item(named, invite["clinic_id"], invite["role"], invited_by=invite.get("invited_by", ""), accepted_at=now, **extra)
    table = get_table()
    try:
        table.meta.client.transact_write_items(TransactItems=[
            {"Update": {"TableName": table.name, "Key": {"PK": f"INVITE#{user['email']}", "SK": f"CLINIC#{invite['clinic_id']}"},
                        "UpdateExpression": "SET #s = :s, accepted_at = :t", "ConditionExpression": "#s = :open",
                        "ExpressionAttributeNames": {"#s": "status"},
                        "ExpressionAttributeValues": {":s": "accepted", ":t": now, ":open": "pending"}}},
            {"Put": {"TableName": table.name, "Item": _to_dynamo(item)}},
        ])
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "TransactionCanceledException":
            return None
        raise
    if not user.get("full_name"):       # they were not asked for it: the clinic wrote it when it added them
        user.update(update_user(user["email"], {"full_name": named["full_name"]}))
    return _clean(item)


def change_member(user_id: str, clinic_id: str, changes: dict, expected: Optional[int] = None) -> dict:
    """Changes some fields of a membership. `expected` = the access version that was on the screen: StaleVersion when somebody
    changed this person's access in between."""
    member = {**changes, "updated_at": now_iso()}
    names = {f"#k{i}": k for i, k in enumerate(member)}
    values = {f":v{i}": v for i, v in enumerate(member.values())}
    condition = "attribute_exists(PK)"
    if expected is not None:
        condition += " AND access_version = :e" if expected else " AND attribute_not_exists(access_version)"
        values.update({":e": expected} if expected else {})
    try:
        out = get_table().update_item(
            Key={"PK": f"MEMBER#{user_id}", "SK": f"CLINIC#{clinic_id}"}, ConditionExpression=condition,
            UpdateExpression="SET " + ", ".join(f"#k{i} = :v{i}" for i in range(len(member))),
            ExpressionAttributeNames=names, ExpressionAttributeValues=_to_dynamo(values), ReturnValues="ALL_NEW")
    except ClientError as exc:
        if _conditional_failed(exc):
            raise StaleVersion(get_membership(user_id, clinic_id)) from None
        raise
    return _clean(out["Attributes"])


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


# =====================================================================================
# Clinic data: everything below only touches keys inside one clinic
# =====================================================================================

class ClinicRepo:
    """Reads and writes for one clinic. Build it only from the signed-in session's clinic id."""

    def __init__(self, clinic_id: str, user_id: str = ""):
        self.clinic_id = clinic_id
        self.user_id = user_id
        self.t = tenancy.clinic_table(clinic_id)
        self.p = self.t.prefix

    # ----- keys -----
    def _patient_pk(self, pid: str) -> str:
        return f"{self.p}#PATIENT#{pid}"

    def _appt_pk(self, aid: str) -> str:
        return f"{self.p}#APPT#{aid}"

    def _slot_key(self, date: str, time_: str) -> dict:
        return {"PK": f"{self.p}#SLOT#{date}#{time_}", "SK": "SLOT"}

    def _get(self, pk: str, sk: str, consistent: bool = False) -> Optional[dict]:
        return self.t.get_item(Key={"PK": pk, "SK": sk}, ConsistentRead=consistent).get("Item")

    def _put(self, item: dict, condition=None, values: Optional[dict] = None) -> None:
        kwargs = {"Item": _to_dynamo(item)}
        if condition is not None:
            kwargs["ConditionExpression"] = condition
        if values:
            kwargs["ExpressionAttributeValues"] = _to_dynamo(values)
        try:
            self.t.put_item(**kwargs)
        except ClientError as exc:
            if _conditional_failed(exc):
                raise Conflict() from exc
            raise

    def _versioned_put(self, item: dict, old_version: Optional[int]) -> None:
        """Write `item` only if the stored record still has `old_version` (None = record made before versions)."""
        if old_version is None:
            cond, values = "attribute_exists(PK) AND attribute_not_exists(version)", None
        else:
            cond, values = "version = :v", {":v": old_version}
        try:
            self._put(item, cond, values)
        except Conflict:
            raise StaleVersion() from None

    @staticmethod
    def _check_expected(current: dict, expected: Optional[int]) -> None:
        if expected is not None and int(current.get("version") or 0) != int(expected):
            raise StaleVersion(current)

    # ----- patients -----
    def _patient_item(self, p: dict) -> dict:
        return {
            "PK": self._patient_pk(p["id"]),
            "SK": "PROFILE",
            "GSI1PK": f"{self.p}#PATIENT",
            "GSI1SK": f"{p['full_name'].lower()}#{p['id']}",
            "type": "patient",
            **p,
        }

    def create_patient(self, data: dict, created_by: str) -> dict:
        now = now_iso()
        patient = {**data, "id": new_id(), "clinic_id": self.clinic_id, "created_by": created_by,
                   "created_at": now, "updated_at": now, "updated_by": created_by, "version": 1}
        self._put(self._patient_item(patient), "attribute_not_exists(PK)")
        return patient

    def list_patients(self, include_trashed: bool = False) -> List[dict]:
        items = self.t.query_partition("GSI1PK", f"{self.p}#PATIENT", index="GSI1")
        patients = [_clean(i) for i in items]
        return [p for p in patients if not _is_expired(p) and (include_trashed or not p.get("expires_at"))]

    def get_patient(self, patient_id: str, consistent: bool = False) -> Optional[dict]:
        if not tenancy.valid_id(patient_id):
            return None
        patient = _clean(self._get(self._patient_pk(patient_id), "PROFILE", consistent))
        return None if patient is None or _is_expired(patient) else patient

    def _patient_has_other_records(self, patient_id: str, except_appt_id: str) -> bool:
        """True if the patient has anything besides this appointment: another live appointment,
        an assessment, plan or voice note. Such a patient is never put in the trash."""
        for appt in self.list_patient_appointments(patient_id, include_cancelled=True):
            if appt["id"] != except_appt_id and appt["status"] != "Cancelled":
                return True
        items = self.t.query_partition("PK", self._patient_pk(patient_id), ProjectionExpression="SK", Limit=5)
        return any(i["SK"] != "PROFILE" for i in items)

    def trash_days(self) -> int:
        """How long this clinic keeps cancelled appointments before they are deleted for good."""
        profile = _clean(self._get(self.p, "PROFILE")) or {}
        return profile.get("trash_days") or DEFAULT_TRASH_DAYS

    def trash_expiry(self) -> int:
        return int(time.time()) + self.trash_days() * 24 * 60 * 60

    def cancel_preview(self, appt: dict) -> dict:
        """What cancelling this appointment would do, so the app can warn first."""
        return {"patient_goes_too": not self._patient_has_other_records(appt["patient_id"], appt["id"]),
                "expires_at": self.trash_expiry()}

    def _set_patient_expiry(self, patient_id: str, expires_at: Optional[int]) -> None:
        """Puts a patient in the trash (expires_at = when DynamoDB deletes it) or takes it out (None)."""
        key = {"PK": self._patient_pk(patient_id), "SK": "PROFILE"}
        try:
            if expires_at is None:
                self.t.update_item(Key=key, UpdateExpression="REMOVE expires_at, trashed_at",
                                   ConditionExpression="attribute_exists(PK)")
            else:
                self.t.update_item(
                    Key=key,
                    UpdateExpression="SET expires_at = :e, trashed_at = :t",
                    ConditionExpression="attribute_exists(PK)",
                    ExpressionAttributeValues={":e": expires_at, ":t": now_iso()},
                )
        except ClientError as exc:
            if not _conditional_failed(exc):
                raise

    def keep_patient(self, patient_id: str) -> None:
        """Called whenever a patient gets new data, so a patient in the trash is taken back out."""
        item = self.t.get_item(Key={"PK": self._patient_pk(patient_id), "SK": "PROFILE"},
                               ProjectionExpression="expires_at").get("Item", {})
        if item.get("expires_at") is not None:
            self._set_patient_expiry(patient_id, None)

    def update_patient(self, patient_id: str, changes: dict, expected_version: Optional[int] = None,
                       user_id: str = "") -> Optional[dict]:
        patient = self.get_patient(patient_id, consistent=True)
        if patient is None:
            return None
        self._check_expected(patient, expected_version)
        old_version = patient.get("version")
        name_changed = "full_name" in changes and changes["full_name"] != patient["full_name"]
        patient.update(changes)
        patient.update({"updated_at": now_iso(), "updated_by": user_id or self.user_id,
                        "version": int(old_version or 0) + 1, "clinic_id": self.clinic_id})
        patient.pop("expires_at", None)
        patient.pop("trashed_at", None)
        self._versioned_put(self._patient_item(patient), old_version)
        if name_changed:  # keep the copy of the name on appointments in sync
            for appt in self.list_patient_appointments(patient_id, include_cancelled=True):
                appt["patient_name"] = patient["full_name"]
                self._put(self._appointment_item(appt))
        return patient

    # ----- appointments -----
    def _appointment_item(self, a: dict) -> dict:
        item = {
            "PK": self._appt_pk(a["id"]),
            "SK": "APPT",
            "GSI1PK": f"{self.p}#APPT",
            "GSI1SK": f"{a['date']}#{a['time']}#{a['id']}",
            "GSI2PK": self._patient_pk(a["patient_id"]),
            "GSI2SK": f"APPT#{a['date']}#{a['time']}#{a['id']}",
            "type": "appointment",
            **a,
        }
        if item.get("expires_at") is None:
            item.pop("expires_at", None)
        return item

    @staticmethod
    def _holds_slot(a: Optional[dict]) -> bool:
        """Only scheduled, not cancelled appointments own a time slot. Unscheduled requests have no date/time."""
        return bool(a) and a["status"] != "Cancelled" and bool(a.get("date")) and bool(a.get("time"))

    def _transact(self, ops: List[dict], slot_ops: int = 0) -> bool:
        """Write several items all-or-nothing. False: one of the first `slot_ops` operations (the booked times)
        met someone else's change, so look at the times again. A failed condition on any other raises StaleVersion."""
        try:
            self.t.transact_write(ops)
            return True
        except ClientError as exc:
            reasons = exc.response.get("CancellationReasons", [])
            if exc.response["Error"]["Code"] == "TransactionCanceledException":
                codes = [r.get("Code") for r in reasons]
                failed = [i for i, c in enumerate(codes) if c == "ConditionalCheckFailed"]
                if any(i >= slot_ops for i in failed):
                    raise StaleVersion() from exc
                if failed or "TransactionConflict" in codes:
                    return False
            raise

    def save_together(self, ops: List[dict]) -> None:
        """Several writes, all or nothing. StaleVersion when a condition fails."""
        for _ in range(3):
            if self._transact(ops):
                return
        raise StaleVersion()

    def _put_op(self, item: dict, condition: Optional[str] = None, values: Optional[dict] = None) -> dict:
        op = {"TableName": self.t.name, "Item": _to_dynamo(item)}
        if condition:
            op["ConditionExpression"] = condition
        if values:
            op["ExpressionAttributeValues"] = _to_dynamo(values)
        return {"Put": op}

    def _staff_day_key(self, date: str, staff_id: str) -> dict:
        return {"PK": f"{self.p}#SLOT#{date}#{staff_id}", "SK": "DAY"}

    def _slot_ops(self, pairs: List[Tuple[Optional[dict], dict]]) -> List[dict]:
        """The writes that give back the old times and take the new ones, for (old, new) appointments saved together.

        An appointment without staff owns its start time (one SLOT item). One with staff owns its minutes in that
        person's day (one DAY item), so two appointments of the same person can't overlap. Every write has a condition,
        which makes double booking impossible even when two people book at the same moment."""
        ops: List[dict] = []
        days: Dict[tuple, tuple] = {}   # (date, staff) -> (ids given back, minutes taken)
        times: Dict[tuple, Optional[dict]] = {}   # (date, time) without staff -> the appointment taking it, None = given back

        def slot(a):
            if not self._holds_slot(a):
                return None
            return a["date"], a["time"], a.get("staff_id") or "", appointment_minutes(a) if a.get("staff_id") else 0

        moves = [(slot(old), slot(new), new) for old, new in pairs if slot(old) != slot(new)]
        for before, after, new in moves:
            if before and before[2]:
                days.setdefault((before[0], before[2]), (set(), []))[0].add(new["id"])
            elif before:
                times.setdefault(before[:2], None)
            if after and after[2]:
                start = minute_of(after[1])
                days.setdefault((after[0], after[2]), (set(), []))[1].append((start, start + after[3], new))
            elif after:
                if times.get(after[:2]):
                    raise SlotTaken(new)
                times[after[:2]] = new
        saved_here = {f":m{i}": new["id"] for i, (_, _, new) in enumerate(moves)}
        ours = f"attribute_not_exists(PK) OR appt_id IN ({', '.join(saved_here)})"
        for (day, time_), new in times.items():
            key = self._slot_key(day, time_)
            if new is None:
                ops.append({"Delete": {"TableName": self.t.name, "Key": key, "ConditionExpression": ours,
                                       "ExpressionAttributeValues": saved_here}})
                continue
            holder = self._get(key["PK"], key["SK"], consistent=True)
            if holder and holder["appt_id"] not in saved_here.values():
                raise SlotTaken(new)
            ops.append(self._put_op({**key, "type": "slot", "appt_id": new["id"]}, ours, saved_here))
        for (day, staff_id), (frees, takes) in days.items():
            key = self._staff_day_key(day, staff_id)
            stored = _clean(self._get(key["PK"], key["SK"], consistent=True)) or {}
            booked = {k: v for k, v in (stored.get("booked") or {}).items() if k not in frees}
            for start, end, a in takes:
                if any(k != a["id"] and start < e and s < end for k, (s, e) in booked.items()):
                    raise SlotTaken(a)
                booked[a["id"]] = [start, end]
            # Not needed long after the day itself: DynamoDB then deletes it for free
            gone = int(datetime.fromisoformat(f"{day}T00:00:00+00:00").timestamp()) + 400 * 86400
            old_version = stored.get("day_version")
            item = {**key, "type": "staff_day", "booked": booked, "day_version": int(old_version or 0) + 1, "expires_at": gone}
            ops.append(self._put_op(item, "day_version = :v", {":v": old_version}) if old_version
                       else self._put_op(item, "attribute_not_exists(PK)"))
        return ops

    def save_appointments(self, pairs: List[Tuple[Optional[dict], dict]], more_ops: Optional[List[dict]] = None) -> List[dict]:
        """Saves (old, new) appointments with their times, all or nothing. `old` is None for a new appointment.
        `more_ops` are other writes that belong to the same step. Raises SlotTaken or StaleVersion."""
        for _ in range(6):
            slot_ops = self._slot_ops(pairs)
            ops = list(slot_ops)
            for old, new in pairs:
                item = self._appointment_item(new)
                if old is None:
                    ops.append(self._put_op(item, "attribute_not_exists(PK)"))
                elif old.get("version") is None:
                    ops.append(self._put_op(item, "attribute_exists(PK) AND attribute_not_exists(version)"))
                else:
                    ops.append(self._put_op(item, "version = :v", {":v": old["version"]}))
            if self._transact(ops + (more_ops or []), len(slot_ops)):
                return [new for _, new in pairs]
        raise SlotTaken(pairs[0][1])

    def new_appointment(self, data: dict, patient_name: str) -> dict:
        now = now_iso()
        return {**data, "id": new_id(), "clinic_id": self.clinic_id, "patient_name": patient_name,
                "created_at": now, "updated_at": now, "created_by": self.user_id, "version": 1}

    def changed_appointment(self, old: dict, changes: dict) -> dict:
        appt = {**old, **changes}
        if appt["status"] == "Cancelled":
            appt.setdefault("cancelled_at", now_iso())
            if not appt.get("expires_at"):  # already in the trash: its delete date never moves
                appt["expires_at"] = self.trash_expiry()
        else:
            appt.pop("expires_at", None)
            appt.pop("cancelled_at", None)
        appt.update({"updated_at": now_iso(), "updated_by": self.user_id, "clinic_id": self.clinic_id,
                     "version": int(old.get("version") or 0) + 1})
        return appt

    def create_appointment(self, data: dict, patient_name: str) -> dict:
        appt = self.new_appointment(data, patient_name)
        self.save_appointments([(None, appt)])
        self.keep_patient(appt["patient_id"])
        return appt

    def get_appointment(self, appt_id: str, consistent: bool = False) -> Optional[dict]:
        if not tenancy.valid_id(appt_id):
            return None
        appt = _clean(self._get(self._appt_pk(appt_id), "APPT", consistent))
        return None if appt is None or _is_expired(appt) else appt

    def list_appointments(self, include_cancelled: bool = False, date_from: str = "", date_to: str = "") -> List[dict]:
        sk = Key("GSI1SK").between(date_from, date_to + "#~") if date_from and date_to else None
        items = [_clean(i) for i in self.t.query_partition("GSI1PK", f"{self.p}#APPT", sk, index="GSI1")]
        return [a for a in items if not _is_expired(a) and (include_cancelled or a["status"] != "Cancelled")]

    def list_cancelled_appointments(self) -> List[dict]:
        items = [a for a in self.list_appointments(include_cancelled=True) if a["status"] == "Cancelled"]
        return sorted(items, key=lambda a: a.get("updated_at", ""), reverse=True)

    def list_patient_appointments(self, patient_id: str, include_cancelled: bool = False) -> List[dict]:
        items = self.t.query_partition("GSI2PK", self._patient_pk(patient_id), Key("GSI2SK").begins_with("APPT#"),
                                       index="GSI2", ScanIndexForward=False)
        appts = [_clean(i) for i in items]
        return [a for a in appts if not _is_expired(a) and (include_cancelled or a["status"] != "Cancelled")]

    def find_slot_conflict(self, date: str, time_: str, exclude_id: str = "", staff_id: str = "",
                           minutes: int = 0) -> Optional[dict]:
        """The appointment in the way of a booking, if any."""
        wanted = {"date": date, "time": time_, "staff_id": staff_id, "duration_minutes": minutes}
        return clash_in(self.list_appointments(date_from=date, date_to=date), wanted, {exclude_id})

    def update_appointment(self, appt_id: str, changes: dict, expected_version: Optional[int] = None) -> Optional[dict]:
        old = self.get_appointment(appt_id, consistent=True)
        if old is None:
            return None
        self._check_expected(old, expected_version)
        appt = self.changed_appointment(old, changes)
        self.save_appointments([(old, appt)])

        # A patient with nothing but this appointment goes to the trash with it, and comes back on restore.
        was_cancelled, is_cancelled = old["status"] == "Cancelled", appt["status"] == "Cancelled"
        if is_cancelled and not was_cancelled and not self._patient_has_other_records(appt["patient_id"], appt_id):
            self._set_patient_expiry(appt["patient_id"], appt["expires_at"])
        elif was_cancelled and not is_cancelled:
            self.keep_patient(appt["patient_id"])
        return appt

    # ----- clinical records (assessment, session plan, treatment plan) -----
    def save_clinical(self, kind: str, patient_id: str, session_number: int, data: dict, user_id: str,
                      expected_version: Optional[int] = None) -> dict:
        prefix = CLINICAL_KINDS[kind]
        sk = f"{prefix}#{session_number:04d}"
        pk = self._patient_pk(patient_id)
        existing = _clean(self._get(pk, sk, consistent=True))
        if existing:
            self._check_expected(existing, expected_version)
        elif expected_version:  # the app thinks it is editing a record that is gone
            raise StaleVersion(None)
        now = now_iso()
        record = {
            **data,
            "id": existing["id"] if existing else new_id(),
            "patient_id": patient_id,
            "clinic_id": self.clinic_id,
            "session_number": session_number,
            "created_at": existing["created_at"] if existing else now,
            "created_by": (existing or {}).get("created_by") or user_id,
            "updated_at": now,
            "updated_by": user_id,
            "version": int((existing or {}).get("version") or 0) + 1,
        }
        item = {"PK": pk, "SK": sk, "type": kind, **record}
        if existing is None:
            try:
                self._put(item, "attribute_not_exists(PK)")
            except Conflict:
                raise StaleVersion() from None
        else:
            self._versioned_put(item, existing.get("version"))
        self.keep_patient(patient_id)
        return _from_dynamo(_to_dynamo(record))

    def get_clinical(self, kind: str, patient_id: str, session_number: Optional[int] = None) -> Optional[dict]:
        prefix = CLINICAL_KINDS[kind]
        pk = self._patient_pk(patient_id)
        if session_number is not None:
            return _clean(self._get(pk, f"{prefix}#{session_number:04d}"))
        items = self.t.query_partition("PK", pk, Key("SK").begins_with(f"{prefix}#"), ScanIndexForward=False, Limit=1)
        return _clean(items[0]) if items else None

    def list_clinical(self, kind: str, patient_id: str) -> List[dict]:
        prefix = CLINICAL_KINDS[kind]
        items = self.t.query_partition("PK", self._patient_pk(patient_id), Key("SK").begins_with(f"{prefix}#"))
        return [_clean(i) for i in items]

    # ----- voice notes (each recording's transcript and AI clinical notes, many per session) -----
    def save_voice_note(self, patient_id: str, session_number: int, data: dict, user_id: str) -> dict:
        created = now_iso()
        note = {**data, "id": new_id(), "patient_id": patient_id, "clinic_id": self.clinic_id,
                "session_number": session_number, "created_at": created, "created_by": user_id}
        sk = f"VOICENOTE#{session_number:04d}#{created}#{note['id'][:8]}"
        self._put({"PK": self._patient_pk(patient_id), "SK": sk, "type": "voice_note", **note})
        self.keep_patient(patient_id)
        return _from_dynamo(_to_dynamo(note))

    def list_voice_notes(self, patient_id: str, session_number: Optional[int] = None) -> List[dict]:
        prefix = f"VOICENOTE#{session_number:04d}#" if session_number is not None else "VOICENOTE#"
        items = self.t.query_partition("PK", self._patient_pk(patient_id), Key("SK").begins_with(prefix))
        return [_clean(i) for i in items]

    # ----- scanned assessment sheets (the text of each page, plus one item per original picture) -----
    def create_scan(self, patient_id: str, session_number: int, pages: List[dict], user_id: str) -> dict:
        created = now_iso()
        scan = {"id": new_id(), "patient_id": patient_id, "clinic_id": self.clinic_id, "session_number": session_number,
                "pages": pages, "created_at": created, "created_by": user_id}
        sk = f"SCAN#{session_number:04d}#{created}#{scan['id']}"
        self._put({"PK": self._patient_pk(patient_id), "SK": sk, "type": "scan", **scan})
        self.keep_patient(patient_id)
        return {**scan, "saved_pages": []}

    def _find_scan(self, patient_id: str, scan_id: str) -> Optional[dict]:
        if not tenancy.valid_id(scan_id):
            return None
        items = self.t.query_partition("PK", self._patient_pk(patient_id), Key("SK").begins_with("SCAN#"))
        return next((i for i in items if i["id"] == scan_id), None)

    def get_scan(self, patient_id: str, scan_id: str) -> Optional[dict]:
        return _clean(self._find_scan(patient_id, scan_id))

    def list_scans(self, patient_id: str, session_number: Optional[int] = None) -> List[dict]:
        prefix = f"SCAN#{session_number:04d}#" if session_number is not None else "SCAN#"
        items = self.t.query_partition("PK", self._patient_pk(patient_id), Key("SK").begins_with(prefix))
        scans = [_clean(i) for i in items]
        for scan in scans:
            scan["saved_pages"] = sorted(int(n) for n in scan.pop("saved", None) or [])
        return scans

    def save_scan_page(self, patient_id: str, scan_id: str, number: int, image: bytes, content_type: str) -> bool:
        scan = self._find_scan(patient_id, scan_id)
        if scan is None:
            return False
        self.t.put_item(Item={"PK": self._patient_pk(patient_id), "SK": f"SCANPAGE#{scan_id}#{number:02d}",
                              "type": "scan_page", "content_type": content_type, "image": Binary(image)})
        self.t.update_item(Key={"PK": scan["PK"], "SK": scan["SK"]}, UpdateExpression="ADD saved :n",
                           ConditionExpression="attribute_exists(PK)", ExpressionAttributeValues={":n": {number}})
        return True

    def get_scan_page(self, patient_id: str, scan_id: str, number: int) -> Optional[dict]:
        if not tenancy.valid_id(scan_id):
            return None
        item = self._get(self._patient_pk(patient_id), f"SCANPAGE#{scan_id}#{number:02d}")
        return None if item is None else {"image": bytes(item["image"]), "content_type": item["content_type"]}

    def delete_scan(self, patient_id: str, scan_id: str) -> bool:
        scan = self._find_scan(patient_id, scan_id)
        if scan is None:
            return False
        for number in range(1, len(scan["pages"]) + 1):
            self.t.delete_item(Key={"PK": scan["PK"], "SK": f"SCANPAGE#{scan_id}#{number:02d}"})
        self.t.delete_item(Key={"PK": scan["PK"], "SK": scan["SK"]})
        return True

    # ----- clinic profile -----
    def get_clinic_profile(self, my_role: str = "owner") -> Optional[dict]:
        item = _clean(self._get(self.p, "PROFILE", consistent=True))
        if item is None:
            return None
        if "status" not in item:  # saved by the earlier Clinic Setup dialog: offer it as a pre-filled draft
            draft = _legacy_clinic_profile(item)
            draft.update({"id": self.clinic_id, "owner_id": self.clinic_id, "status": "draft", "onboarding_step": 1,
                          "created_at": item.get("updated_at") or now_iso(),
                          "updated_at": item.get("updated_at") or now_iso()})
            return {**draft, "my_role": my_role}
        return {**item, "my_role": my_role}

    def save_clinic_profile(self, user: dict, my_role: str, data: dict, status: str, onboarding_step: int = 5,
                            expected_version: Optional[int] = None) -> dict:
        """Create or update the clinic. `status` is "draft" (onboarding in progress) or "completed"."""
        existing = self.get_clinic_profile(my_role)
        raw_existing = _clean(self._get(self.p, "PROFILE", consistent=True))
        if existing and not existing.get("legacy"):
            self._check_expected(existing, expected_version)
        if "staff" not in data:       # the team has pages of its own (routes/clinic.py)
            data = {**data, "staff": (existing or {}).get("staff") or []}
        if "trash_days" not in data:  # sent by an app page opened before this setting existed: keep the choice
            data = {**data, "trash_days": (existing or {}).get("trash_days") or DEFAULT_TRASH_DAYS}
        now = now_iso()
        created = bool(existing) and not existing.get("legacy")
        old_version = (raw_existing or {}).get("version")
        profile = {
            **data,
            "id": self.clinic_id,
            "owner_id": existing["owner_id"] if created else user["id"],
            "status": status,
            "onboarding_step": onboarding_step,
            "created_at": existing["created_at"] if created else now,
            "updated_at": now,
            "updated_by": user["id"],
            "completed_at": (existing or {}).get("completed_at") or (now if status == "completed" else None),
            "version": int(old_version or 0) + 1,
        }
        item = {"PK": self.p, "SK": "PROFILE", "type": "clinic", **profile}
        if raw_existing is None:
            try:
                self._put(item, "attribute_not_exists(PK)")
            except Conflict:
                raise StaleVersion() from None
        else:
            self._versioned_put(item, old_version)
        name = (data.get("clinic") or {}).get("name", "")
        if status == "completed" and name and user.get("clinic_name") != name:
            update_user(user["email"], {"clinic_name": name})
        return {**_from_dynamo(_to_dynamo(profile)), "my_role": my_role}

    def drop_listed(self, keep) -> int:
        """Takes names off the old staff list, where nobody has an account. `keep(entry)` says who stays. Returns the new version."""
        item = _clean(self._get(self.p, "PROFILE", consistent=True)) or {}
        version = int(item.get("version") or 0)
        values = {":s": [t for t in item.get("staff") or [] if keep(t)], ":n": version + 1, ":u": now_iso()}
        try:
            self.t.update_item(Key={"PK": self.p, "SK": "PROFILE"}, UpdateExpression="SET staff = :s, version = :n, updated_at = :u",
                               ConditionExpression="version = :v" if version else "attribute_not_exists(version)",
                               ExpressionAttributeValues=_to_dynamo({**values, **({":v": version} if version else {})}))
        except ClientError as exc:
            if _conditional_failed(exc):
                raise StaleVersion() from exc
            raise
        return version + 1

    def clinic_name(self) -> str:
        item = _clean(self._get(self.p, "PROFILE")) or {}
        return (item.get("clinic") or {}).get("name") or item.get("clinic_name") or ""

    # ----- staff -----
    def list_staff(self) -> List[dict]:
        items = self.t.query_partition("GSI1PK", f"{self.p}#STAFF", index="GSI1")
        return [_clean(i) for i in items]

    def list_invites(self) -> List[dict]:
        items = self.t.query_partition("GSI1PK", f"{self.p}#INVITES", index="GSI1")
        return [i for i in (_clean(x) for x in items) if i.get("status") == "pending"]

    def has_patients(self) -> bool:
        return bool(self.t.query_partition("GSI1PK", f"{self.p}#PATIENT", index="GSI1", Limit=1))

    # ----- history of access changes (append-only) -----
    #   CLINIC#<c>#ACCESSLOG / <time>#<id>
    def log_access(self, entry: dict) -> None:
        at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        self._put({"PK": f"{self.p}#ACCESSLOG", "SK": f"{at}#{new_id()[:8]}", "type": "access_change", "at": at, **entry},
                  "attribute_not_exists(PK)")

    def list_access_log(self, limit: int = 300) -> List[dict]:
        items = self.t.query_partition("PK", f"{self.p}#ACCESSLOG", ScanIndexForward=False, Limit=limit)
        return [_clean(i) for i in items[:limit]]

    # ----- audit log -----
    def audit(self, action: str, actor: dict, target_type: str = "", target_id: str = "", **details) -> None:
        """Append-only record of who did what. Never updated or deleted by the app."""
        ts = datetime.now(timezone.utc)
        item = {
            "PK": f"{self.p}#AUDIT#{ts.strftime('%Y-%m')}",
            "SK": f"{ts.isoformat(timespec='milliseconds')}#{new_id()[:8]}",
            "type": "audit",
            "at": ts.isoformat(timespec="seconds"),
            "action": action,
            "actor_id": actor.get("user_id", ""),
            "actor_email": actor.get("email", ""),
            "session_id": actor.get("session_id", ""),
            "ip": actor.get("ip", ""),
            "target_type": target_type,
            "target_id": target_id,
            "details": {k: v for k, v in details.items() if v not in (None, "")},
        }
        self._put(item, "attribute_not_exists(PK)")

    def list_audit(self, month: str, limit: int = 200) -> List[dict]:
        items = self.t.query_partition("PK", f"{self.p}#AUDIT#{month}", ScanIndexForward=False, Limit=limit)
        return [_clean(i) for i in items[:limit]]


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
