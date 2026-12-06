"""Write the OpenAPI document to docs/openapi.json (run from backend/)."""

import json

from app.config import ROOT_DIR
from app.main import app

if __name__ == "__main__":
    out = ROOT_DIR / "docs" / "openapi.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(app.openapi(), indent=2) + "\n")
    print(f"Wrote {out}")
