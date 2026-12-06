"""Create the DynamoDB table in DynamoDB Local (or wherever DYNAMODB_ENDPOINT_URL points).

Usage (from backend/):  python -m scripts.create_table [--seed]
In AWS the table is created by Terraform instead.
"""

import sys

from app import db
from app.config import get_settings

if __name__ == "__main__":
    s = get_settings()
    if not s.DYNAMODB_ENDPOINT_URL:
        sys.exit("Set DYNAMODB_ENDPOINT_URL (e.g. http://localhost:8001). AWS tables are managed by Terraform.")
    db.create_table()
    print(f"Table {s.DYNAMODB_TABLE} ready at {s.DYNAMODB_ENDPOINT_URL}")
    if "--seed" in sys.argv:
        from app.seed import DEMO_EMAIL, DEMO_PASSWORD, seed_demo_data

        seed_demo_data()
        print(f"Demo login: {DEMO_EMAIL} / {DEMO_PASSWORD}")
