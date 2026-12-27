# Security model: clinics, sessions and data

DoctorSakhi serves many clinics from one AWS account and one DynamoDB table. This page explains
how one clinic's data is kept away from every other clinic, how sign-in works, and how to roll the
changes out safely. Everything here uses free AWS features (IAM, STS, DynamoDB, Lambda).

## 1. Clinics, users and roles

| Thing | Id | Where |
|---|---|---|
| Clinic | `clinic_id` (the owner's user id for a doctor's own clinic) | `CLINIC#<clinic_id> / PROFILE` |
| User (doctor or staff) | `user_id` | `USER#<email> / PROFILE` |
| Membership (user in clinic, with role) | — | `MEMBER#<user_id> / CLINIC#<clinic_id>` |
| Invite (add a colleague by email) | — | `INVITE#<email> / CLINIC#<clinic_id>` |

One account can belong to several clinics, and works in exactly one of them at a time:

- A session belongs to one clinic. Its records, permissions and colours all come from that clinic, never from the request.
- With several clinics and no choice yet, signing in opens a session **without** a clinic. It ends after 15 minutes and can
  only list the person's own clinics (`GET /api/auth/clinics`) and choose one (`POST /api/auth/clinics/choose`). Every other
  request is refused with `choose_clinic`. The choice is remembered (`last_clinic_id`).
- **Switch Clinic** (`POST /api/auth/clinics/switch`) ends the session. The other clinic opens after a new sign-in.
- When a clinic removes somebody, their next request is refused with `access_revoked` and every session in that clinic is
  over. An open app asks every 30 seconds, so nobody keeps a page open for longer. The account and its other clinics stay.
  The audit log keeps `staff.removed` and `access.revoked`.

What a person may do is a list of single permissions (`backend/app/permissions.py`, the only place they are defined):

1. The clinic gives every staff member a designation (Physiotherapist, Front desk, Billing executive, ...). Each has usual permissions.
2. The owner switches single permissions on or off for one person under **More > Staff Access & Permissions**. Only the
   differences are saved, on that person's membership (`overrides`), so two people with the same designation never affect
   each other. The owner always has everything, and nobody can change their own access.
3. Every change is written to the access history (who, when, which switch, reason), which can't be edited.
4. A change counts from the person's next request: the server reads the membership each time, never a list from the app. The
   answer carries `X-Access-Version`, so an open app updates its menus without a new sign-in.

People without "See all patients" see only the patients whose plan or appointments are theirs, in lists, search, counts and PDFs.

Recovery updates are never overwritten: a correction is a new entry with a reason, and the first text stays readable. The
staff member, plan, session and time of an update come from the appointment, never from the request.

Patient feedback (`/feedback/...`) is the only page without a sign-in. Its link is signed, works for one patient and one answer,
ends after 60 days, and shows only the clinic's name, logo and the patient's first name.

Somebody who signs up as "I own a clinic" gets their own clinic. "My clinic added me" (and a first Google sign-in, until they say
that they own one) gives nothing by itself: the session has no clinic, and only the list of clinics that added the email is open to it. An owner or admin adds a colleague by email in one place,
**Clinic Profile > Team**; the colleague joins the clinic the next time they sign in or sign up with that email. Names from the older
staff list have no access: they are listed there until somebody gives each of them access, or takes them off.

## 2. How isolation is enforced

1. **Identity comes from the server, never the request.** The access token names a server-side
   session; the session holds the user, clinic and role. A `clinic_id`, `user_id` or `created_by` in a
   URL, query or body is ignored. A forged or edited token fails its signature check, and even a validly
   signed token is resolved through the session record, so it can't name another clinic.
2. **Every clinic record's key starts with `CLINIC#<clinic_id>`**: patients, clinical records,
   voice notes, scanned pages, appointments, time-slot locks, invoices, payments, emailed PDFs and the audit log. The repository builds keys only from the
   session's clinic id, so another clinic's patient id is simply *not found* (404). IDs in URLs must match
   `[A-Za-z0-9_-]{1,64}`.
3. **Database-level row isolation (DynamoDB's equivalent of PostgreSQL RLS).** Clinic data is read and
   written with short-lived credentials from STS `AssumeRole` on the role `drsakhi-<env>-clinic-data`, with
   the session tag `clinic_id=<id>`. That role's IAM policy allows DynamoDB calls only when every partition
   key (`dynamodb:LeadingKeys`) is `CLINIC#${aws:PrincipalTag/clinic_id}` or starts with
   `CLINIC#${aws:PrincipalTag/clinic_id}#`. The Lambda's own role can only touch identity keys
   (`USER#`, `MEMBER#`, `INVITE#`, `SESSION#`, `USERSESSIONS#`, `RATE#`), so it cannot read patient data
   directly at all. A bug in application code still can't cross clinics: AWS refuses the call.
4. **Same check in code.** `tenancy.GuardedTable` refuses any key outside the clinic before a call is
   made (this is what protects local development and the tests, where IAM doesn't run).
5. **Permissions** are checked on each route (`require("billing.create")`), and sensitive team changes need the password
   entered within the last 10 minutes (`require_recent_auth`, answered by `POST /api/auth/reauth`).

## 3. Sign-in and sessions

| | |
|---|---|
| Access token | JWT, 15 minutes, kept **in memory only** (never localStorage) |
| Refresh token | `<session>.<secret>`, browser: `drsakhi_rt` cookie, `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`. Android: handed to the WebView's cookie jar. Only a SHA-256 hash is stored. |
| Rotation | Every refresh issues a new secret. Re-using an old one revokes the session (theft), except within 20 s, which is two tabs refreshing at once. |
| Idle timeout | 7 days without use (`SESSION_IDLE_DAYS`) |
| Maximum lifetime | 30 days after sign-in (`SESSION_MAX_DAYS`) |
| Revocation | Every API request checks the session, so logout, "sign out all devices", password change, password reset and removal from a clinic take effect on the next request. An account disabled in Cognito is caught at the next refresh (within 15 minutes). |
| CSRF | The cookie is SameSite=Strict and `/api/auth/refresh` also needs the `X-Requested-With` header (a cross-site page can't send it without a CORS preflight, which is refused). |

Page reloads, new tabs and app restarts call `/api/auth/refresh` and continue without the password.
Tabs share one refresh at a time (Web Locks), and a BroadcastChannel makes every tab leave when one
signs out or another account signs in. Sign-out wipes everything the app stored on the device and
reloads the page, so nothing from the previous account stays in memory.

Endpoints: `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/logout-all`,
`GET /api/auth/sessions`, `DELETE /api/auth/sessions/{id}`, `POST /api/auth/reauth`,
`POST /api/auth/change-password`. Team: `GET/POST/PATCH/DELETE /api/clinic/staff...`,
`GET /api/auth/clinics`, `POST /api/auth/clinics/choose`, `POST /api/auth/clinics/switch`. Audit: `GET /api/clinic/audit?month=YYYY-MM`.

## 4. Several people at once

* **Optimistic locking.** Patients, assessments, session and treatment plans, appointments and the
  clinic profile carry a `version`. The app sends the version it loaded; if a colleague saved first the
  server answers `409 stale_version` and the app asks to reload instead of overwriting. The write itself
  is a DynamoDB conditional write, so two saves at the same instant can't both win.
* **No double booking.** Each booked time holds a `SLOT` item in the clinic, written in the same
  transaction as the appointment with a "must not exist" condition.

## 5. Audit log

Append-only items under `CLINIC#<id>#AUDIT#<yyyy-mm>`: sign-in, sign-out, patient created / viewed /
updated, clinical record saved / viewed, voice note added, appointment created / updated / cancelled /
restored, invoice issued / cancelled / emailed, payment recorded / reversed, billing settings, team changes, password change. Each has the time, user, session, IP, target and changed field
names (never the clinical text itself). Owners and admins read it with `GET /api/clinic/audit`.

## 6. Encryption

In transit: HTTPS only (Lambda function URL, HSTS header). At rest: DynamoDB encryption with the
AWS-owned key (free). A customer-managed KMS key would cost about USD 1 a month and is not used.

## 7. Rolling it out (test first, then prod)

Run from your computer with your AWS credentials. Nothing is deleted at any step.

```powershell
# 1. Build the new code
cd web; npm ci; npm run build; cd ..
python infra/build_lambda.py

# 2. See where existing records will go (dry run, writes nothing)
cd backend
python -m scripts.migrate_tenancy --table drsakhi-test
#    If every record should belong to your clinic instead: add --merge-into you@clinic.com

# 3. Copy them into their clinics (old items stay, marked migrated_to)
python -m scripts.migrate_tenancy --table drsakhi-test --apply

# 4. Deploy: new per-clinic IAM role, new settings and the new code
cd ../infra/envs/test
terraform apply

# 5. Copy anything saved between steps 3 and 4 (safe to repeat)
cd ../../../backend
python -m scripts.migrate_tenancy --table drsakhi-test --apply
```

Everyone signs in once more after the deploy (tokens from the old version don't name a session).

If anything misbehaves with the per-clinic role, set `tenant_isolation = false` in the module call and
`terraform apply`: the app keeps working with code-level isolation only, while you investigate.
