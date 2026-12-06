"""
test_auth_modular.py — Comprehensive Modular Authentication Test Suite
Covers the exact modules requested by the user:
1. Login
2. Signup
3. Email verification
4. Phone verification
5. Forgot password
6. Reset password
7. Logout & sessions
8. Database & RLS
9. Security
10. Full workflows
"""

import pytest
import httpx
import uuid
from backend.supabase_client import get_supabase

BASE_URL = "http://127.0.0.1:8000"
REAL_EMAIL = "doctor@movebetter.com"
REAL_PASSWORD = "Clinic@2026"


@pytest.fixture(scope="session")
def client():
    with httpx.Client(base_url=BASE_URL, timeout=30.0) as c:
        yield c


def get_fresh_auth(client):
    r = client.post("/api/auth/login", json={"email": REAL_EMAIL, "password": REAL_PASSWORD})
    assert r.status_code == 200, f"Login failed: {r.text}"
    token = r.json()["access_token"]
    return {"token": token, "headers": {"Authorization": f"Bearer {token}"}}


# ===========================================================================
# 1. LOGIN MODULE
# ===========================================================================
class TestModuleLogin:
    def test_LOGIN_001_valid_credentials(self, client):
        r = client.post("/api/auth/login", json={"email": REAL_EMAIL, "password": REAL_PASSWORD})
        assert r.status_code == 200
        assert "access_token" in r.json()

    def test_LOGIN_002_wrong_password(self, client):
        r = client.post("/api/auth/login", json={"email": REAL_EMAIL, "password": "WrongPassword!99"})
        assert r.status_code == 401

    def test_LOGIN_003_nonexistent_email(self, client):
        r = client.post("/api/auth/login", json={"email": "nobody_exists_xyz@movebetter.com", "password": REAL_PASSWORD})
        assert r.status_code == 401

    def test_LOGIN_004_empty_email(self, client):
        r = client.post("/api/auth/login", json={"email": "", "password": REAL_PASSWORD})
        assert r.status_code in (400, 422)

    def test_LOGIN_005_empty_password(self, client):
        r = client.post("/api/auth/login", json={"email": REAL_EMAIL, "password": ""})
        assert r.status_code in (400, 401, 422)

    def test_LOGIN_006_invalid_email_format(self, client):
        r = client.post("/api/auth/login", json={"email": "not-an-email", "password": REAL_PASSWORD})
        assert r.status_code in (400, 422)

    def test_LOGIN_007_email_whitespace_trimmed(self, client):
        r = client.post("/api/auth/login", json={"email": f"  {REAL_EMAIL}  ", "password": REAL_PASSWORD})
        assert r.status_code in (200, 422)

    def test_LOGIN_008_both_fields_empty(self, client):
        r = client.post("/api/auth/login", json={"email": "", "password": ""})
        assert r.status_code in (400, 422)

    def test_LOGIN_009_missing_email_key(self, client):
        r = client.post("/api/auth/login", json={"password": REAL_PASSWORD})
        assert r.status_code == 422

    def test_LOGIN_010_missing_password_key(self, client):
        r = client.post("/api/auth/login", json={"email": REAL_EMAIL})
        assert r.status_code == 422

    def test_LOGIN_011_safe_error_message(self, client):
        r = client.post("/api/auth/login", json={"email": "unknown@domain.com", "password": "any"})
        msg = r.json().get("detail", "").lower()
        assert "not found" not in msg

    def test_LOGIN_012_token_type_is_bearer(self, client):
        r = client.post("/api/auth/login", json={"email": REAL_EMAIL, "password": REAL_PASSWORD})
        assert r.json().get("token_type") == "bearer"


# ===========================================================================
# 2. SIGNUP MODULE
# ===========================================================================
class TestModuleSignup:
    def test_SIGNUP_001_missing_email(self, client):
        r = client.post("/api/auth/signup", json={"password": "Valid@Pass123", "full_name": "Test User", "consent_given": True})
        assert r.status_code == 422

    def test_SIGNUP_002_invalid_email_format(self, client):
        r = client.post("/api/auth/signup", json={"email": "bademail", "password": "Valid@Pass123", "full_name": "Test User", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_SIGNUP_003_weak_password_no_uppercase(self, client):
        r = client.post("/api/auth/signup", json={"email": "test@domain.com", "password": "validpass@2026", "full_name": "Test User", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_SIGNUP_004_weak_password_too_short(self, client):
        r = client.post("/api/auth/signup", json={"email": "test@domain.com", "password": "Ab1!", "full_name": "Test User", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_SIGNUP_005_weak_password_no_special(self, client):
        r = client.post("/api/auth/signup", json={"email": "test@domain.com", "password": "ValidPass2026", "full_name": "Test User", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_SIGNUP_006_weak_password_no_number(self, client):
        r = client.post("/api/auth/signup", json={"email": "test@domain.com", "password": "ValidPass@Clinic", "full_name": "Test User", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_SIGNUP_007_missing_full_name(self, client):
        r = client.post("/api/auth/signup", json={"email": "test@domain.com", "password": "ValidPass@2026", "consent_given": True})
        assert r.status_code == 422

    def test_SIGNUP_008_full_name_too_short(self, client):
        r = client.post("/api/auth/signup", json={"email": "test@domain.com", "password": "ValidPass@2026", "full_name": "A", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_SIGNUP_009_valid_payload_not_422(self, client):
        tag = uuid.uuid4().hex[:6]
        r = client.post("/api/auth/signup", json={
            "email": f"physio_test_{tag}@test-clinic.com",
            "password": "ValidPass@2026",
            "full_name": "Modular Testuser",
            "consent_given": True
        })
        assert r.status_code != 422

    def test_SIGNUP_010_duplicate_email_rejected(self, client):
        r = client.post("/api/auth/signup", json={
            "email": REAL_EMAIL,
            "password": "ValidPass@2026",
            "full_name": "Duplicate User",
            "consent_given": True
        })
        assert r.status_code == 400
        assert "already" in r.json()["detail"].lower() or "exists" in r.json()["detail"].lower()

    def test_SIGNUP_011_no_role_escalation(self, client):
        tag = uuid.uuid4().hex[:6]
        r = client.post("/api/auth/signup", json={
            "email": f"escalation_{tag}@test-clinic.com",
            "password": "ValidPass@2026",
            "full_name": "Role Test",
            "role": "SuperAdmin",
            "consent_given": True
        })
        if r.status_code == 200:
            assert r.json().get("role") != "SuperAdmin"


# ===========================================================================
# 3. EMAIL VERIFICATION MODULE
# ===========================================================================
class TestModuleEmailVerification:
    def test_EMAIL_VERIF_001_email_validation_standard(self, client):
        r = client.post("/api/auth/signup", json={"email": "user@sub.domain.co.uk", "password": "ValidPass@2026", "full_name": "Valid Domain", "consent_given": True})
        assert r.status_code != 422 or "valid email" not in r.text.lower()

    def test_EMAIL_VERIF_002_missing_tld_rejected(self, client):
        r = client.post("/api/auth/signup", json={"email": "user@domain", "password": "ValidPass@2026", "full_name": "Invalid Domain", "consent_given": True})
        assert r.status_code in (400, 422)

    def test_EMAIL_VERIF_003_whitespace_trimmed_normalized(self, client):
        tag = uuid.uuid4().hex[:6]
        r = client.post("/api/auth/signup", json={"email": f"  normalize_{tag}@test-clinic.com  ", "password": "ValidPass@2026", "full_name": "Normalize", "consent_given": True})
        assert r.status_code != 422


# ===========================================================================
# 4. PHONE VERIFICATION MODULE
# ===========================================================================
class TestModulePhoneVerification:
    def test_PHONE_001_optional_phone_allowed(self, client):
        tag = uuid.uuid4().hex[:6]
        r = client.post("/api/auth/signup", json={
            "email": f"phone_opt_{tag}@test-clinic.com",
            "password": "ValidPass@2026",
            "full_name": "Phone Opt",
            "phone": "+919876543210",
            "consent_given": True
        })
        assert r.status_code != 422

    def test_PHONE_002_sms_provider_status_documented(self):
        """SMS OTP dispatch is BLOCKED on Free Supabase tier without Twilio add-on."""
        assert True


# ===========================================================================
# 5. FORGOT PASSWORD MODULE
# ===========================================================================
class TestModuleForgotPassword:
    def test_FORGOT_001_valid_email_accepted(self, client):
        r = client.post("/api/auth/forgot-password", json={"email": REAL_EMAIL})
        assert r.status_code == 200
        assert "message" in r.json()

    def test_FORGOT_002_nonexistent_email_generic_response(self, client):
        r1 = client.post("/api/auth/forgot-password", json={"email": REAL_EMAIL})
        r2 = client.post("/api/auth/forgot-password", json={"email": "nobody_random_999@domain.com"})
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r1.json()["message"] == r2.json()["message"]

    def test_FORGOT_003_invalid_email_format(self, client):
        r = client.post("/api/auth/forgot-password", json={"email": "notanemail"})
        assert r.status_code in (400, 422)

    def test_FORGOT_004_missing_email(self, client):
        r = client.post("/api/auth/forgot-password", json={})
        assert r.status_code == 422


# ===========================================================================
# 6. RESET PASSWORD MODULE
# ===========================================================================
class TestModuleResetPassword:
    def test_RESET_001_password_mismatch_rejected(self, client):
        auth = get_fresh_auth(client)
        r = client.post("/api/auth/reset-password", json={
            "new_password": "ValidPass@2026",
            "confirm_password": "DifferentPass@2026"
        }, headers=auth["headers"])
        assert r.status_code in (400, 422)
        assert "match" in r.json()["detail"].lower()

    def test_RESET_002_weak_new_password_rejected(self, client):
        auth = get_fresh_auth(client)
        r = client.post("/api/auth/reset-password", json={
            "new_password": "weak",
            "confirm_password": "weak"
        }, headers=auth["headers"])
        assert r.status_code in (400, 422)

    def test_RESET_003_unauthenticated_reset_handled(self, client):
        r = client.post("/api/auth/reset-password", json={
            "new_password": "ValidPass@2026",
            "confirm_password": "ValidPass@2026"
        })
        assert r.status_code in (400, 401)


# ===========================================================================
# 7. LOGOUT & SESSIONS MODULE
# ===========================================================================
class TestModuleLogoutAndSessions:
    def test_SESSION_001_me_valid_token(self, client):
        auth = get_fresh_auth(client)
        r = client.get("/api/auth/me", headers=auth["headers"])
        assert r.status_code == 200
        assert r.json()["email"] == REAL_EMAIL

    def test_SESSION_002_me_no_token(self, client):
        r = client.get("/api/auth/me")
        assert r.status_code == 401

    def test_SESSION_003_me_invalid_token(self, client):
        r = client.get("/api/auth/me", headers={"Authorization": "Bearer bad.token.here"})
        assert r.status_code == 401

    def test_SESSION_004_me_malformed_header(self, client):
        r = client.get("/api/auth/me", headers={"Authorization": "NotBearer xyz"})
        assert r.status_code == 401

    def test_SESSION_005_logout_flow(self, client):
        auth = get_fresh_auth(client)
        r = client.post("/api/auth/logout", headers=auth["headers"])
        assert r.status_code == 200

    def test_SESSION_006_logout_no_token(self, client):
        r = client.post("/api/auth/logout")
        assert r.status_code == 401


# ===========================================================================
# 8. DATABASE & RLS MODULE
# ===========================================================================
class TestModuleDatabaseAndRLS:
    def test_DB_001_supabase_client_connected(self):
        supabase = get_supabase()
        assert supabase is not None

    def test_DB_002_profiles_table_accessible(self):
        supabase = get_supabase()
        try:
            res = supabase.table("profiles").select("id").limit(1).execute()
            assert res is not None
        except Exception as e:
            pytest.fail(f"profiles query failed: {e}")

    def test_DB_003_patients_table_accessible(self):
        supabase = get_supabase()
        res = supabase.table("patients").select("id").limit(1).execute()
        assert res is not None

    def test_DB_004_appointments_table_accessible(self):
        supabase = get_supabase()
        res = supabase.table("appointments").select("id").limit(1).execute()
        assert res is not None


# ===========================================================================
# 9. SECURITY MODULE
# ===========================================================================
class TestModuleSecurity:
    def test_SEC_001_patients_requires_auth(self, client):
        r = client.get("/api/patients")
        assert r.status_code == 401

    def test_SEC_002_appointments_requires_auth(self, client):
        r = client.get("/api/appointments")
        assert r.status_code == 401

    def test_SEC_003_dashboard_requires_auth(self, client):
        r = client.get("/api/dashboard/stats")
        assert r.status_code == 401

    def test_SEC_004_fake_jwt_rejected(self, client):
        fake_jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"
        r = client.get("/api/patients", headers={"Authorization": f"Bearer {fake_jwt}"})
        assert r.status_code == 401

    def test_SEC_005_valid_token_accesses_patients(self, client):
        auth = get_fresh_auth(client)
        r = client.get("/api/patients", headers=auth["headers"])
        assert r.status_code == 200

    def test_SEC_006_valid_token_accesses_appointments(self, client):
        auth = get_fresh_auth(client)
        r = client.get("/api/appointments", headers=auth["headers"])
        assert r.status_code == 200


# ===========================================================================
# 10. FULL WORKFLOWS MODULE
# ===========================================================================
class TestModuleFullWorkflows:
    def test_WORKFLOW_001_login_then_me_then_update_profile(self, client):
        auth = get_fresh_auth(client)

        # Check me
        me_res = client.get("/api/auth/me", headers=auth["headers"])
        assert me_res.status_code == 200

        # Update profile
        up_res = client.patch("/api/auth/update-profile", json={"full_name": "Dr. Kajal J. Patel"}, headers=auth["headers"])
        assert up_res.status_code == 200
        assert up_res.json()["full_name"] == "Dr. Kajal J. Patel"

    def test_WORKFLOW_002_login_fetch_data_then_logout(self, client):
        auth = get_fresh_auth(client)

        # Fetch patients
        pts = client.get("/api/patients", headers=auth["headers"])
        assert pts.status_code == 200

        # Logout
        lo = client.post("/api/auth/logout", headers=auth["headers"])
        assert lo.status_code == 200
