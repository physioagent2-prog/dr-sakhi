#!/usr/bin/env python3
"""
fix_aws_credentials.py
Interactively updates ~/.aws/credentials and ~/.aws/config with new keys.
Also updates the .env file with new AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.

Usage:
    python fix_aws_credentials.py
"""
import os
import sys

AWS_DIR = os.path.expanduser("~/.aws")
CREDS_FILE = os.path.join(AWS_DIR, "credentials")
CONFIG_FILE = os.path.join(AWS_DIR, "config")
ENV_FILE = ".env"

REGION = "ap-southeast-2"

def main():
    print("=" * 60)
    print("AWS Credentials Updater for Physio App")
    print("=" * 60)
    print()
    print("Go to: AWS Console → IAM → Users → physioapp2026")
    print("       → Security credentials → Access keys → Create access key")
    print()
    
    access_key = input("Paste your NEW AWS Access Key ID: ").strip()
    secret_key = input("Paste your NEW AWS Secret Access Key: ").strip()
    
    if not access_key or not secret_key:
        print("❌ Both keys are required. Exiting.")
        sys.exit(1)
    
    if not access_key.startswith("AKIA") and not access_key.startswith("ASIA"):
        print(f"⚠️  Warning: Access key doesn't look like a standard IAM key (expected AKIA... or ASIA...)")
        confirm = input("Continue anyway? [y/N]: ").strip().lower()
        if confirm != "y":
            sys.exit(1)
    
    # Update ~/.aws/credentials
    os.makedirs(AWS_DIR, exist_ok=True)
    creds_content = f"[default]\naws_access_key_id = {access_key}\naws_secret_access_key = {secret_key}\n"
    with open(CREDS_FILE, "w") as f:
        f.write(creds_content)
    print(f"✅ Updated {CREDS_FILE}")
    
    # Update ~/.aws/config — IMPORTANT: set region to ap-southeast-2 not us-east-1
    config_content = f"[default]\nregion = {REGION}\noutput = json\n"
    with open(CONFIG_FILE, "w") as f:
        f.write(config_content)
    print(f"✅ Updated {CONFIG_FILE} (region = {REGION})")
    
    # Update .env file
    if os.path.exists(ENV_FILE):
        with open(ENV_FILE, "r") as f:
            lines = f.readlines()
        
        updated = []
        found_key = found_secret = False
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("AWS_ACCESS_KEY_ID="):
                updated.append(f"AWS_ACCESS_KEY_ID={access_key}\n")
                found_key = True
            elif stripped.startswith("AWS_SECRET_ACCESS_KEY="):
                updated.append(f"AWS_SECRET_ACCESS_KEY={secret_key}\n")
                found_secret = True
            elif stripped.startswith("AWS_REGION="):
                updated.append(f"AWS_REGION={REGION}\n")
            else:
                updated.append(line)
        
        if not found_key:
            updated.append(f"AWS_ACCESS_KEY_ID={access_key}\n")
        if not found_secret:
            updated.append(f"AWS_SECRET_ACCESS_KEY={secret_key}\n")
        
        with open(ENV_FILE, "w") as f:
            f.writelines(updated)
        print(f"✅ Updated {ENV_FILE}")
    
    # Verify
    print()
    print("Verifying credentials...")
    try:
        import boto3
        # Force reload credentials
        import botocore.session
        session = botocore.session.get_session()
        session._credentials = None
        
        sts = boto3.client(
            "sts",
            region_name=REGION,
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
        )
        identity = sts.get_caller_identity()
        print(f"✅ Credentials valid!")
        print(f"   Account: {identity['Account']}")
        print(f"   ARN:     {identity['Arn']}")
    except Exception as e:
        print(f"❌ Credentials verification failed: {e}")
        print("   Please check the keys and try again.")
        sys.exit(1)
    
    print()
    print("=" * 60)
    print("✅ CREDENTIALS UPDATED SUCCESSFULLY")
    print("=" * 60)
    print()
    print("Next steps:")
    print("  1. python setup_cognito.py          ← Create Cognito User Pool")
    print("  2. python apply_rds_migration.py    ← Add cognito_sub to RDS")
    print("  3. python deploy_lambda.py ...      ← Deploy updated backend")
    print()
    print("Also add these IAM permissions to physioapp2026 user:")
    print("  - AmazonCognitoPowerUser")
    print("  - AmazonSESFullAccess")
    print("  - AmazonSNSFullAccess")


if __name__ == "__main__":
    main()
