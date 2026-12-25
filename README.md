# Dr. Sakhi – physio clinic app

Version 1.0.0 · see [CHANGELOG.md](CHANGELOG.md)

| Part | Folder | Tech |
|---|---|---|
| API | `backend/` | Python 3.11+, FastAPI, DynamoDB, JWT |
| Web app | `web/` | React, TypeScript, Vite |
| Android app | `android-app/` | Kotlin, Jetpack Compose (native screens), see [android-app/README.md](android-app/README.md) |
| Old code (reference only) | `legacy/` | Supabase / Firebase / Cognito / RDS version |

Everything runs on your computer for free. No AWS account is needed for local development.

## Run it locally

You need **Python 3.11 or newer** and **Node.js 20 or newer**.

### 1. Start the backend (terminal 1)

Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
copy .env.example .env
uvicorn app.main:app --reload --port 8000
```

macOS / Linux:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

Check it at http://localhost:8000/api/health and browse the API at http://localhost:8000/api/docs.

> If PowerShell blocks `Activate.ps1`, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

### 2. Start the web app (terminal 2)

```bash
cd web
npm install
npm run dev
```

Open http://localhost:5173 and sign in with the demo account:

- Email: `demo@example.com`
- Password: `Demo1234`

### Where the data lives

`backend/.env` picks the database:

| Mode | Setting | Keeps data after restart? | Needs |
|---|---|---|---|
| In-memory (default) | `USE_IN_MEMORY_DB=true` | No, demo data is re-created | Nothing |
| DynamoDB Local | `USE_IN_MEMORY_DB=false` and `DYNAMODB_ENDPOINT_URL=http://localhost:8001` | Yes, in `.dynamodb/` | Docker Desktop |

For DynamoDB Local, run this once in the repo root, then restart the backend:

```bash
docker compose up -d
```

### One port for everything

`npm run build` in `web/` creates `web/dist`. The backend then serves the web app too, so
http://localhost:8000 shows the full app.

### Android app

The Android app talks to the same API. Debug builds use the test environment on AWS; to use a
backend on your computer, set **Server address** on the sign-in screen to `http://10.0.2.2:8000`
(emulator) or run `adb reverse tcp:8000 tcp:8000` and use `http://127.0.0.1:8000` (phone on USB).
Details: [android-app/README.md](android-app/README.md).

## Tests

| What | Command | Where |
|---|---|---|
| API unit/integration (pytest, fake DynamoDB) | `pytest` | `backend/` |
| Lint | `ruff check .` | `backend/` |
| Type check + build | `npm run build` | `web/` |
| Browser tests, desktop + phone size (Playwright) | `npx playwright install chromium` once, then `npm run test:e2e` | `web/` |
| Android unit + Compose UI tests | `./gradlew testDebugUnitTest` | `android-app/` |
| Load smoke test (k6) | `k6 run tests/load/smoke.js` | repo root, backend running |

Playwright starts the backend and web app by itself. It uses `python` from your PATH (activate the
backend virtualenv first, or set `PYTHON` to its path). GitHub Actions runs pytest, the build and Playwright on every pull request.

The rules that match scanned text to the form: `node --test tests/frontend/*.test.js`. The scanner itself, with a
simulated camera, is part of the web tests (`web/e2e/scan.spec.ts`).

## Environments and releases

| Environment | Where | Purpose |
|---|---|---|
| `local` | your computer | development |
| `test` | AWS, separate DynamoDB table and API | try every new version before release |
| `prod` | AWS | the live clinic |

A change goes: branch → pull request (CI must pass) → merge → deploy to **test** → check → tag a
version such as `v1.1.0` → deploy the same build to **prod**. The version number is in `VERSION`.
How to deploy to AWS with Terraform, and what it costs: [infra/README.md](infra/README.md).

## Settings

All backend settings are environment variables (see `backend/.env.example`). Outside `local` the
backend refuses to start without a real `JWT_SECRET` (32+ characters) and refuses the in-memory database.

The AI assistant uses Amazon Bedrock, which is **charged per request**, so it is off
(`AI_ENABLED=false`) until you turn it on.

**Voice assessments** (Assess → Voice notes: record or upload as often as needed, tap Proceed to see what was not
mentioned, continue) use Groq's **free** plan: Whisper for speech-to-text and a Llama model for the notes. No card is
needed; the free plan allows about 2,000 recordings and 8 hours of audio a day. Create a key at
https://console.groq.com/keys and set `GROQ_API_KEY` (locally in `backend/.env`; on AWS put
`groq_api_key = "gsk_..."` in `infra/envs/<env>/terraform.tfvars` and run `terraform apply`). Without a key the
voice option tells the doctor to fill the form manually. The audio is sent to Groq for transcription and is not
stored; each recording's transcript and notes are saved in DynamoDB under the patient and session
(`GET /api/patients/{id}/voice-notes`).

**Scanned assessments** (Assessment → "Scan paper assessment") need no settings and no paid service. Pages are read in
the browser by `frontend/js/scan-worker.js`: OpenCV.js finds and straightens the sheet, and PaddleOCR's PP-OCRv6 small
models (Apache-2.0, `frontend/ocr/`, rebuilt with `scripts/build_ocr_models.py`) read it through ONNX Runtime Web.
`frontend/js/scan-parse.js` then matches the lines to the form's fields with fixed rules, no AI. If `GROQ_API_KEY` is set, the text (never the
picture, and without the patient's name, address, phone number and email) is also sorted by meaning with `SCAN_PROMPT`
in `backend/app/services/voice.py`, for sheets with another layout; without the key the rules alone do it. The libraries come from
jsDelivr with pinned versions and integrity hashes; the first scan downloads about 20 MB, then the browser keeps it.
The original pages are saved in the same DynamoDB table (at most 300 KB a page, 10 pages a scan). The camera needs
https or `localhost`.

**Billing and invoice emails** (Billing tab): invoices, payments and PDFs need no settings. Emails go through Amazon SES,
a small charge per email, off until `SES_FROM_EMAIL` is set: [docs/BILLING.md](docs/BILLING.md).

## Project layout

```
backend/
  app/
    main.py          FastAPI app, routes, serves web/dist
    config.py        settings
    db.py            DynamoDB connection and table layout
    repository.py    all database reads and writes
    security.py      passwords (bcrypt) and JWT
    routes/          auth, patients, appointments, clinical records, dashboard, AI
    lambda_handler.py  AWS Lambda entry point
  scripts/           create_table.py, export_openapi.py
  tests/             pytest
web/
  src/pages/         screens
  src/components/    shared UI
  src/api.ts         API client
  e2e/               Playwright tests
docs/DOCUMENTS.md    PDF and Invoice Design: how the documents are made and changed
docs/openapi.json    API contract (regenerate: python -m scripts.export_openapi in backend/)
```
