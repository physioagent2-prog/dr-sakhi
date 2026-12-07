"""Prints a signed link token, as the verification email would carry: python link_token.py verify a@b.com 60"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from app.security import create_purpose_token  # noqa: E402

print(create_purpose_token(sys.argv[1], sys.argv[2], int(sys.argv[3])))
