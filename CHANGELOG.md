# Changelog

Versions follow [semantic versioning](https://semver.org): MAJOR.MINOR.PATCH.
The current version lives in the `VERSION` file.

## 1.0.0 (unreleased)

First structured version.

- Backend: Python FastAPI with a single DynamoDB table, JWT sign-in, OpenAPI docs at `/api/docs`.
- Web: new React + TypeScript app (dashboard, patients, appointments, assessments, session and treatment plans, trash, AI assistant page, account).
- Local development without AWS: in-memory database or DynamoDB Local in Docker, with demo data.
- Tests: pytest for the API, Playwright for the web app (desktop and phone sizes), k6 load smoke test.
- CI on GitHub Actions.
- Old Supabase / Firebase / Cognito / RDS code moved to `legacy/` for reference.
