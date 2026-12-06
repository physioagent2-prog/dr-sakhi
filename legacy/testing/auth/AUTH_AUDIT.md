# AUTH AUDIT — Move Better Physiotherapy Clinic
> Generated: 2026-11-26 | Auditor: Senior Full-Stack / SDET Analysis

---

## 1. Current Authentication Architecture

### 1.1 Stack
| Layer | Technology |
|-------|-----------|
| Frontend | Vanilla JS + HTML (single-page app served by FastAPI StaticFiles) |
| Backend | FastAPI (Python 3.13) |
| Auth Provider | Supabase Auth (email+password) |
| Database | Supabase PostgreSQL |
| Session Storage | `localStorage` (`mb_token`, `mb_user`) |
| Token Type | Supabase JWT (Bearer) |

### 1.2 Frontend Auth Flow (current)
```
app.js::checkSession()
  → reads localStorage mb_token + mb_user
  → if present → setupAuthenticatedUI()   ← NO server-side token verification!
  → if absent  → show auth-section (login form)

auth-form submit
  → isLoginMode ? API.login() : API.signup()
  → stores access_token as mb_token
  → stores user object as mb_user
  → setupAuthenticatedUI()
```

### 1.3 Backend Auth Flow (current)
```
POST /api/auth/login
  → supabase.auth.sign_in_with_password()
  → returns { access_token, token_type, user }

POST /api/auth/signup
  → supabase.auth.sign_up()
  → returns { id, email, role, created_at }
  ← No forgot-password, no reset-password, no profile endpoints

auth_middleware.py::get_current_user()
  → supabase.auth.get_user(token)   ← correct Supabase JWT validation
```

---

## 2. Existing Functionality ✅

| Feature | Status | Notes |
|---------|--------|-------|
| Login (email+password) | ✅ Working | Real Supabase Auth |
| Signup | ✅ Working | Creates Supabase Auth user, trigger syncs public.users |
| JWT validation middleware | ✅ Working | supabase.auth.get_user(token) |
| Session persistence | ⚠️ Partial | Only localStorage; no token expiry check |
| Logout | ⚠️ Partial | Clears localStorage only; no server-side revocation |
| Protected routes | ❌ Missing | All routes simply check localStorage presence |
| Forgot password | ❌ Missing | No endpoint, no UI |
| Password reset | ❌ Missing | No endpoint, no UI |
| Email verification | ❌ Missing | UI shows nothing; backend ignores it |
| Phone verification | ❌ Missing | No implementation |
| Password strength UI | ❌ Missing | No validation, no meter |
| Confirm password | ❌ Missing | Signup form has no confirm field |
| Form validation | ❌ Minimal | HTML5 `required` only; no real validation |
| Error handling | ⚠️ Partial | Generic "Login failed" messages |
| Rate limiting | ❌ Missing | No protection |
| Profile management | ❌ Missing | No profile endpoint or UI |

---

## 3. Broken Functionality ❌

| Bug | Location | Impact |
|-----|----------|--------|
| `enterClinicDirectly()` with fake token still exists in app.js | `frontend/js/app.js:5-16` | **CRITICAL** — bypasses all auth |
| `checkSession()` trusts localStorage without verifying token | `frontend/js/app.js:165-176` | **HIGH** — expired/fake tokens accepted |
| Hard-coded credentials in HTML (`value="doctor@movebetter.com"`, `value="Clinic@2026"`) | `frontend/index.html:23,25` | **HIGH** — credentials exposed in source |
| Signup ignores `full_name` and `phone` from user | `backend/routes/auth.py:10-37` | **MEDIUM** — profile incomplete |
| `cors` package in requirements.txt (not a valid Python package) | `backend/requirements.txt:10` | **LOW** — pip install will fail |
| role is hardcoded as "Admin" for every signup | `backend/routes/auth.py:49` | **MEDIUM** — no role management |
| Auth-section `display:none` on page load; shown via JS with no fallback | `frontend/index.html:17` | **LOW** — flash of blank page |
| No CSRF protection on forms | Backend | **MEDIUM** (Bearer tokens mitigate somewhat) |

---

## 4. Database Schema (actual, as inspected)

### 4.1 `auth.users` (Supabase managed)
```
id, email, phone, encrypted_password, email_confirmed_at,
phone_confirmed_at, raw_user_meta_data, created_at, ...
```

### 4.2 `public.users`
```sql
id UUID PRIMARY KEY REFERENCES auth.users(id)
email TEXT UNIQUE NOT NULL
role TEXT DEFAULT 'Admin' CHECK (role IN ('Admin','Therapist','Receptionist'))
created_at TIMESTAMPTZ DEFAULT now()
```

### 4.3 `public.patients`
```
id, full_name, dob, gender, phone, address, occupation,
medical_history, session_number, clinical_snapshot, created_by, created_at
```

### 4.4 `public.appointments`
```
id, patient_id, date, time, session_type, session_number,
status, notes, clinical_snapshot, created_at, updated_at, created_by
```

### 4.5 Missing: `public.profiles` table
No dedicated user profile table with `full_name`, `phone`, `avatar_url`, `phone_verified`.

---

## 5. Existing Security Configuration

| Control | Status |
|---------|--------|
| RLS enabled on all tables | ✅ Yes |
| RLS policies (patients) | ⚠️ Open to all authenticated users (not owner-scoped) |
| Supabase JWT validation | ✅ Correct |
| Service role key in .env | ✅ Not exposed in frontend |
| CORS | ⚠️ Allow-all (`*`) in backend |
| Password policy | ❌ Not configured |
| Email verification required | ❌ Not enforced |

---

## 6. Current Problems Summary

1. **Fake bypass token** `enterClinicDirectly()` still in production code
2. **No token validation on session restore** — expired/fake tokens let users in
3. **Hard-coded credentials in HTML** source
4. **No forgot-password / reset-password** flow
5. **No email verification** enforcement
6. **No password strength** validation or policy on signup
7. **No confirm-password** field
8. **No `full_name` / `phone`** captured during signup
9. **Role hardcoded** to "Admin" for everyone
10. **No rate limiting** on auth endpoints

---

## 7. Missing Features (Priority Order)

| Priority | Feature |
|----------|---------|
| P0 | Remove fake bypass token |
| P0 | Validate token on session restore (call `/api/auth/me`) |
| P0 | Remove hard-coded credentials from HTML |
| P1 | Forgot password endpoint + UI |
| P1 | Password reset endpoint + UI |
| P1 | Confirm password in signup |
| P1 | Password strength validation |
| P1 | Full name + phone in signup |
| P1 | `/api/auth/me` endpoint to verify current session |
| P2 | Email verification enforcement |
| P2 | Profiles table with phone_verified flag |
| P2 | Rate limiting (slowapi or similar) |
| P3 | Phone OTP verification (needs SMS provider) |
| P3 | Role management (non-Admin roles) |

---

## 8. Proposed Implementation Plan

### Phase A — Backend
1. Add `/api/auth/me` — returns current user from Supabase token
2. Add `/api/auth/forgot-password` — calls Supabase resetPasswordForEmail
3. Add `/api/auth/reset-password` — calls Supabase updateUser with new password
4. Add `/api/auth/update-profile` — updates full_name, phone in user_metadata
5. Update `/api/auth/signup` to store full_name, phone in metadata
6. Add `/api/auth/logout` server-side (optional: Supabase sign-out)
7. Add `profiles` table migration with phone_verified column

### Phase B — Frontend Auth UI
1. Complete professional login page (remove hard-coded creds, add show/hide password, forgot link)
2. Complete signup page (full_name, phone, password strength meter, confirm password, consent)
3. Forgot password page/modal
4. Password reset page (token-based, opened from email link)
5. Email verification page
6. Fix `checkSession()` to call `/api/auth/me` and reject invalid tokens

### Phase C — Security
1. Remove `enterClinicDirectly()` and all fake tokens
2. Enforce session validation on every page load
3. Add rate limiting to login/signup
4. Lock down RLS policies for owner-scoped data

### Phase D — Testing
1. Backend API tests (pytest)
2. Frontend integration tests
3. Comprehensive test report

---

## 9. Database Changes Required

```sql
-- New profiles table
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT,
  phone TEXT,
  phone_verified BOOLEAN DEFAULT FALSE,
  avatar_url TEXT,
  role TEXT DEFAULT 'Admin',
  consent_given BOOLEAN DEFAULT FALSE,
  consent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- RLS: users can only read/write their own profile
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_self ON public.profiles
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());
```

---

## 10. Risks

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Existing sessions invalidated by token check | Low | checkSession calls /me gracefully with fallback to login |
| SMS OTP not available on free Supabase plan | High | Implement UI + mark as BLOCKED in test report |
| Hard-coded credentials found in source | Current state | Will be removed |
| Role escalation via signup API | Medium | Backend enforces role, never trusts client-supplied role |

---

## 11. Testing Plan (see AUTH_FEATURE_INVENTORY.md for full list)

- **15 login scenarios** (happy + error + edge)
- **14 signup scenarios** (all validation rules)
- **5 forgot/reset password scenarios**
- **4 session management scenarios**
- **8 security boundary tests**
- **Backend API tests** via pytest
- Automated where possible; BLOCKED flagged where SMS/email provider unavailable
