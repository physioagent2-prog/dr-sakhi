# Dr. Sakhi: project handover

Written 23 December 2026, from `main` at commit `0b19614` (Android 2.2.0, server version 1.0.0).

This file is enough to understand, run, deploy and continue the project. It lists the **names and locations** of
secrets, never their values. The repository is public, so keep it that way.

**Contents:** [1 Summary](#1-summary) · [2 Do these first](#2-do-these-first) · [3 Architecture](#3-architecture) ·
[4 Repository map](#4-repository-map) · [5 Web frontend](#5-web-frontend) · [6 Android app](#6-android-app) ·
[7 Backend](#7-backend) · [8 Database](#8-database-dynamodb) · [9 Sign-in](#9-sign-in) ·
[10 Clinic onboarding](#10-clinic-onboarding-and-profile) · [11 Patients and appointments](#11-patients-appointments-and-assessments) ·
[12 Voice assessment](#12-voice-assessment) · [13 AI treatment planning](#13-ai-treatment-planning) ·
[14 Security, devices and team](#14-security-devices-and-team) · [15 Run locally](#15-run-it-locally) · [16 Tests and CI](#16-tests-and-ci) ·
[17 Deploy](#17-deploy-the-server) · [18 Settings and secrets](#18-settings-and-secrets) · [19 Costs](#19-costs) ·
[20 Known issues](#20-known-issues) · [21 Next steps](#21-next-steps) · [22 Troubleshooting](#22-troubleshooting) · [23 Project files](#23-project-files-outside-the-repo)

## 1. Summary

Dr. Sakhi is a clinic app for physiotherapists. A doctor signs up, describes the clinic, registers patients, books
sessions, records assessments by form or voice, and gets an AI-drafted treatment plan to edit, approve and export as PDF.
Many clinics share one server, and each sees only its own data.

| Item | Current state |
|---|---|
| Live (prod) app | https://j7em4nrajxjajaa4v44qqzvuwy0zjgzv.lambda-url.ap-southeast-2.on.aws/app/ |
| Test app | https://v6qir35r66hufrqd37psuno7vq0zxqqz.lambda-url.ap-southeast-2.on.aws/app/ |
| Android app | [2.2.0 APK](https://github.com/physioagent2-prog/dr-sakhi/releases/download/android-v2.2.0/DrSakhi-android-v2.2.0.apk), connected to prod, not on Google Play |
| Cloud | AWS Sydney (`ap-southeast-2`), created with Terraform |
| Last recorded prod deploy | 7 December 2026, the server code now in `main` |
| Last recorded test deploy | 6 December 2026 (redesign). Test is **behind** prod |
| Budget rule | Free tier or the cheapest option. Name any cost before adding it |

Live status was not re-checked for this document. Open `/api/health` on either address to check it.

## 2. Do these first

1. **Check the AWS account plan.** In AWS Billing, see whether the account is on the "Free plan". That plan ends after
   6 months or when its credits run out. AWS then closes the account, and deletes its data 90 days later unless it is
   upgraded ([AWS](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html)). Upgrading to the
   Paid plan keeps the always-free allowances, but usage beyond them is charged.
2. **Back up the deploy files** from the owner's PC to private storage: both `terraform.tfstate` and `terraform.tfvars`
   files (section 18). They exist nowhere else that we know of. Without the state, Terraform cannot manage the live servers.
3. **Back up the Android signing key.** If it is lost, no update can install over the current app.
4. **Decide on database backups.** Prod has deletion protection but no backups. Point-in-time recovery costs about
   USD 0.20 per GB a month, so cents at this size (section 17).
5. **Plan for Android developer verification**, which starts reaching every country in January 2027 (section 6).

## 3. Architecture

```
Android app (WebView)  ─┐
                        ├─ https ─> Lambda function URL ─> Lambda (Python 3.12, FastAPI)
Browser at /app/       ─┘                                    ├─> DynamoDB   all app data, one table
                                                             ├─> Cognito    passwords, emails, Google sign-in
                                                             ├─> Groq       voice to text, notes, backup AI
                                                             └─> Bedrock    main AI for treatment plans
```

- One Lambda per environment serves both the API and the web pages, so there is no separate web hosting.
- The Android app shows the same pages as the website. **A server deploy updates both, with no new APK.**
- Test and prod have separate Lambdas, tables, Cognito user pools and addresses.

## 4. Repository map

Repository: https://github.com/physioagent2-prog/dr-sakhi. Default branch: `main`, which holds all the work.

| Path | What it is |
|---|---|
| `frontend/` | **The product's screens**, plain HTML/CSS/JS, served at `/app/`. Edit this for UI changes |
| `backend/` | FastAPI server, scripts and tests |
| `android-app/` | Kotlin app that shows `frontend/` in a WebView |
| `infra/` | Terraform (`envs/test`, `envs/prod`, `modules/app`) and `build_lambda.py` |
| `web/` | Older React + TypeScript web app. Not the main UI, but the Lambda build needs it built |
| `docs/` | `SECURITY.md` (security design) and `openapi.json` (API contract) |
| `scripts/ai_smoke_test.py` | Live AI test, for the test server only |
| `tests/load/smoke.js` | k6 load test |
| `.github/workflows/` | CI, Android release, Android emulator test |
| `legacy/` | Old Supabase / Firebase / RDS version, reference only. Nothing uses it |

**Pull requests:** PR 1 is merged. PRs 2 to 9 still show as open, but every commit on their branches is already in `main`, so they can be closed.

## 5. Web frontend

There are two web apps in the repo, which is the easiest thing to get wrong:

- **`frontend/`** is what doctors use, on the web and in the Android app. It has no build step.
- **`web/`** is the earlier React app. When it is built, `/`, `/login` and `/signup` redirect to `/app/`, but other paths
  such as `/patients` still open it.

| File in `frontend/` | Purpose |
|---|---|
| `index.html` | All screens in one page |
| `js/api.js` | Calls the API and converts data between old screen shapes and the API. Keeps the access token in memory |
| `js/app.js` | Main logic: registration, assessments, patient view, voice recording, trash |
| `js/auth.js`, `js/errorMessages.js` | Sign-in screens and their wording |
| `js/clinic-profile.js` | Onboarding and Clinic Profile |
| `js/treatment-ai.js` | AI treatment planning |
| `js/account.js` | Team, and Devices & security |
| `js/android.js` | Bottom bar (Home, Register, Assess, Plan) and the More menu, used on the web too |
| `js/tour.js` | First-time tour, tips and Help centre |
| `js/scheduler-fix.js` | Booking window |
| `js/ui-kit.js`, `js/ui-enhance.js` | Icons, helpers and visual touches |
| `css/premium.css`, `css/webview-fix.css` | Current design, and the phone height fix. Loaded last, so they win |

**After changing a JS or CSS file, raise its `?v=` number in `index.html`.** This makes phones load the new copy.

The page also loads jsPDF, its table plugin and `marked` from public CDNs.

## 6. Android app

| Item | Value |
|---|---|
| App name / package | Dr. Sakhi / `com.movebetter.physio` (do not change the package, or updates stop installing) |
| Android support | Minimum SDK 24 (Android 7), target SDK 35 |
| Tools | Kotlin, Jetpack Compose, JDK 21, Android SDK 35 |
| Main files | `MainActivity.kt`, `ui/home/ClinicScreen.kt` (WebView, microphone, file picker, PDF saving), `data/storage/WebSession.kt` |
| Server address | Fixed at build time by `DRSAKHI_API_URL`. Releases use prod, local builds default to test |

### Versions

All four are on [GitHub Releases](https://github.com/physioagent2-prog/dr-sakhi/releases), marked "pre-release".

| Version | Date | Change |
|---|---|---|
| 2.0.0 | 6 Dec 2026 | First signed release |
| 2.1.0 | 6 Dec 2026 | Dr. Sakhi logo and name |
| 2.1.1 | 6 Dec 2026 | More reliable return from Google sign-in |
| **2.2.0** | 7 Dec 2026 | One shared sign-in, green logo, email link and "session expired" fixes. Rebuilt from `main` on 21 Dec |

### Signing key

- Key file: `drsakhi-release.jks`, alias `drsakhi`.
- Locations: project files folder `android-signing/`, plus copies of the key text and passwords in the `Dr.sakhi` folder on the owner's PC.
- GitHub builds read it from four repository secrets (section 18).
- Never commit it, and use the same key for every release.

### Release a new APK

Only needed when files in `android-app/` change.

1. Change `android-app/RELEASE_VERSION`, for example to `2.2.1`, and push.
2. The "Android release" workflow tests, builds, signs and publishes to a release tagged `android-v2.2.1`.
3. Install it over the old app on a phone and check sign-in.

A push from `main` makes a normal release, and one from another branch makes a pre-release. You can also run it by hand from the Actions tab.
The workflow raises the internal version code by itself.

### Build locally

```bash
cd android-app
./gradlew testDebugUnitTest assembleDebug     # Windows: gradlew.bat
```

A local build is signed with a debug key, so uninstall the released app before installing it.

### Android developer verification

Google will require apps to come from a registered developer, including APKs shared by link. It extends to every country
from January 2027, starting with the large app stores and widening over several months
([Help Net Security, November 2026](https://www.helpnetsecurity.com/2026/11/20/android-developer-verification-power-users/)).
Unregistered apps lose the normal install experience. A free limited account covers up to 50 devices. Check the current
rules and any fee at [Android developer verification](https://developer.android.com/developer-verification/guides) before choosing.

## 7. Backend

Python and FastAPI, in `backend/app/`. AWS starts it at `app.lambda_handler.handler`, which also handles Cognito's email trigger.
API docs are at `/api/docs` on any running server.

| File or folder | Purpose |
|---|---|
| `main.py`, `config.py` | App setup and page serving; every setting with its default |
| `routes/` | API endpoints, listed below |
| `repository.py`, `db.py` | Database reads and writes; table setup |
| `tenancy.py` | Keeps each clinic's data apart |
| `security.py`, `sessions.py` | Tokens and roles; signed-in devices |
| `cognito.py`, `email_check.py`, `error_messages.py` | Cognito calls and email text; email checks; sign-in messages |
| `services/voice.py` | Voice notes |
| `treatment/` | AI planning: `context`, `prompts`, `llm`, `service`, `store`, `pdf` |

| API prefix | Covers |
|---|---|
| `/api/auth` | Sign up, login, verify, reset, Google, refresh, devices, profile |
| `/api/clinic` | Profile, team, invites, audit log |
| `/api/patients` | Patients, assessments, session plans, older treatment plans, voice notes |
| `/api/appointments` | Booking, cancel, trash, restore |
| `/api/dashboard/stats` | Home screen numbers |
| `/api/treatment` | AI plans, sessions, chat, versions, document, PDF, usage |
| `/api/ai/chat` | Older general assistant. Needs its own `BEDROCK_MODEL_ID`, which Terraform does not set |
| `/api/health` | Status, version, environment and which features are on |

After an API change, run `python -m scripts.export_openapi` in `backend/` to update `docs/openapi.json`.

## 8. Database (DynamoDB)

One table per environment (`drsakhi-test`, `drsakhi-prod`) with keys `PK` / `SK` and two indexes, `GSI1` and `GSI2`.

| Partition key | Holds |
|---|---|
| `USER#<email>` | Account record |
| `MEMBER#<user>` | Which clinic a user belongs to, and their role |
| `INVITE#<email>`, `SESSION#<id>` | Team invites and signed-in devices |
| `RATE#...` | Rate limits and AI usage counters |
| `CLINIC#<clinic>` | Clinic profile |
| `CLINIC#<clinic>#PATIENT#<patient>` | Patient, assessments, voice notes, AI plans, sessions and chat |
| `CLINIC#<clinic>#APPT#<id>` | Appointment |
| `CLINIC#<clinic>#SLOT#<date>#<time>` | Lock that prevents double booking |
| `CLINIC#<clinic>#AUDIT#<month>` | Audit log |

- Full key layouts are in the comments at the top of `repository.py` and `treatment/store.py`.
- Items with `expires_at` are deleted automatically by DynamoDB.
- Capacity is fixed. Beyond it, requests slow down or fail instead of costing more.
- `scripts/migrate_tenancy.py` moved pre-clinic data on test. It is only needed for a table from before that change.

## 9. Sign-in

On AWS, Cognito holds passwords and sends emails. The backend then issues its own tokens. Locally, the backend checks
passwords itself, and email verification, password reset and Google are off.

**Email sign-up**
1. The server checks that the address can receive mail, then Cognito sends a "Verify your Dr. Sakhi email" message.
2. The link works for 7 days, even after "Send a new link". The waiting page moves on by itself.
3. Login is blocked until the email is verified. Password reset links last 1 hour.

Passwords need 8+ characters with upper and lower case, a number and a symbol.

**Google sign-in**
1. The app opens `/api/auth/google/start`, which goes through Cognito to Google.
2. Google returns to Cognito, then to `/api/auth/google/callback`.
3. On the web the user lands in `/app/` signed in. On Android it uses the phone's browser, then returns through
   `movebetter://auth`, with an "Open Dr. Sakhi" button as a fallback.

The Google OAuth client lives in the owner's Google Cloud project. Its redirect URI must equal
`terraform output google_redirect_uri` for that environment. Google is set up on prod. Test needs its own values to turn it on.

**Limits:** Cognito's free sender allows about 50 emails a day for the whole app. Phone OTP is not built, because SMS costs money.

## 10. Clinic onboarding and profile

The first sign-in opens a five-step setup, saved as a draft after each step:

1. Clinic information and hours
2. Clinical services
3. Rooms and amenities
4. Equipment
5. Team numbers, plus optional credentials, emergency readiness, home visits and capacity

Required: name, type, address, city, phone, working days, opening and closing times, one service, one treatment room and one physiotherapist.
A completed profile never shows onboarding again, and the guided tour starts next. Only the owner or an admin can edit it, under More > Clinic Profile.

**This data drives the AI:** plans may use only the listed equipment and the clinic's session length.
Code: `frontend/js/clinic-profile.js`, `backend/app/clinic_models.py`, `backend/app/routes/clinic.py`.

## 11. Patients, appointments and assessments

- Assessments are stored per patient and session number, by form or voice, as a draft or completed.
- Cancelled appointments stay in the trash for 7 days, then are deleted for good. Restore offers a new time if the old one is taken.
- If two people edit the same record, the second save is refused with "someone else changed this" instead of overwriting.

## 12. Voice assessment

1. In Assess, the doctor picks a patient and session, then **Voice notes**, and records or uploads audio (up to 4 MB).
2. Groq's `whisper-large-v3-turbo` turns the audio into text.
3. Groq's `openai/gpt-oss-120b` writes clinical notes in English. The prompt expects English mixed with Hindi or Gujarati.
4. The doctor checks the notes and saves the assessment.

The audio is sent to Groq and not stored by Dr. Sakhi. The transcript and notes are stored under the patient. The recording may contain
personal details the patient says aloud. If the notes step fails, the transcript is still kept. The limit is 60 recordings per user per hour.
Without `GROQ_API_KEY`, voice is off. Code: `backend/app/services/voice.py`, `backend/app/routes/voice.py`, `frontend/js/app.js`.

## 13. AI treatment planning

Flow: completed assessment > generate plan > doctor edits and reviews exercises > approve > Session 01 > record progress > next session > PDF.

- One plan per assessment. Sessions, chat and saved versions sit under it, and old versions can be restored.
- **The doctor decides.** AI output is a draft, chat suggestions change nothing until approved, and the PDF uses only the approved version.
- Code, not the AI, checks equipment, safe sets and reps, high pain, red flags and session timing. A flagged exercise blocks approval until resolved.
- The app sends age, gender, occupation, history and assessment, but not the name, phone or date of birth fields. Free-text notes are sent as typed,
  so doctors should not put names in them.

Models are tried in this order, and the next is used only when access to the previous one is refused:

| Order | Model | Where |
|---|---|---|
| 1 | Claude Haiku 5.5 (`au.anthropic.claude-haiku-5-5`), set by the Terraform variable `ai_model` | Bedrock, Australia |
| 2 | `openai.gpt-oss-120b-1:0` | Bedrock, US (Oregon) |
| 3 | `openai/gpt-oss-120b` | Groq free plan |

In early December AWS refused all Bedrock models while it verified the new account, so Groq was answering. The app retries Bedrock every
10 minutes and switches by itself. When a model is refused, the server log says `ai model ... not usable` and names the one tried next.

**Spending limits in code:** AI stops at an estimated USD 1.50 a month per environment, 15 generations and 60 chat messages a day per clinic.

## 14. Security, devices and team

[docs/SECURITY.md](https://github.com/physioagent2-prog/dr-sakhi/blob/main/docs/SECURITY.md) has the full design.

| Role | Patients and appointments | Clinical notes and AI | Clinic, team, audit log |
|---|---|---|---|
| Owner | Yes | Yes | Yes, and only the owner can make admins |
| Admin | Yes | Yes | Yes |
| Doctor | Yes | Yes | No |
| Front desk (`staff`) | Yes | **No** | No |

- **Clinic isolation:** the clinic comes from the signed-in session, never the request. A per-clinic AWS role makes DynamoDB itself refuse other clinics' data.
- **Sessions:** 15-minute access token in memory, plus a refresh cookie that changes on every use. Sign-out after 7 idle days or 30 days in total.
- **Devices & security:** see signed-in devices, sign out one or all, change password.
- **Team:** invite by email and role. The person joins at their next sign-in with that email. No invite email is sent, so tell them yourself.
  Removing someone signs out all their devices. Team changes ask for the password again.
- **Audit log:** who viewed or changed what, at `GET /api/clinic/audit`.

## 15. Run it locally

Free, with no AWS account or keys. You need Python 3.11+ and Node.js 20+.

```powershell
git clone https://github.com/physioagent2-prog/dr-sakhi.git
cd dr-sakhi\backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
copy .env.example .env
uvicorn app.main:app --reload --port 8000
```

On macOS or Linux, use `source .venv/bin/activate` and `cp .env.example .env`.

Open **http://localhost:8000/app/** and sign in with the demo account `demo@example.com` / `Demo1234`. This is the same UI as the Android app.

- Data resets on restart. To keep it, run `docker compose up -d` in the repo root and follow Option B in `.env`.
- For voice, put your own free Groq key in `.env` as `GROQ_API_KEY`.
- To try AI planning with sample answers at no cost, add `AI_MOCK=true` to `.env`.
- For the older React app, run `npm ci` then `npm run dev` in `web/` and open http://localhost:5173.

## 16. Tests and CI

| Test | Command | Folder |
|---|---|---|
| Backend (130 tests) | `pytest -q` | `backend/` |
| Python style | `ruff check .` | `backend/` |
| React type check and build | `npm run build` | `web/` |
| React browser tests | `npm run test:e2e` | `web/` |
| Android unit tests | `./gradlew testDebugUnitTest` | `android-app/` |

| GitHub workflow | Runs when |
|---|---|
| CI (`ci.yml`) | Every pull request and push to `main` |
| Android APK end-to-end (`android-e2e.yml`) | Pull requests touching the app, `frontend/` or `backend/app/`. Installs the APK in an emulator with a fake server |
| Android release (`android-release.yml`) | `RELEASE_VERSION` changes, a release is published, or by hand |

On 23 December the 130 backend tests and style check passed for this document. CI and the Android release last passed on `main` on 21 December.
There are no automated browser tests in CI for `frontend/` beyond the sign-in flows in the emulator test, so check other UI changes by hand.

## 17. Deploy the server

**GitHub never deploys the server.** It is done by hand from a computer with Terraform 1.6+, Python 3.11+, Node 20+, the AWS CLI signed in
(`aws configure`), and the Terraform state and `terraform.tfvars` files.

> Never run `terraform apply` from a fresh clone without copying in the existing `terraform.tfstate`. Terraform would think nothing exists.

```powershell
# 1. Build, from the repo root
git checkout main
git pull
cd web; npm ci; npm run build; cd ..
python infra/build_lambda.py            # creates infra/build/lambda.zip

# 2. Test server
cd infra/envs/test
terraform init
terraform plan -out tfplan
terraform apply tfplan
terraform output url

# 3. Live server, only after checking test
cd ../prod
terraform init
terraform plan -out tfplan
terraform apply tfplan
```

**Read the plan first.** A code update normally shows "0 to destroy". Stop if it would destroy or replace the DynamoDB table or the Cognito user pool.
Plans may also show a small change to the Google sign-in settings each time, which has been harmless so far. Delete `tfplan` afterwards, because it can contain secrets.

**Check after deploying:** `/api/health` says `ok`, `/app/` opens, sign-in works, and Google opens Google's page.
Then close and reopen the phone app.

**Roll back:** check out the previous good commit, rebuild and apply again. This restores code, not data.

**Logs:** `aws logs tail /aws/lambda/drsakhi-prod-api --since 15m --region ap-southeast-2`. Logs are kept for 14 days.

**Turn on backups (paid, cents a month):** set `point_in_time_recovery = true` in `infra/envs/prod/terraform.tfvars` and apply.

## 18. Settings and secrets

Never put values in git, chat or this file.

### Where secrets live

| Secret | Location | Used for |
|---|---|---|
| `groq_api_key` | `infra/envs/{test,prod}/terraform.tfvars` on the owner's PC | Voice and backup AI |
| `google_client_id`, `google_client_secret` | `infra/envs/prod/terraform.tfvars` | Google sign-in |
| `budget_email` | Both `terraform.tfvars` files | Cost alerts |
| `JWT_SECRET` | Made by Terraform; in `terraform.tfstate` and the Lambda settings | Signs tokens. Changing it signs everyone out |
| AWS access key | `.aws/credentials` in the owner's Windows user folder | Deploying |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | GitHub > Settings > Secrets and variables > Actions; originals in project files `android-signing/` | Signing the APK |
| Local values | `backend/.env`, copied from `.env.example` | Local development |

`terraform.tfvars`, `terraform.tfstate` and `.env` are git-ignored. Terraform copies the Groq key and other settings into the Lambda.

**For a new teammate:** no secret is needed for local work. To deploy, give them their own AWS IAM user, not the owner's key.
Only one person should deploy at a time, because the state file is not shared.

### Main server settings

`backend/app/config.py` lists every setting. Terraform sets these on AWS:

| Setting | Meaning |
|---|---|
| `APP_ENV` | `local`, `test` or `prod` |
| `DYNAMODB_TABLE`, `TENANT_ROLE_ARN` | Table name and the clinic isolation role |
| `AUTH_PROVIDER`, `COGNITO_POOL_NAME`, `COGNITO_DOMAIN`, `GOOGLE_SIGN_IN_ENABLED` | Sign-in |
| `ALLOW_SIGNUP`, `CORS_ORIGINS` | Open sign-up (on in test and prod) and allowed web origins |
| `SESSION_IDLE_DAYS`, `SESSION_MAX_DAYS` | Sign-out timing (7 and 30) |
| `AI_ENABLED`, `TREATMENT_AI_MODEL`, `AI_FALLBACK_MODEL`, `AI_FALLBACK_REGION`, `AI_GROQ_FALLBACK_MODEL` | AI switch and models |
| `AI_MONTHLY_BUDGET_USD`, `AI_DAILY_GENERATIONS_PER_CLINIC`, `AI_DAILY_CHATS_PER_CLINIC` | AI limits |
| `AI_PRICE_INPUT_PER_M`, `AI_PRICE_OUTPUT_PER_M`, `AI_MAX_OUTPUT_TOKENS` | Cost estimate and output cap. Update the prices if the model changes |
| `GROQ_API_KEY`, `SERVE_WEB`, `AUTO_CREATE_TABLE` | Groq key, page serving, table creation (off on AWS) |

Local-only settings: `USE_IN_MEMORY_DB`, `SEED_DEMO_DATA`, `DYNAMODB_ENDPOINT_URL`, `AI_MOCK`.
GitHub also accepts an optional `DRSAKHI_API_URL` repository variable to point release APKs at another server.

## 19. Costs

**Rule: free tier or the cheapest option, and name any cost before adding it.**

| Service | Free allowance | Our use |
|---|---|---|
| Lambda | 1M requests and 400,000 GB-seconds a month | Small |
| DynamoDB | 25 read + 25 write units, 25 GB | 21 + 21 units (prod 15, test 6). **Only 4 left** |
| Cognito | 10,000 monthly users | Small |
| CloudWatch Logs | 5 GB a month | Small |
| AWS Budgets | First 2 budgets | 2 defined, one in test and one in prod |
| GitHub Actions and Releases | Free for public repositories | All builds |
| Groq | Free plan with request limits | Voice and backup AI |
| **Bedrock** | **None, paid per request** | Capped in code at an estimated USD 1.50 a month per environment, so up to about USD 3 for test and prod together |

- Expected bill: USD 0 while Groq answers.
- The caps are estimates made by the app. Budget alerts only send email and do not stop spending: prod alerts at about USD 1, test at USD 1 and USD 2.
- **Groq limits:** Groq's [limits page](https://console.groq.com/docs/rate-limits) showed 100 requests a day for each of the two models when checked on
  22 December 2026, labelled as its Developer plan. That is lower than the README says. See the real limits for this key in the Groq console.
  All clinics on the same key share them.
- Costs that would come with growth: database backups (cents), Amazon SES for more than 50 emails a day (about USD 0.10 per 1,000), extra DynamoDB capacity, and paid Groq or Bedrock.

## 20. Known issues

| Issue | Effect | Suggested fix |
|---|---|---|
| Prod has no database backups | A bad delete or bug could lose patient data | Turn on point-in-time recovery |
| Terraform state is only on one PC | Losing it makes updates very hard | Private backup now; S3 state later (cents) |
| About 50 emails a day | Sign-ups can fail when many doctors join at once | Amazon SES |
| Groq limits are shared | Voice and AI can say "busy" or stop for the day | Get Bedrock working, or a paid Groq plan |
| Bedrock was blocked in December | Plans run on the backup model in the US | Check AWS account verification |
| Test server is behind prod | Testing there does not match prod | Deploy `main` to test |
| Old AWS resources may still be running | The old API was still live on 6 December, and an old RDS database could cost money | Review Lambda, API Gateway and RDS in AWS, then remove after a data check |
| Credentials used by the `legacy/` version | The repository is public, so treat any that were ever committed as exposed | Rotate them, or delete the old Supabase and Firebase projects |
| App still allows plain `http` traffic | Weaker than needed; releases use https | Allow http in debug builds only |
| Two web apps | Confusing, and React must be built for each deploy | Remove `web/` once nothing needs it |
| Libraries loaded from public CDNs | Those features depend on outside sites, and `marked` has no fixed version | Keep copies in `frontend/` |
| Prod has open sign-up | Anyone can create a clinic and use shared AI limits | Intended for now; `allow_signup = false` closes it |

**Out-of-date text in other files.** Where they differ, trust this document and the code:
- `README.md`: calls the Android app native screens, mentions a "Server address" box that was removed, and says a Llama model writes voice notes.
- `infra/README.md`: says prod sign-up is off and that each environment uses 6 + 6 units. Prod uses 15 + 15.
- `CHANGELOG.md`: still lists everything under 1.0.0 and does not mention Android 2.2.0.

## 21. Next steps

Work through these one at a time.

1. Finish the five actions in section 2.
2. Rotate or delete the old version's credentials and services.
3. Deploy `main` to test, so test matches prod.
4. Check whether Bedrock now works, using a plan on test.
5. Close PRs 2 to 9 and correct the out-of-date text above.
6. Test on several real phones: sign-up, Google, voice, AI plan, PDF and update over an older version.
7. Before wider use with real patients, get advice on privacy law, consent and sending health data to Groq and to AI services outside India.
8. Later: SES email, Google Play, phone OTP (paid), browser tests for `frontend/`.

## 22. Troubleshooting

| Problem | Check |
|---|---|
| Phone shows an old screen | Close the app fully and reopen. Was the `?v=` number raised? |
| "App not installed" | A debug or differently signed copy is installed. Uninstall it first |
| Verification email missing | Spam folder, then the 50-a-day limit, then "Send a new link" |
| Google sign-in fails | Google values in prod `terraform.tfvars`, and the redirect URI in Google Cloud |
| Voice says it is not set up | `voice_enabled` in `/api/health`. If false, `groq_api_key` is missing |
| AI says busy, or limit reached | Wait a minute for Groq; otherwise see `/api/treatment/usage` |
| `web/dist is missing` | Run `npm ci` and `npm run build` in `web/` |
| Data denied after a deploy | Look for `AccessDenied` in the logs. `tenant_isolation = false` in the environment's `main.tf` is a temporary fallback that leaves only code-level isolation |
| `git push` is refused | That GitHub account needs write access to the repository |
| Certificate errors on the deploy PC | Antivirus HTTPS scanning caused this before. Point `AWS_CA_BUNDLE` / `SSL_CERT_FILE` at its certificate; do not turn checks off |

## 23. Project files outside the repo

These are in the project's shared Files area, not in git.

| Folder | Contents |
|---|---|
| `android-release/` | APKs 2.0.0, 2.1.0 and 2.1.1, and logos. 2.2.0 is on GitHub Releases |
| `android-signing/` | **Private.** Signing key and passwords |
| `clinic-onboarding/`, `voice-assessment/`, `security/`, `login-fix/`, `screens/` | Screenshots of each feature. `login-fix/apk/` shows the 2.2.0 sign-in screens |
| `handoff/` | An old work-in-progress patch, no longer needed |
| `handover/` | This document |
