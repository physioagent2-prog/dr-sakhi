# AUTHENTICATION REGRESSION & COMPATIBILITY MAP

## Backward Compatibility Guarantee
To prevent disruption to ongoing clinical workflows and the existing Android application build, a dual-layer strategy was implemented:

1. **Dual Token Middleware:**
   - `auth_middleware.py` automatically detects whether an incoming Bearer token is a Cognito JWT or a legacy Supabase token.
   - If `COGNITO_USER_POOL_ID` is defined, Cognito is validated first; otherwise, graceful fallback to Supabase verification is executed seamlessly.

2. **Route Normalization:**
   - Both `/api/auth/login` and `/api/auth/login/` endpoints are supported.
   - Response structures include both standard Cognito fields (`access_token`, `id_token`, `refresh_token`) and the normalized `user` dictionary expected by `AuthApiClient.kt` in the mobile app.

3. **Data Protection & Foreign Keys:**
   - Clinical tables (`patients`, `appointments`, `sessions`, `assessments`, `audio_uploads`) rely on user references that map seamlessly to both UUID and string formats via `db_sync.py`'s automatic row-cleaning and UUID-to-str normalization.
