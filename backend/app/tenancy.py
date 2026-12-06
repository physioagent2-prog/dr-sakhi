"""Clinic (tenant) isolation at the database level.

Every clinic's records live under partition keys that start with ``CLINIC#<clinic_id>``. Requests for a
clinic only ever get a table handle from ``clinic_table(clinic_id)``, which enforces that prefix twice:

1. In AWS (``TENANT_ROLE_ARN`` set) the handle uses short-lived credentials from STS AssumeRole with the
   session tag ``clinic_id``. The tenant role's IAM policy only allows DynamoDB calls whose partition key
   (``dynamodb:LeadingKeys``) is ``CLINIC#${aws:PrincipalTag/clinic_id}`` or starts with it, so DynamoDB
   itself refuses another clinic's rows, even if application code had a bug. This is DynamoDB's
   equivalent of PostgreSQL row-level security. STS is free.
2. Everywhere (also locally and in tests) ``GuardedTable`` checks the same prefix in Python before any
   call goes out, so a wrong key fails loudly in tests instead of leaking.
"""

import logging
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import boto3

from . import db
from .config import get_settings

logger = logging.getLogger("drsakhi.tenancy")

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


class TenantViolation(Exception):
    """A key outside the signed-in clinic was about to be used. Always a bug: never shown to users."""


def valid_id(value: str) -> bool:
    return bool(value) and bool(ID_RE.match(value))


def clinic_prefix(clinic_id: str) -> str:
    if not valid_id(clinic_id):
        raise TenantViolation(f"bad clinic id {clinic_id!r}")
    return f"CLINIC#{clinic_id}"


def _owned(value: Any, prefix: str) -> bool:
    return isinstance(value, str) and (value == prefix or value.startswith(prefix + "#"))


class GuardedTable:
    """A DynamoDB Table that only accepts partition keys inside one clinic."""

    def __init__(self, table, clinic_id: str):
        self._t = table
        self.clinic_id = clinic_id
        self.prefix = clinic_prefix(clinic_id)

    # -- checks --
    def _check(self, value: Any) -> None:
        if not _owned(value, self.prefix):
            raise TenantViolation(f"key {value!r} is outside {self.prefix}")

    def _check_item(self, item: dict) -> None:
        self._check(item.get("PK"))
        for k in ("GSI1PK", "GSI2PK"):
            if k in item:
                self._check(item[k])

    # -- table API used by the repository --
    @property
    def name(self) -> str:
        return self._t.name

    def get_item(self, **kw):
        self._check(kw["Key"]["PK"])
        return self._t.get_item(**kw)

    def put_item(self, **kw):
        self._check_item(kw["Item"])
        return self._t.put_item(**kw)

    def update_item(self, **kw):
        self._check(kw["Key"]["PK"])
        return self._t.update_item(**kw)

    def delete_item(self, **kw):
        self._check(kw["Key"]["PK"])
        return self._t.delete_item(**kw)

    def query_partition(self, pk_attr: str, pk_value: str, sk_condition=None, index: Optional[str] = None,
                        **kw) -> List[dict]:
        """All items in one partition (of the table or an index), paging through results."""
        from boto3.dynamodb.conditions import Key

        self._check(pk_value)
        cond = Key(pk_attr).eq(pk_value)
        if sk_condition is not None:
            cond = cond & sk_condition
        kwargs = {"KeyConditionExpression": cond, **kw}
        if index:
            kwargs["IndexName"] = index
        limit = kw.get("Limit")
        items: List[dict] = []
        while True:
            resp = self._t.query(**kwargs)
            items.extend(resp.get("Items", []))
            if "LastEvaluatedKey" not in resp or (limit and len(items) >= limit):
                return items
            kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]

    def transact_write(self, ops: List[dict]) -> None:
        for op in ops:
            body = next(iter(op.values()))
            if "Item" in body:
                self._check_item(body["Item"])
            else:
                self._check(body["Key"]["PK"])
        self._t.meta.client.transact_write_items(TransactItems=ops)


# ---------- scoped AWS credentials (one STS session per clinic, cached ~50 minutes) ----------

_cache: Dict[str, Tuple[float, Any]] = {}
_lock = threading.Lock()
_CACHE_MAX = 500
_SESSION_SECONDS = 3600


def _scoped_table(clinic_id: str):
    s = get_settings()
    now = time.time()
    with _lock:
        hit = _cache.get(clinic_id)
        if hit and hit[0] > now:
            return hit[1]
    sts = boto3.client("sts", region_name=s.AWS_REGION)
    creds = sts.assume_role(
        RoleArn=s.TENANT_ROLE_ARN,
        RoleSessionName=f"clinic-{clinic_id[:50]}",
        DurationSeconds=_SESSION_SECONDS,
        Tags=[{"Key": "clinic_id", "Value": clinic_id}],
    )["Credentials"]
    resource = boto3.resource(
        "dynamodb",
        region_name=s.AWS_REGION,
        aws_access_key_id=creds["AccessKeyId"],
        aws_secret_access_key=creds["SecretAccessKey"],
        aws_session_token=creds["SessionToken"],
    )
    table = resource.Table(s.DYNAMODB_TABLE)
    with _lock:
        if len(_cache) >= _CACHE_MAX:
            _cache.pop(min(_cache, key=lambda k: _cache[k][0]))
        _cache[clinic_id] = (now + _SESSION_SECONDS - 600, table)
    return table


def clinic_table(clinic_id: str) -> GuardedTable:
    raw = _scoped_table(clinic_id) if get_settings().TENANT_ROLE_ARN else db.get_table()
    return GuardedTable(raw, clinic_id)


def clear_cache() -> None:
    with _lock:
        _cache.clear()
