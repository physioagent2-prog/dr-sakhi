"""
deploy_lambda.py — Package and deploy Move Better FastAPI backend to AWS Lambda & API Gateway (HTTP API v2).

Usage:
    python deploy_lambda.py --role-arn arn:aws:iam::<ACCOUNT_ID>:role/physioapp-lambda-exec-role
"""

import argparse
import os
import shutil
import subprocess
import sys
import zipfile
import boto3
from dotenv import load_dotenv

load_dotenv(".env")

FUNCTION_NAME = "movebetter-physio-api"
API_NAME = "movebetter-physio-http-api"
BUILD_DIR = "build_lambda"
ZIP_PATH = "lambda_package.zip"

LAMBDA_REQUIREMENTS = [
    "fastapi",
    "uvicorn",
    "mangum",
    "supabase",
    "python-dotenv",
    "pydantic[email]",
    "pydantic-settings",
    "python-multipart",
    "PyJWT[crypto]",
    "passlib[bcrypt]",
    "boto3",
    "sqlalchemy",
    "psycopg2-binary",
]


def build_package():
    if os.path.exists(BUILD_DIR):
        shutil.rmtree(BUILD_DIR)
    os.makedirs(BUILD_DIR, exist_ok=True)

    print("[1/4] Installing Linux x86_64 Python dependencies for Lambda (Python 3.12)...")
    cmd = [
        sys.executable, "-m", "pip", "install",
        "--target", BUILD_DIR,
        "--platform", "manylinux2014_x86_64",
        "--implementation", "cp",
        "--python-version", "3.12",
        "--only-binary=:all:",
        "--upgrade",
        *LAMBDA_REQUIREMENTS,
    ]
    subprocess.check_call(cmd)

    print("[2/4] Copying backend/ package...")
    shutil.copytree(
        "backend",
        os.path.join(BUILD_DIR, "backend"),
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo"),
    )

    print(f"[3/4] Creating {ZIP_PATH}...")
    if os.path.exists(ZIP_PATH):
        os.remove(ZIP_PATH)
    with zipfile.ZipFile(ZIP_PATH, "w", zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(BUILD_DIR):
            for f in files:
                full_path = os.path.join(root, f)
                arcname = os.path.relpath(full_path, BUILD_DIR)
                zf.write(full_path, arcname)

    size_mb = os.path.getsize(ZIP_PATH) / (1024 * 1024)
    print(f"Package created: {ZIP_PATH} ({size_mb:.2f} MB)")


def deploy_aws(role_arn: str):
    region = os.getenv("AWS_REGION", "ap-southeast-2")
    ak = os.getenv("AWS_ACCESS_KEY_ID")
    sk = os.getenv("AWS_SECRET_ACCESS_KEY")

    lam = boto3.client("lambda", region_name=region, aws_access_key_id=ak, aws_secret_access_key=sk)
    apigw = boto3.client("apigatewayv2", region_name=region, aws_access_key_id=ak, aws_secret_access_key=sk)

    env_vars = {
        "APP_NAME": os.getenv("APP_NAME", "Move Better Physiotherapy Clinic"),
        "DEBUG": "False",
        "SUPABASE_URL": os.getenv("SUPABASE_URL", ""),
        "SUPABASE_KEY": os.getenv("SUPABASE_KEY", ""),
        "SUPABASE_JWT_SECRET": os.getenv("SUPABASE_JWT_SECRET", ""),
        "AUDIO_BUCKET": os.getenv("AUDIO_BUCKET", "physio-audio"),
        "AWS_RDS_ENDPOINT": os.getenv("AWS_RDS_ENDPOINT", ""),
        "AWS_RDS_PORT": os.getenv("AWS_RDS_PORT", "5432"),
        "AWS_RDS_DB_NAME": os.getenv("AWS_RDS_DB_NAME", "postgres"),
        "AWS_RDS_USER": os.getenv("AWS_RDS_USER", "postgres"),
        "AWS_RDS_PASSWORD": os.getenv("AWS_RDS_PASSWORD", ""),
        "AWS_RDS_REGION": os.getenv("AWS_RDS_REGION", region),
        "AWS_S3_BUCKET_NAME": os.getenv("AWS_S3_BUCKET_NAME", ""),
        "BEDROCK_MODEL_ID": os.getenv("BEDROCK_MODEL_ID", ""),
    }

    with open(ZIP_PATH, "rb") as f:
        zip_bytes = f.read()

    print(f"[4/4] Deploying Lambda function '{FUNCTION_NAME}' in {region}...")
    try:
        lam.get_function(FunctionName=FUNCTION_NAME)
        resp = lam.update_function_code(FunctionName=FUNCTION_NAME, ZipFile=zip_bytes)
        waiter = lam.get_waiter("function_updated_v2")
        waiter.wait(FunctionName=FUNCTION_NAME)
        resp = lam.update_function_configuration(
            FunctionName=FUNCTION_NAME,
            Role=role_arn,
            Handler="backend.handler.handler",
            Runtime="python3.12",
            Timeout=30,
            MemorySize=512,
            Environment={"Variables": env_vars},
        )
        fn_arn = resp["FunctionArn"]
        print("Updated existing Lambda:", fn_arn)
    except lam.exceptions.ResourceNotFoundException:
        resp = lam.create_function(
            FunctionName=FUNCTION_NAME,
            Runtime="python3.12",
            Role=role_arn,
            Handler="backend.handler.handler",
            Code={"ZipFile": zip_bytes},
            Timeout=30,
            MemorySize=512,
            Environment={"Variables": env_vars},
        )
        fn_arn = resp["FunctionArn"]
        print("Created new Lambda:", fn_arn)

    # Create or reuse API Gateway HTTP API v2
    apis = apigw.get_apis().get("Items", [])
    existing = next((a for a in apis if a["Name"] == API_NAME), None)
    if existing:
        api_id = existing["ApiId"]
        api_endpoint = existing["ApiEndpoint"]
        print("Reusing existing API Gateway:", api_endpoint)
    else:
        api = apigw.create_api(
            Name=API_NAME,
            ProtocolType="HTTP",
            Target=fn_arn,
            CorsConfiguration={
                "AllowOrigins": ["*"],
                "AllowMethods": ["*"],
                "AllowHeaders": ["*"],
            },
        )
        api_id = api["ApiId"]
        api_endpoint = api["ApiEndpoint"]
        print("Created API Gateway:", api_endpoint)

    account_id = boto3.client("sts", region_name=region, aws_access_key_id=ak, aws_secret_access_key=sk).get_caller_identity()["Account"]
    try:
        lam.add_permission(
            FunctionName=FUNCTION_NAME,
            StatementId="apigateway-invoke",
            Action="lambda:InvokeFunction",
            Principal="apigateway.amazonaws.com",
            SourceArn=f"arn:aws:execute-api:{region}:{account_id}:{api_id}/*",
        )
    except lam.exceptions.ResourceConflictException:
        pass

    print(f"\nDEPLOYMENT COMPLETE! Live API URL: {api_endpoint}")
    print(f"Health check: {api_endpoint}/api/health")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--role-arn", help="IAM Role ARN for Lambda execution")
    parser.add_argument("--build-only", action="store_true", help="Only build the ZIP package")
    args = parser.parse_args()

    build_package()
    if not args.build_only:
        if not args.role_arn:
            print("ERROR: --role-arn is required to deploy to AWS Lambda.")
            sys.exit(1)
        deploy_aws(args.role_arn)
