"""Create a staff account directly in the database (needed in prod, where sign up is off).

Usage (from backend/, with AWS credentials for the account):
    APP_ENV=prod DYNAMODB_TABLE=drsakhi-prod JWT_SECRET=unused-here-but-required-32-chars-min \
        python -m scripts.create_user --email you@clinic.com --name "Dr. Name" --role Admin

PowerShell: set each variable with $env:NAME="value" first. The password is asked for, never passed on the command line.
"""

import argparse
import getpass
import sys

from app import repository
from app.schemas import SignupRequest
from app.security import hash_password

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--email", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--phone", default="")
    p.add_argument("--role", default="Therapist", choices=["Admin", "Therapist", "Reception"])
    args = p.parse_args()
    password = getpass.getpass("Password (8+ chars, a letter and a number): ")
    if password != getpass.getpass("Repeat password: "):
        sys.exit("Passwords do not match")
    body = SignupRequest(email=args.email, password=password, full_name=args.name, phone=args.phone)
    try:
        user = repository.create_user(body.email, hash_password(password), body.full_name, body.phone, args.role)
    except repository.Conflict:
        sys.exit(f"{body.email} already has an account")
    print(f"Created {user['role']} account for {user['email']}")
