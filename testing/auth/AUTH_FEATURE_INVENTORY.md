# AUTH FEATURE INVENTORY — Move Better Physiotherapy Clinic
> Every page, component, field, button, link, state, API call, and DB operation

---

## Login Module

| ID | Module | Feature | Subfeature | Component | API/DB | Status |
|----|--------|---------|------------|-----------|--------|--------|
| LOGIN-001 | Login | Email | Input render | `#auth-email` input | — | ✅ Exists |
| LOGIN-002 | Login | Email | Required validation | Frontend | — | ⚠️ HTML5 only |
| LOGIN-003 | Login | Email | Format validation | Frontend | — | ❌ Missing |
| LOGIN-004 | Login | Email | Whitespace trim | Frontend | — | ❌ Missing |
| LOGIN-005 | Login | Password | Input render | `#auth-password` input | — | ✅ Exists |
| LOGIN-006 | Login | Password | Required validation | Frontend | — | ⚠️ HTML5 only |
| LOGIN-007 | Login | Password | Show/hide toggle | Frontend | — | ❌ Missing |
| LOGIN-008 | Login | Submit | Loading state | Frontend | — | ❌ Missing |
| LOGIN-009 | Login | Submit | Authenticate | `POST /api/auth/login` | Supabase Auth | ✅ Works |
| LOGIN-010 | Login | Submit | Error display | Frontend | — | ⚠️ Generic only |
| LOGIN-011 | Login | Submit | Double-click protection | Frontend | — | ❌ Missing |
| LOGIN-012 | Login | Forgot password | Navigation link | Frontend | — | ❌ Missing |
| LOGIN-013 | Login | Signup link | Navigation | Frontend | — | ✅ Exists |
| LOGIN-014 | Login | Session | Store token | localStorage | — | ✅ Works |
| LOGIN-015 | Login | Session | Store user | localStorage | — | ✅ Works |
| LOGIN-016 | Login | Session | Redirect to dashboard | Frontend | — | ✅ Works |
| LOGIN-017 | Login | Session restore | Validate token with server | `GET /api/auth/me` | Supabase Auth | ❌ Missing |
| LOGIN-018 | Login | Keyboard | Enter key submit | Frontend | — | ✅ (form submit) |
| LOGIN-019 | Login | Rate limiting | Server-side | Backend | — | ❌ Missing |
| LOGIN-020 | Login | Hard-coded creds | Remove from HTML | HTML | — | ❌ BUG |

---

## Signup Module

| ID | Module | Feature | Subfeature | Component | API/DB | Status |
|----|--------|---------|------------|-----------|--------|--------|
| SIGNUP-001 | Signup | Full name | Field render | Input | — | ❌ Missing |
| SIGNUP-002 | Signup | Full name | Required validation | Frontend | — | ❌ Missing |
| SIGNUP-003 | Signup | Full name | Min/max length | Frontend | — | ❌ Missing |
| SIGNUP-004 | Signup | Full name | Unicode support | Frontend | — | ❌ Missing |
| SIGNUP-005 | Signup | Email | Input render | `#auth-email` | — | ✅ Exists |
| SIGNUP-006 | Signup | Email | Format validation | Frontend | — | ❌ Missing |
| SIGNUP-007 | Signup | Email | Duplicate check | Backend | Supabase Auth | ⚠️ Implicit |
| SIGNUP-008 | Signup | Phone | Field render | Input | — | ❌ Missing |
| SIGNUP-009 | Signup | Phone | Format validation (E.164) | Frontend | — | ❌ Missing |
| SIGNUP-010 | Signup | Password | Strength meter | Frontend | — | ❌ Missing |
| SIGNUP-011 | Signup | Password | Uppercase check | Frontend | — | ❌ Missing |
| SIGNUP-012 | Signup | Password | Lowercase check | Frontend | — | ❌ Missing |
| SIGNUP-013 | Signup | Password | Number check | Frontend | — | ❌ Missing |
| SIGNUP-014 | Signup | Password | Special char check | Frontend | — | ❌ Missing |
| SIGNUP-015 | Signup | Password | Min 8 chars | Frontend | — | ❌ Missing |
| SIGNUP-016 | Signup | Confirm password | Field render | Input | — | ❌ Missing |
| SIGNUP-017 | Signup | Confirm password | Match validation | Frontend | — | ❌ Missing |
| SIGNUP-018 | Signup | Consent | Terms checkbox | Frontend | — | ❌ Missing |
| SIGNUP-019 | Signup | Consent | Required to submit | Frontend | — | ❌ Missing |
| SIGNUP-020 | Signup | Submit | Create Supabase user | `POST /api/auth/signup` | Supabase Auth | ✅ Works |
| SIGNUP-021 | Signup | Submit | Store full_name in metadata | Backend | Supabase Auth | ❌ Missing |
| SIGNUP-022 | Signup | Submit | Store phone in metadata | Backend | Supabase Auth | ❌ Missing |
| SIGNUP-023 | Signup | Submit | Create profile row | Backend | public.profiles | ❌ Missing |
| SIGNUP-024 | Signup | Submit | Double-click protection | Frontend | — | ❌ Missing |
| SIGNUP-025 | Signup | Submit | Error display | Frontend | — | ⚠️ Generic only |

---

## Forgot Password Module

| ID | Module | Feature | Subfeature | Component | API/DB | Status |
|----|--------|---------|------------|-----------|--------|--------|
| RECOVERY-001 | Forgot PW | UI | Page/modal render | Frontend | — | ❌ Missing |
| RECOVERY-002 | Forgot PW | Email | Input + validation | Frontend | — | ❌ Missing |
| RECOVERY-003 | Forgot PW | Submit | Send recovery email | `POST /api/auth/forgot-password` | Supabase Auth | ❌ Missing |
| RECOVERY-004 | Forgot PW | Submit | Generic success message | Frontend | — | ❌ Missing |
| RECOVERY-005 | Forgot PW | Submit | No email enumeration | Backend | — | ❌ Missing |
| RECOVERY-006 | Forgot PW | Resend | Cooldown | Frontend | — | ❌ Missing |
| RECOVERY-007 | Forgot PW | Navigation | Back to login link | Frontend | — | ❌ Missing |

---

## Password Reset Module

| ID | Module | Feature | Subfeature | Component | API/DB | Status |
|----|--------|---------|------------|-----------|--------|--------|
| RESET-001 | Reset PW | UI | Page render | Frontend | — | ❌ Missing |
| RESET-002 | Reset PW | Token | Validate recovery session | Backend | Supabase Auth | ❌ Missing |
| RESET-003 | Reset PW | New password | Strength validation | Frontend | — | ❌ Missing |
| RESET-004 | Reset PW | Confirm | Match validation | Frontend | — | ❌ Missing |
| RESET-005 | Reset PW | Submit | Update password | `POST /api/auth/reset-password` | Supabase Auth | ❌ Missing |
| RESET-006 | Reset PW | Submit | Success navigation | Frontend | — | ❌ Missing |
| RESET-007 | Reset PW | Invalid token | Error display | Frontend | — | ❌ Missing |

---

## Session Management

| ID | Module | Feature | Subfeature | Component | API/DB | Status |
|----|--------|---------|------------|-----------|--------|--------|
| SESSION-001 | Session | Restore | Read localStorage | Frontend | — | ✅ Works |
| SESSION-002 | Session | Restore | Verify token with server | `GET /api/auth/me` | Supabase Auth | ❌ Missing |
| SESSION-003 | Session | Restore | Handle expired token | Frontend | — | ❌ Missing |
| SESSION-004 | Session | Logout | Clear localStorage | Frontend | — | ✅ Works |
| SESSION-005 | Session | Logout | Redirect to login | Frontend | — | ✅ Works |
| SESSION-006 | Session | Logout | Supabase sign-out | `POST /api/auth/logout` | Supabase Auth | ❌ Missing |
| SESSION-007 | Session | Protected routes | Block unauthenticated | Frontend | — | ⚠️ localStorage only |

---

## Security Items

| ID | Module | Feature | Status |
|----|--------|---------|--------|
| SEC-001 | Security | Remove fake bypass enterClinicDirectly() | ❌ BUG — must fix |
| SEC-002 | Security | Remove hard-coded credentials in HTML | ❌ BUG — must fix |
| SEC-003 | Security | Rate limiting on login | ❌ Missing |
| SEC-004 | Security | Rate limiting on signup | ❌ Missing |
| SEC-005 | Security | No OTP/secrets in logs | ⚠️ Not tested |
| SEC-006 | Security | CORS restrict to known origins | ⚠️ Allow-all currently |
| SEC-007 | Security | RLS owner-scoped policies | ⚠️ Partially done |

---

## Backend API Inventory

| Endpoint | Method | Auth Required | Status |
|----------|--------|---------------|--------|
| `/api/auth/login` | POST | No | ✅ Works |
| `/api/auth/signup` | POST | No | ✅ Works |
| `/api/auth/me` | GET | Yes | ❌ Missing |
| `/api/auth/forgot-password` | POST | No | ❌ Missing |
| `/api/auth/reset-password` | POST | Yes (recovery token) | ❌ Missing |
| `/api/auth/logout` | POST | Yes | ❌ Missing |
| `/api/auth/update-profile` | PATCH | Yes | ❌ Missing |
| `/api/patients` | GET/POST | Yes | ✅ Works |
| `/api/appointments` | GET/POST/PATCH/DELETE | Yes | ✅ Works |

---

## Test Status Summary

| Category | Total | ✅ Done | ⚠️ Partial | ❌ Missing |
|----------|-------|---------|-----------|----------|
| Login | 20 | 7 | 3 | 10 |
| Signup | 25 | 2 | 2 | 21 |
| Forgot PW | 7 | 0 | 0 | 7 |
| Reset PW | 7 | 0 | 0 | 7 |
| Session | 7 | 2 | 2 | 3 |
| Security | 7 | 0 | 2 | 5 |
| **TOTAL** | **73** | **11** | **9** | **53** |
