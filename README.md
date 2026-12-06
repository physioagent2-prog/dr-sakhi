# Dr. Sakhi – physio clinic app

Version 1.0.0 · see [CHANGELOG.md](CHANGELOG.md)

| Part | Folder | Tech |
|---|---|---|
| API | `backend/` | Python 3.11+, FastAPI, DynamoDB, JWT |
| Web app | `web/` | React, TypeScript, Vite |
| Android app | `android-app/` | Kotlin, Jetpack Compose (WebView around the web app) |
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

### One port for everything (and for the Android app)

`npm run build` in `web/` creates `web/dist`. The backend then serves the web app too, so
http://localhost:8000 shows the full app. The Android app's WebView loads `http://127.0.0.1:8000`;
with a phone on USB run `adb reverse tcp:8000 tcp:8000` first.

## Tests

| What | Command | Where |
|---|---|---|
| API unit/integration (pytest, fake DynamoDB) | `pytest` | `backend/` |
| Lint | `ruff check .` | `backend/` |
| Type check + build | `npm run build` | `web/` |
| Browser tests, desktop + phone size (Playwright) | `npx playwright install chromium` once, then `npm run test:e2e` | `web/` |
| Load smoke test (k6) | `k6 run tests/load/smoke.js` | repo root, backend running |

Playwright starts the backend and web app by itself. It uses `python` from your PATH (activate the
backend virtualenv first, or set `PYTHON` to its path). GitHub Actions runs pytest, the build and Playwright on every pull request.

## Environments and releases

| Environment | Where | Purpose |
|---|---|---|
| `local` | your computer | development |
| `test` | AWS, separate DynamoDB table and API | try every new version before release |
| `prod` | AWS | the live clinic |

A change goes: branch → pull request (CI must pass) → merge → deploy to **test** → check → tag a
version such as `v1.1.0` → deploy the same build to **prod**. The version number is in `VERSION`.
The AWS part (Terraform and the deploy workflow) is the next step and is not in this version yet.

## Settings

All backend settings are environment variables (see `backend/.env.example`). Outside `local` the
backend refuses to start without a real `JWT_SECRET` (32+ characters) and refuses the in-memory database.

The AI assistant uses Amazon Bedrock, which is **charged per request**, so it is off
(`AI_ENABLED=false`) until you turn it on.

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
docs/openapi.json    API contract (regenerate: python -m scripts.export_openapi in backend/)
```
