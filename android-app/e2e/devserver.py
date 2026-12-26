"""Local copy of the Dr. Sakhi server for the APK end-to-end test (CI only).

Everything AWS (DynamoDB, Cognito) is faked in memory with moto, so the test never touches the live servers
and costs nothing. Run from the repo root:  python android-app/e2e/devserver.py
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.update(
    AWS_ACCESS_KEY_ID="test", AWS_SECRET_ACCESS_KEY="test", AWS_DEFAULT_REGION="ap-southeast-2",
    AUTH_PROVIDER="cognito", COGNITO_POOL_NAME="drsakhi-test", APP_ENV="local", AI_MOCK="true",
    PUBLIC_URL=os.environ.get("PUBLIC_URL", "http://10.0.2.2:8000"),
)

from moto import mock_aws  # noqa: E402

mock_aws().start()

import boto3  # noqa: E402

idp = boto3.client("cognito-idp", region_name="ap-southeast-2")
pool = idp.create_user_pool(PoolName="drsakhi-test", UsernameAttributes=["email"])["UserPool"]["Id"]
idp.create_user_pool_client(UserPoolId=pool, ClientName="drsakhi-test", ExplicitAuthFlows=["ALLOW_USER_PASSWORD_AUTH"])

from app import cognito, email_check  # noqa: E402

email_check._domain_accepts_mail = lambda domain: True  # no real DNS in CI
cognito.resend_verification = lambda email: None  # moto has no resend; the real one just emails a new link

import uvicorn  # noqa: E402

from app.main import create_app  # noqa: E402

uvicorn.run(create_app(), host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), log_level="warning")
