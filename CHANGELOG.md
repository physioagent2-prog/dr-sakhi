# Changelog

Versions follow [semantic versioning](https://semver.org): MAJOR.MINOR.PATCH.
The current version lives in the `VERSION` file.

## 1.0.0 (unreleased)

First structured version.

- Creating an account asks first: "I own a clinic" or "My clinic added me". The second one needs no clinic name and no full name (the clinic wrote it), and an email that no
  clinic added waits on a page with "Check again" instead of getting an empty clinic. A first Google sign-in asks the same.
- Approving a treatment plan: notes on exercises (equipment, sets, missing steps) are advice. They are shown once, and the doctor
  can change the exercises or press "Approve anyway". "None (…)" as equipment is no longer read as something the clinic lacks.
- The first appointment after registration is always the assessment: Scheduled or Cancelled, and no session to choose.
- Signing in, opening the app again, signing out and switching the clinic without a flash of other colours: the clinic's name, logo
  and colours are there with the first screen, and the welcome comes before the dashboard. A new logo or name shows only after the
  next sign-in (or the next opening, for the rest of the team), never while somebody works.
- One Team page, the last one of the Clinic Profile: team size, then the team details: add, correct, remove, designation, access, qualification and experience. The
  email they will sign in with is required and gives real access. Names from the older staff list get access one by one.
- The profile circle shows the letters of the person (Simran = S, Dr. Simran Patel = SP), not of the clinic.
- Treatment Assistant: a scroll bar on the right of the chat that is always visible, can be dragged with a finger, and a
  Latest button, so earlier messages are easy to read again. The place stays while the doctor is reading.
- One email in several clinics: after signing in a person chooses the clinic on cards (logo, name, owner, own designation),
  and it is remembered. More > Switch Clinic changes it with a new sign-in. Removing a staff member ends their session at
  once, with a clear message, and leaves their other clinics alone. See [docs/SECURITY.md](docs/SECURITY.md).
- Clinics and staff from before the logo, letterpad and Staff Profile are told once, after signing in, what is still missing.
  A card on the dashboard shows how much is done and goes away when it is complete, or not used. Nothing is blocked.
- New guided tour with everything since 2.2.0. It opens the real pages, tapping the highlighted button goes on, and doctors
  and staff each see only what they may use. It can be skipped, goes on where it was closed, and starts again from Help & guides.
- Staff access: the clinic gives each staff member a designation, and the owner can switch 54 single permissions on or off
  for one person (More > Staff Access & Permissions), with a history. The app hides what a person may not use and the server refuses it.
  Staff have their own Staff Profile instead of the clinic's. See [docs/SECURITY.md](docs/SECURITY.md).
- Staff & Patient Monitoring (More): overview, staff, patients who need attention, recovery and feedback, from the clinic's own
  records, with filters, a comparison with the period before, and a staff report as PDF. No scores and no ranking.
- Recovery updates after each session of a treatment plan (status, pain, what was seen), a timeline per patient, observations,
  instructions and questions between doctors and staff, all under one bell in the header.
- Patient feedback by a link that costs nothing to send (WhatsApp, SMS, copy). The clinic decides when and how often to ask.
  After answering, every patient sees the Google review link.
- Appointments: a session that is over can be marked as Completed or Missed on the dashboard. A missed session can be booked again.
- Fixed: on a slow phone the clinic's name and logo initials could be missing after opening the app.
- Each clinic's own look: the clinic details page starts with the logo, the exact name and a photo of the letterpad
  (optional). The colours of the app, the PDFs and the emails are made from the logo (`backend/app/brand.py`,
  `frontend/js/brand.js`), always readable; Move Better keeps its present colours. PDFs are printed on the letterpad, inside
  its empty part, or on the standard page without one. After the first setup, or a new logo, name or letterpad, the
  app asks to sign in again and then welcomes the doctor. Dr. Sakhi is the app's own name and symbol: on the phone's
  icon and the sign in, sign up and sign out screens only, always in the same blue. The logo is no longer set under Billing.
- PDF and Invoice Design (More): every clinic decides how its treatment plans, appointment plans, invoices and receipts look,
  with a preview that is the real PDF. Seven ready-made designs; own ones can be saved, named, used and brought back from the
  history. Order, texts, fonts, colours, paper, tables, watermark, English, Hindi or Marathi, own logo version, signatures,
  stamp, and pictures and video codes of exercises. What must be on a bill or a plan can't be hidden, and amounts always come
  from Billing. Owner and admins change designs. See [docs/DOCUMENTS.md](docs/DOCUMENTS.md).
- Treatment Assistant: every question it asks before the plan is a line of its own. An answer that only announces questions
  ("Please provide the following information:") is refused and asked for once more; after that the gaps in the record are listed.
- Assess, via voice: at least 100 characters before Proceed or Save assessment, with a counter under the text. A draft can
  always be saved; scanned sheets, the form and assessments that were finished before are not affected.
- Patient registration: only personal information now, with a Save patient button; the Medical history section is gone
  from this page (it is still in the patient's record under Edit Profile, and nothing saved before is removed). New:
  age (required; from the date of birth, or typed), a short description of the problem, the referring doctor (optional), and a fixed +91 with exactly ten
  digits. Gender is required and no longer starts on Male. A number that is already registered gives a warning.
  Edit Profile can change the full name too and follows the same rules.
- Scheduling: an appointment is either Scheduled or Cancelled; Pending is gone from the screens. Anyone still waiting for
  a time, including older Pending appointments, is under New patients. The session list is Assessment, Session 1,
  Session 2 and so on (an earlier "Session 1 — Initial Assessment" shows as Assessment). Cancelling the only thing a
  patient has now warns that their details go to Trash too, with the date they are deleted.
- Trash: cancelled appointments are kept for 2 months instead of 7 days, and each clinic can choose 7 days to 6 months
  in its clinic details (More > Clinic Profile). A change applies to appointments cancelled from then on. Restore puts
  the appointment back at its old time if that is free; otherwise pick a new time or restore without one. API:
  `trash_days` on `/api/clinic/profile`, `GET /api/appointments/{id}/cancel-preview`; restoring to the old time now
  gives status Confirmed instead of Pending.
- Assessment: the form now has every section of the clinic's paper evaluation form except the treatment plan (diagnosis,
  medical history, present complaint, function, posture and gait, range of motion, muscle strength, special
  tests, sensation and reflexes, findings and problem list), plus what doctors write beside the boxes: affected side, blood
  pressure, pain at its worst, other observations, reports and scans, and extra details. Pain starts empty instead of
  5/10, and "not recorded" is saved as such (`pain_score` can be null). Medical history is
  kept once, in the patient's record. The referring doctor is asked at registration only. Voice notes and Scan paper no longer fill the form. Everything recorded or read goes into one
  text box, each recording below the one before, and can be changed there. Proceed organises the whole text out of sight
  and shows, as a friendly reminder, what was not mentioned yet: Continue saves, Add more goes back to the box. Sentences
  the sorting leaves out are added in the speaker's own words, and the original words are always saved too. The organised
  text is saved as `extra.note`, shown in the patient's record and read by the AI plan. API:
  `POST /api/patients/{id}/voice-notes/organise`, and `sort=false` on `POST /api/patients/{id}/voice-notes`.
  The patient's record and the AI plan use the new sections; the
  referring doctor's name is not sent to the AI planner. A patient has one assessment: the session choice
  beside the patient search is gone. Records that already have several keep them all, and the newest opens first.
- Dashboard: Pending Appointments is now New patients, with age, gender, phone and problem, and Schedule and Start
  assessment buttons. The problem fills the chief complaint of the first assessment. Saving that assessment books a
  waiting patient for today at the current time, so they move to the Appointments list. No new Android version needed.
- Billing (new Billing tab in the app at /app): invoices from completed sessions and extra charges, discounts,
  CGST/SGST/IGST set by each clinic, part payments with receipts, balances, credit notes, numbered PDF invoices and an
  audit history. Staff review every invoice first; it is emailed with the PDF through Amazon SES only when they press
  Send, and the app shows whether it was delivered. Patients can have an email address. Email is off until the sender
  is set up: `docs/BILLING.md`. API: `/api/billing/*`. No new Android version needed.
- The app is now called **Move Better** and has the clinic's own logo (`frontend/img/logo-mark.svg`, redrawn from the
  supplied picture) in the app, on the sign-in page, as browser and Android icon. New colours from the logo: navy
  `#103F63` and sky blue `#30B6DA`, with one accent colour for each page. PDFs and emails use the same navy. Colours,
  name and logo only: pages, sections and functions are the same. Internal names (tables, cookies, package id) stay.
- New section "Extra details" (it replaces "Doctor's notes"): whatever a recording or a paper says beside the other
  sections is kept there, related or not. Personal details and a treatment plan found on a paper are kept in it as well;
  the AI plan gets only the age, gender and occupation of those, when the registration does not have them.
- Scan paper: sheets with another layout, other headings or notes outside the boxes are now sorted by meaning, with a
  prompt of their own. The page is still read on the device; only the text goes to the AI, never the picture, and
  without the patient's name, address, phone number and email. What was read clearly under a known heading stays as it is on
  the paper, and lines the AI leaves out are added as they were read. Without the AI key it works as before. It uses the
  same free Groq key and daily limit as voice notes. API: `source: "scan"` on
  `POST /api/patients/{id}/voice-notes/organise`.
- Scan paper assessments: "Scan paper assessment" is now the main choice on the Assessment screen; filling the form and
  voice notes are the smaller second choices and work as before. The camera finds the sheet, checks light, sharpness and
  angle, and takes each page by itself (or on a tap); photos and PDFs can be uploaded too. Pages can be previewed,
  retaken, rotated, reordered and deleted. The text is read on the phone or computer itself (PaddleOCR PP-OCRv6, OpenCV
  and ONNX Runtime Web, all free and open source), so no page is sent to an outside service. Every value is shown next
  to the line it came from, unclear ones are marked, and nothing reaches the form until the doctor presses "Fill the
  form"; what is not on the paper stays empty. The original pages are kept with the session. Reads English (Latin
  letters) only. API: `/api/patients/{id}/scans`. The Android app needs a new version for its camera.
- Android app 2.1.1: Google sign-in ends on a page with an "Open Dr. Sakhi" button, so the browser always hands the
  sign-in back to the app; the app reopens in the same window after sign-in.
- AI treatment planning (Treatment Plan tab in the app at /app): one plan per completed assessment, opened from the
  assessment ("Generate Treatment Plan") or from the patient/session sidebar. Shows the full patient context with
  missing, conflicting and red-flag information. Claude Haiku on Amazon Bedrock (Australian inference profile) drafts a
  structured plan (strategy, phases, exercises, Session 01, home programme, safety) using only the clinic's own
  equipment and session length; code then checks equipment, dosage ceilings and session timing. Doctors edit everything,
  approve/reject each exercise, save versions, restore old ones and approve. Numbered sessions with their own plan,
  progress record and AI chat; Session N is planned from what was recorded in earlier sessions. Chat suggestions are
  proposals that change nothing until approved. Editable document preview and a PDF (made in Python, free) that always
  uses the latest approved version. Spend guard: per-clinic daily caps and a monthly cap (USD 1.50) enforced in code,
  plus AWS budget alerts at USD 1 and USD 2.

- Voice assessments are back: on the Assessment screen choose "Fill form manually" or "Via audio script". Record with the mic (or upload an audio file); the server transcribes it with Whisper and writes clinical notes, both on Groq's free plan instead of the old local Whisper + paid Bedrock. Each recording is saved in DynamoDB per patient and session, and "Save assessment" stores the notes as that session's assessment.

- Backend: Python FastAPI with a single DynamoDB table, JWT sign-in, OpenAPI docs at `/api/docs`.
- Web: new React + TypeScript app (dashboard, patients, appointments, assessments, session and treatment plans, trash, AI assistant page, account).
- Local development without AWS: in-memory database or DynamoDB Local in Docker, with demo data.
- Tests: pytest for the API, Playwright for the web app (desktop and phone sizes), k6 load smoke test.
- CI on GitHub Actions.
- AWS: Terraform for test and prod (DynamoDB with deletion protection, TTL and encryption; Lambda with a function URL; budget alert), all inside the free tier.
- Double booking is blocked inside DynamoDB with a transaction, not just checked beforehand.
- Android: native Kotlin + Jetpack Compose app replacing the WebView wrapper, covering every web app feature; Robolectric Compose UI tests, unit tests and an emulator test in CI; signed APK published to GitHub Releases by a workflow.
- Old Supabase / Firebase / Cognito / RDS code moved to `legacy/` for reference.
- Clinic onboarding & Profile: a doctor's first sign-in opens a five-step clinic setup (clinic information, clinical services,
  infrastructure & amenities, equipment inventory, workforce, plus optional credentials, emergency preparedness, home visits
  and capacity). Progress is saved as a draft after each step; a completed profile never shows onboarding again.
  Clinic Profile in the top-right menu shows every section with Edit Profile. API: `GET/PUT /api/clinic/profile`,
  `PUT /api/clinic/profile/draft`. DynamoDB: `CLINIC#<id>/PROFILE` plus `MEMBER#<user>/CLINIC#<id>` memberships, ready for
  staff accounts. The Android app's native Clinic Setup dialog is replaced by these screens.
