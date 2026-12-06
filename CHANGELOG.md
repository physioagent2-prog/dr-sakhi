# Changelog

Versions follow [semantic versioning](https://semver.org): MAJOR.MINOR.PATCH.
The current version lives in the `VERSION` file.

## 1.0.0 (unreleased)

First structured version.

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
