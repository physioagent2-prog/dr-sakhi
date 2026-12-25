"""DynamoDB connection and table setup.

One table holds every record (single-table design). Keys:

    PK / SK            main key, e.g. PATIENT#<id> / PROFILE
    GSI1PK / GSI1SK    lists by type, e.g. APPT / 2026-12-06#09:00#<id>
    GSI2PK / GSI2SK    lists by parent, e.g. PATIENT#<id> / APPT#2026-12-06#09:00

The same layout is created by Terraform in AWS (infra/), so keep them in sync.
"""

import logging
import threading
from typing import Optional

import boto3

from .config import get_settings

logger = logging.getLogger(__name__)

_table = None
_mock = None

# Smallest provisioned capacity; AWS always-free tier covers 25 RCU / 25 WCU in total.
_CAPACITY = {"ReadCapacityUnits": 2, "WriteCapacityUnits": 2}


def _resource():
    s = get_settings()
    kwargs = {"region_name": s.AWS_REGION}
    if s.DYNAMODB_ENDPOINT_URL:
        kwargs["endpoint_url"] = s.DYNAMODB_ENDPOINT_URL
        # DynamoDB Local accepts any credentials
        kwargs.setdefault("aws_access_key_id", "local")
        kwargs.setdefault("aws_secret_access_key", "local")
    return boto3.resource("dynamodb", **kwargs)


def start_in_memory_db() -> None:
    """Start an in-process fake DynamoDB (moto). Local development only."""
    global _mock
    if _mock is not None:
        return
    try:
        from moto import mock_aws
    except ImportError as exc:  # pragma: no cover
        raise RuntimeError(
            "USE_IN_MEMORY_DB=true needs the dev dependencies: pip install -r requirements-dev.txt"
        ) from exc
    _mock = mock_aws()
    _mock.start()
    one_call_at_a_time()
    logger.info("[db] Using in-memory DynamoDB (data resets on restart)")


def one_call_at_a_time() -> None:
    """The fake database is not safe for parallel requests: a conditional write could succeed twice, which the real
    DynamoDB never does. So its calls wait for each other."""
    from botocore.client import BaseClient

    lock, call = threading.RLock(), BaseClient._make_api_call

    def locked(self, operation_name, api_params):
        with lock:
            return call(self, operation_name, api_params)

    BaseClient._make_api_call = locked


def create_table(resource=None) -> None:
    s = get_settings()
    resource = resource or _resource()
    existing = [t.name for t in resource.tables.all()]
    if s.DYNAMODB_TABLE in existing:
        return
    logger.info("[db] Creating table %s", s.DYNAMODB_TABLE)
    attrs = ["PK", "SK", "GSI1PK", "GSI1SK", "GSI2PK", "GSI2SK"]
    table = resource.create_table(
        TableName=s.DYNAMODB_TABLE,
        KeySchema=[{"AttributeName": "PK", "KeyType": "HASH"}, {"AttributeName": "SK", "KeyType": "RANGE"}],
        AttributeDefinitions=[{"AttributeName": a, "AttributeType": "S"} for a in attrs],
        GlobalSecondaryIndexes=[
            {
                "IndexName": name,
                "KeySchema": [
                    {"AttributeName": f"{name}PK", "KeyType": "HASH"},
                    {"AttributeName": f"{name}SK", "KeyType": "RANGE"},
                ],
                "Projection": {"ProjectionType": "ALL"},
                "ProvisionedThroughput": _CAPACITY,
            }
            for name in ("GSI1", "GSI2")
        ],
        BillingMode="PROVISIONED",
        ProvisionedThroughput=_CAPACITY,
    )
    table.wait_until_exists()


def get_table():
    global _table
    if _table is None:
        _table = _resource().Table(get_settings().DYNAMODB_TABLE)
    return _table


def reset_table_cache() -> None:
    global _table
    _table = None


def check_health() -> Optional[str]:
    """Return None when the table is reachable, otherwise the error text."""
    try:
        get_table().load()
        return None
    except Exception as exc:  # noqa: BLE001
        return str(exc)
