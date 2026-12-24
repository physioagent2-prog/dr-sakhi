import os

import pytest

os.environ.update(
    {
        "APP_ENV": "local",
        "USE_IN_MEMORY_DB": "false",
        "SEED_DEMO_DATA": "false",
        "DYNAMODB_TABLE": "drsakhi-test",
        "DYNAMODB_ENDPOINT_URL": "",
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
        "AWS_DEFAULT_REGION": "ap-southeast-2",
        "SERVE_WEB": "false",
    }
)

from fastapi.testclient import TestClient  # noqa: E402
from moto import mock_aws  # noqa: E402

from app import db  # noqa: E402
from app.config import get_settings  # noqa: E402

db.one_call_at_a_time()  # parallel requests against the fake database, see app/db.py


@pytest.fixture(autouse=True)
def fake_dns(monkeypatch):
    """No real DNS in tests: domains with 'nomail' in them don't accept mail, everything else does."""
    from app import email_check

    monkeypatch.setattr(email_check, "_domain_accepts_mail", lambda domain: "nomail" not in domain)


@pytest.fixture
def client():
    get_settings.cache_clear()
    with mock_aws():
        db.reset_table_cache()
        from app.main import create_app

        with TestClient(create_app()) as c:
            yield c
        db.reset_table_cache()


@pytest.fixture
def auth(client):
    r = client.post(
        "/api/auth/signup",
        json={"email": "therapist@example.com", "password": "Secret@123", "full_name": "Test Therapist"},
    )
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def patient(client, auth):
    r = client.post("/api/patients", headers=auth, json={"full_name": "Asha Mehta", "gender": "Female", "phone": "123"})
    assert r.status_code == 201, r.text
    return r.json()
