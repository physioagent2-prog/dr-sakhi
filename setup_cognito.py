#!/usr/bin/env python3
"""
setup_cognito.py — One-shot Cognito User Pool setup for Physio App
Run AFTER you have valid AWS credentials with Cognito + SES permissions.

Usage:
    python setup_cognito.py

Output:
    Prints COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID → paste into .env
"""
import boto3
import json
import sys
import os

REGION = "ap-southeast-2"
POOL_NAME = "physioapp-users"
CLIENT_NAME = "physioapp-mobile-client"

def get_or_create_user_pool(cognito):
    """Find existing pool by name or create new one."""
    # Check existing pools
    paginator = cognito.get_paginator("list_user_pools")
    for page in paginator.paginate(MaxResults=60):
        for pool in page["UserPools"]:
            if pool["Name"] == POOL_NAME:
                pool_id = pool["Id"]
                print(f"✅ Found existing Cognito User Pool: {pool_id}")
                return pool_id

    # Create new pool
    print(f"⚡ Creating new Cognito User Pool: {POOL_NAME}")
    resp = cognito.create_user_pool(
        PoolName=POOL_NAME,
        Policies={
            "PasswordPolicy": {
                "MinimumLength": 8,
                "RequireUppercase": True,
                "RequireLowercase": True,
                "RequireNumbers": True,
                "RequireSymbols": True,
                "TemporaryPasswordValidityDays": 7,
            }
        },
        # Allow users to sign in with email
        UsernameAttributes=["email"],
        # Auto-verify email
        AutoVerifiedAttributes=["email"],
        # Email config — Cognito built-in mailer (free, 50 emails/day limit)
        EmailConfiguration={
            "EmailSendingAccount": "COGNITO_DEFAULT",
        },
        # Account recovery via email
        AccountRecoverySetting={
            "RecoveryMechanisms": [
                {"Priority": 1, "Name": "verified_email"},
            ]
        },
        # Schema — custom attributes
        Schema=[
            {
                "Name": "full_name",
                "AttributeDataType": "String",
                "Mutable": True,
                "Required": False,
                "StringAttributeConstraints": {"MinLength": "2", "MaxLength": "150"},
            },
            {
                "Name": "role",
                "AttributeDataType": "String",
                "Mutable": True,
                "Required": False,
                "StringAttributeConstraints": {"MinLength": "2", "MaxLength": "50"},
            },
        ],
        # Verification message customization
        VerificationMessageTemplate={
            "DefaultEmailOption": "CONFIRM_WITH_CODE",
            "EmailMessage": (
                "Welcome to Move Better Physiotherapy!\n\n"
                "Your verification code is: {####}\n\n"
                "This code expires in 24 hours.\n\n"
                "If you did not request this, please ignore this email."
            ),
            "EmailSubject": "Move Better — Verify Your Email",
        },
        # User pool add-ons
        UserPoolAddOns={
            "AdvancedSecurityMode": "OFF",  # Keep OFF to avoid extra cost
        },
    )
    pool_id = resp["UserPool"]["Id"]
    print(f"✅ Created User Pool: {pool_id}")
    return pool_id


def get_or_create_app_client(cognito, pool_id):
    """Find existing app client or create new one."""
    # List existing clients
    resp = cognito.list_user_pool_clients(UserPoolId=pool_id, MaxResults=60)
    for client in resp["UserPoolClients"]:
        if client["ClientName"] == CLIENT_NAME:
            # Get full details to retrieve ClientId
            detail = cognito.describe_user_pool_client(
                UserPoolId=pool_id,
                ClientId=client["ClientId"],
            )
            client_id = detail["UserPoolClient"]["ClientId"]
            print(f"✅ Found existing App Client: {client_id}")
            return client_id

    # Create new client — NO client secret (public mobile/web app)
    print(f"⚡ Creating App Client: {CLIENT_NAME}")
    resp = cognito.create_user_pool_client(
        UserPoolId=pool_id,
        ClientName=CLIENT_NAME,
        GenerateSecret=False,  # Public client — no secret needed
        # Auth flows enabled
        ExplicitAuthFlows=[
            "ALLOW_USER_PASSWORD_AUTH",
            "ALLOW_USER_SRP_AUTH",
            "ALLOW_REFRESH_TOKEN_AUTH",
        ],
        # Token validity
        AccessTokenValidity=60,       # 60 minutes
        IdTokenValidity=60,           # 60 minutes
        RefreshTokenValidity=30,      # 30 days
        TokenValidityUnits={
            "AccessToken": "minutes",
            "IdToken": "minutes",
            "RefreshToken": "days",
        },
        # Prevent user existence errors (stops email enumeration)
        PreventUserExistenceErrors="ENABLED",
        # Read/write attributes
        ReadAttributes=[
            "email", "email_verified", "phone_number", "phone_number_verified",
            "name", "custom:full_name", "custom:role",
        ],
        WriteAttributes=[
            "email", "phone_number", "name", "custom:full_name", "custom:role",
        ],
    )
    client_id = resp["UserPoolClient"]["ClientId"]
    print(f"✅ Created App Client: {client_id}")
    return client_id


def create_user_groups(cognito, pool_id):
    """Create Admin and Patient groups."""
    for group_name, description, precedence in [
        ("Admin", "Physiotherapy clinic staff and doctors", 1),
        ("Patient", "Registered patients", 10),
    ]:
        try:
            cognito.create_group(
                UserPoolId=pool_id,
                GroupName=group_name,
                Description=description,
                Precedence=precedence,
            )
            print(f"✅ Created group: {group_name}")
        except cognito.exceptions.GroupExistsException:
            print(f"ℹ️  Group already exists: {group_name}")


def update_env_file(pool_id, client_id, region):
    """Append/update Cognito vars in .env file."""
    env_path = ".env"
    
    new_vars = {
        "COGNITO_USER_POOL_ID": pool_id,
        "COGNITO_CLIENT_ID": client_id,
        "COGNITO_REGION": region,
        "COGNITO_JWKS_URL": f"https://cognito-idp.{region}.amazonaws.com/{pool_id}/.well-known/jwks.json",
    }

    # Read existing .env
    existing_lines = []
    if os.path.exists(env_path):
        with open(env_path, "r") as f:
            existing_lines = f.readlines()

    # Build updated content
    updated_lines = []
    written_keys = set()
    for line in existing_lines:
        key = line.split("=")[0].strip() if "=" in line else None
        if key and key in new_vars:
            updated_lines.append(f"{key}={new_vars[key]}\n")
            written_keys.add(key)
        else:
            updated_lines.append(line)

    # Append any new keys not already in the file
    if not any(line.strip() == "" for line in updated_lines[-2:]):
        updated_lines.append("\n")
    updated_lines.append("# COGNITO AUTH\n")
    for key, val in new_vars.items():
        if key not in written_keys:
            updated_lines.append(f"{key}={val}\n")

    with open(env_path, "w") as f:
        f.writelines(updated_lines)

    print(f"\n✅ Updated .env with Cognito settings")


def main():
    print("=" * 60)
    print("Physio App — Cognito Setup Script")
    print("=" * 60)

    # Use credentials from .env if boto3 can't find them in env
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass

    cognito = boto3.client("cognito-idp", region_name=REGION)

    # Verify credentials work
    try:
        sts = boto3.client("sts", region_name=REGION)
        identity = sts.get_caller_identity()
        print(f"✅ AWS Identity: {identity['Arn']}")
    except Exception as e:
        print(f"❌ AWS credentials invalid: {e}")
        print("\nPlease:")
        print("  1. Go to IAM → Users → physioapp2026 → Security credentials")
        print("  2. Create new access key")
        print("  3. Update ~/.aws/credentials with new key/secret")
        sys.exit(1)

    # Setup Cognito
    pool_id = get_or_create_user_pool(cognito)
    client_id = get_or_create_app_client(cognito, pool_id)
    create_user_groups(cognito, pool_id)
    update_env_file(pool_id, client_id, REGION)

    print("\n" + "=" * 60)
    print("✅ COGNITO SETUP COMPLETE")
    print("=" * 60)
    print(f"\nCOGNITO_USER_POOL_ID={pool_id}")
    print(f"COGNITO_CLIENT_ID={client_id}")
    print(f"COGNITO_REGION={REGION}")
    print(f"COGNITO_JWKS_URL=https://cognito-idp.{REGION}.amazonaws.com/{pool_id}/.well-known/jwks.json")
    print("\nThese have been written to your .env file.")
    print("\nNext: python deploy_lambda.py ...")


if __name__ == "__main__":
    main()
