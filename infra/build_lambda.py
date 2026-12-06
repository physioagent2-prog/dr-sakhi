"""Build the Lambda zip: backend code + Python packages for Linux ARM + built web app.

Run from the repo root after `npm run build` in web/:
    python infra/build_lambda.py            (arm64, matches the Terraform default)
    python infra/build_lambda.py --arch x86_64
Works on Windows, macOS and Linux (pip downloads Linux wheels, nothing is compiled locally).
Output: infra/build/lambda.zip
"""

import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "infra" / "build"
PKG = BUILD / "package"
ZIP = BUILD / "lambda.zip"


def main() -> None:
    arch = sys.argv[sys.argv.index("--arch") + 1] if "--arch" in sys.argv else "arm64"
    platform = {"arm64": "manylinux2014_aarch64", "x86_64": "manylinux2014_x86_64"}[arch]
    dist = ROOT / "web" / "dist" / "index.html"
    if not dist.exists():
        sys.exit("web/dist is missing. Run `npm ci && npm run build` in web/ first.")

    shutil.rmtree(BUILD, ignore_errors=True)
    PKG.mkdir(parents=True)
    subprocess.check_call(
        [
            sys.executable, "-m", "pip", "install",
            "-r", str(ROOT / "backend" / "requirements.txt"),
            "--target", str(PKG),
            "--platform", platform,
            "--implementation", "cp",
            "--python-version", "3.12",
            "--only-binary=:all:",
            "--upgrade", "--quiet",
        ]
    )
    # boto3 is already in the Lambda runtime; leaving it out makes the zip much smaller.
    for name in list(PKG.iterdir()):
        if name.name.startswith(("boto3", "botocore", "s3transfer", "jmespath")) or name.name == "bin":
            shutil.rmtree(name) if name.is_dir() else name.unlink()

    shutil.copytree(ROOT / "backend" / "app", PKG / "app", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(ROOT / "web" / "dist", PKG / "web" / "dist")
    shutil.copytree(ROOT / "frontend", PKG / "frontend")  # Android app screens, served at /app/
    shutil.copy(ROOT / "VERSION", PKG / "VERSION")

    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in sorted(PKG.rglob("*")):
            if f.is_file() and "__pycache__" not in f.parts:
                zf.write(f, f.relative_to(PKG))
    print(f"Built {ZIP} ({ZIP.stat().st_size / 1_000_000:.1f} MB)")


if __name__ == "__main__":
    main()
