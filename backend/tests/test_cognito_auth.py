"""Sign-in through Amazon Cognito (moto fakes the user pool)."""

import re

import boto3
import pytest
from fastapi.testclient import TestClient
from moto import mock_aws

from app import cognito, db
from app.config import get_settings

PASSWORD = "Secret@123"


def _clear_caches():
    get_settings.cache_clear()
    for f in (cognito._client, cognito.pool_id, cognito.client_id, cognito.public_url):
        f.cache_clear()


@pytest.fixture
def cclient(monkeypatch):
    with mock_aws():
        idp = boto3.client("cognito-idp", region_name="ap-southeast-2")
        pool = idp.create_user_pool(
            PoolName="drsakhi-test",
            UsernameAttributes=["email"],
            Policies={"PasswordPolicy": {"MinimumLength": 8, "RequireNumbers": True, "RequireUppercase": True,
                                         "RequireLowercase": True, "RequireSymbols": True}},
        )["UserPool"]["Id"]
        app_client = idp.create_user_pool_client(
            UserPoolId=pool, ClientName="drsakhi-test", ExplicitAuthFlows=["ALLOW_USER_PASSWORD_AUTH"]
        )["UserPoolClient"]["ClientId"]
        monkeypatch.setenv("AUTH_PROVIDER", "cognito")
        monkeypatch.setenv("COGNITO_POOL_NAME", "drsakhi-test")
        monkeypatch.setenv("PUBLIC_URL", "https://api.example.com")
        _clear_caches()
        db.reset_table_cache()
        from app.main import create_app

        with TestClient(create_app()) as c:
            c.idp, c.pool, c.app_client = idp, pool, app_client
            yield c
        db.reset_table_cache()
    monkeypatch.delenv("AUTH_PROVIDER")
    _clear_caches()


def _signup(c, email="new@example.com"):
    return c.post(
        "/api/auth/signup",
        json={"email": email, "password": PASSWORD, "full_name": "New Doc", "phone": "+919999999999",
              "clinic_name": "Move Better"},
    )


def test_signup_needs_email_verification(cclient):
    r = _signup(cclient)
    assert r.status_code == 201, r.text
    assert r.json()["next_step"] == "verify-email"
    assert "access_token" not in r.json()
    token = r.json()["pending_token"]
    assert cclient.post("/api/auth/verification-status", json={"pending_token": token}).json() == {"verified": False}

    r = cclient.post("/api/auth/login", json={"email": "new@example.com", "password": PASSWORD})
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "email_not_verified"


def test_verify_link_then_login(cclient):
    _signup(cclient)
    r = cclient.get("/api/auth/verify-email?email=new@example.com&code=123456", follow_redirects=False)
    assert r.status_code == 303
    assert r.headers["location"] == "/app/?mode=verified&email=new%40example.com"

    r = cclient.post("/api/auth/login", json={"email": "New@Example.com", "password": PASSWORD})
    assert r.status_code == 200, r.text
    user = r.json()["user"]
    assert user["full_name"] == "New Doc"
    assert user["clinic_name"] == "Move Better"
    # the waiting page sees the click
    pending = _signup(cclient, "second@example.com").json()["pending_token"]
    cclient.get("/api/auth/verify-email?email=second@example.com&code=1")
    assert cclient.post("/api/auth/verification-status", json={"pending_token": pending}).json() == {"verified": True}
    me = cclient.get("/api/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.status_code == 200


def test_wrong_password(cclient):
    _signup(cclient)
    cclient.get("/api/auth/verify-email?email=new@example.com&code=1")
    r = cclient.post("/api/auth/login", json={"email": "new@example.com", "password": "Wrong1234"})
    assert r.status_code == 401


def test_duplicate_signup(cclient):
    _signup(cclient)
    assert _signup(cclient).status_code == 409


def test_old_account_moves_into_cognito(cclient):
    from app import repository
    from app.security import hash_password

    repository.create_user("old@example.com", hash_password(PASSWORD), "Old Doc", "", "Admin")
    r = cclient.post("/api/auth/login", json={"email": "old@example.com", "password": PASSWORD})
    assert r.status_code == 200, r.text
    assert cclient.idp.admin_get_user(UserPoolId=cclient.pool, Username="old@example.com")
    assert repository.get_user_by_email("old@example.com")["password_hash"] == ""
    # now Cognito checks the password
    r = cclient.post("/api/auth/login", json={"email": "old@example.com", "password": PASSWORD})
    assert r.status_code == 200, r.text


def test_forgot_password_and_resend(cclient, monkeypatch):
    sent = []
    monkeypatch.setattr(cognito, "resend_verification", lambda email: sent.append(email))
    _signup(cclient)
    r = cclient.post("/api/auth/resend-verification", json={"email": "new@example.com"})
    assert r.status_code == 200, r.text
    assert sent == ["new@example.com"]
    r = cclient.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    assert r.status_code == 200  # never says whether an account exists


def test_google_not_set_up(cclient):
    r = cclient.get("/api/auth/google/start?client=android", follow_redirects=False)
    assert r.status_code == 303
    assert r.headers["location"].startswith("movebetter://auth?error=")
    r = cclient.get("/api/auth/google/start", follow_redirects=False)
    assert r.headers["location"].startswith("/app/#sso_error=")


def test_custom_message_has_links(cclient):
    event = {
        "triggerSource": "CustomMessage_SignUp",
        "request": {"userAttributes": {"email": "a+b@example.com"}, "codeParameter": "{####}"},
        "response": {},
    }
    from app.lambda_handler import handler

    out = handler(event, None)
    msg = out["response"]["emailMessage"]
    m = re.search(r"https://api\.example\.com/api/auth/verify-email\?email=a%2Bb%40example\.com&t=([\w.-]+)&code=\{####\}", msg)
    assert m, msg
    from app.security import read_purpose_token

    assert read_purpose_token(m.group(1), "verify") == "a+b@example.com"
    assert "Dr. Sakhi" in msg and "Move Better" not in msg

    event["triggerSource"] = "CustomMessage_ForgotPassword"
    msg = handler(event, None)["response"]["emailMessage"]
    m = re.search(r"https://api\.example\.com/app/\?mode=reset&t=([\w.-]+)&code=\{####\}", msg)
    assert m, msg
    r = cclient.post("/api/auth/reset-link-check", json={"token": m.group(1)})
    assert r.status_code == 200
    assert r.json()["email_hint"] == "a+•@example.com"


def test_reset_link_expiry_and_use(cclient, monkeypatch):
    from app.security import create_purpose_token

    expired = create_purpose_token("reset", "new@example.com", minutes=-1)
    r = cclient.post("/api/auth/reset-link-check", json={"token": expired})
    assert r.status_code == 410
    assert r.json()["detail"]["code"] == "reset_link_invalid"
    assert cclient.post("/api/auth/reset-link-check", json={"token": "not-a-real-token"}).status_code == 410

    calls = []
    monkeypatch.setattr(cognito, "confirm_forgot_password", lambda *a: calls.append(a))
    good = create_purpose_token("reset", "new@example.com", minutes=60)
    weak = cclient.post("/api/auth/confirm-reset-password", json={"token": good, "code": "123456", "new_password": "weakpass1"})
    assert weak.status_code == 422
    r = cclient.post("/api/auth/confirm-reset-password", json={"token": good, "code": "123456", "new_password": "Better@123"})
    assert r.status_code == 200, r.text
    assert calls == [("new@example.com", "123456", "Better@123")]

    def expired_code(*a):
        raise cognito.CognitoError("ExpiredCodeException", "expired")

    monkeypatch.setattr(cognito, "confirm_forgot_password", expired_code)
    r = cclient.post("/api/auth/confirm-reset-password", json={"token": good, "code": "1", "new_password": "Better@123"})
    assert r.status_code == 410


def test_bad_email_blocked_at_signup(cclient):
    r = cclient.post("/api/auth/check-email", json={"email": "someone@nomail-domain.com"})
    assert r.json() == {"ok": False, "message": "Enter a valid email, like name@example.com."}
    assert cclient.post("/api/auth/check-email", json={"email": "someone@gmial.com"}).json()["ok"] is False
    assert cclient.post("/api/auth/check-email", json={"email": "someone@gmail.com"}).json() == {"ok": True, "message": ""}
    r = _signup(cclient, "someone@nomail-domain.com")
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "email_invalid"


def test_weak_password_blocked(cclient):
    r = cclient.post("/api/auth/signup", json={"email": "w@example.com", "password": "alllower1!", "full_name": "W"})
    assert r.status_code == 422


def test_login_rate_limit(cclient):
    codes = [cclient.post("/api/auth/login", json={"email": "x@example.com", "password": "Wrong@123"}).status_code
             for _ in range(11)]
    assert codes[:10] == [401] * 10
    assert codes[10] == 429
    r = cclient.post("/api/auth/login", json={"email": "x@example.com", "password": "Wrong@123"})
    assert r.json()["detail"] == {
        "code": "login_too_many",
        "message": "Too many attempts. Please try again in a few minutes or reset your password.",
    }


def test_forgot_password_is_generic(cclient):
    a = cclient.post("/api/auth/forgot-password", json={"email": "nobody@example.com"}).json()["message"]
    _signup(cclient)
    b = cclient.post("/api/auth/forgot-password", json={"email": "new@example.com"}).json()["message"]
    assert a.replace("nobody", "X") == b.replace("new", "X")


def test_old_weak_password_still_signs_in(cclient):
    from app import repository
    from app.security import hash_password

    repository.create_user("weak@example.com", hash_password("Demo1234"), "Old Doc", "", "Admin")
    r = cclient.post("/api/auth/login", json={"email": "weak@example.com", "password": "Demo1234"})
    assert r.status_code == 200, r.text
    assert cclient.post("/api/auth/login", json={"email": "weak@example.com", "password": "Wrong@123"}).status_code == 401


def test_error_codes_are_friendly(cclient):
    r = cclient.post("/api/auth/login", json={"email": "nobody@example.com", "password": "Wrong@123"})
    assert r.json()["detail"] == {"code": "bad_credentials", "message": "Incorrect email or password. Please try again."}

    _signup(cclient)
    r = _signup(cclient)
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "account_unverified"
    cclient.idp.admin_confirm_sign_up(UserPoolId=cclient.pool, Username="new@example.com")
    r = _signup(cclient)
    assert r.json()["detail"] == {"code": "account_exists", "message": "An account with this email already exists."}

    r = cclient.get("/api/auth/me")
    assert r.status_code == 401
    assert r.json()["detail"]["code"] == "session_expired"

    r = cclient.post("/api/auth/signup", json={"email": "s@example.com", "password": "Has space1!", "full_name": "S"})
    assert r.status_code == 422
    assert "Password cannot contain spaces." in r.text


def test_disabled_account_message(cclient):
    from app.error_messages import from_cognito

    assert from_cognito("NotAuthorizedException", "User is disabled.") == "account_disabled"
    assert from_cognito("NotAuthorizedException", "Incorrect username or password.") == "bad_credentials"
    assert from_cognito("SomethingNew") == "server_error"


def test_reset_refuses_current_password(cclient, monkeypatch):
    from app.security import create_purpose_token

    _signup(cclient)
    cclient.idp.admin_confirm_sign_up(UserPoolId=cclient.pool, Username="new@example.com")
    good = create_purpose_token("reset", "new@example.com", minutes=60)
    r = cclient.post("/api/auth/confirm-reset-password", json={"token": good, "code": "123456", "new_password": PASSWORD})
    assert r.status_code == 400
    assert r.json()["detail"] == {"code": "password_reused", "message": "Choose a password you haven't used before."}


def test_google_android_return_page(cclient):
    # The callback ends on a page with a tappable link back to the app (Chrome may block a bare redirect).
    r = cclient.get("/api/auth/google/callback?state=bad", follow_redirects=False)
    assert r.headers["location"].startswith("/app/#sso_error=")  # unreadable state: web page
    from app.routes.auth import _state_token
    r = cclient.get(f"/api/auth/google/callback?state={_state_token('android')}", follow_redirects=False)
    assert r.status_code == 200
    assert 'href="movebetter://auth?error=' in r.text
    assert "Open Dr. Sakhi" in r.text


def _verify_token(email, minutes=60):
    from app.security import create_purpose_token

    return create_purpose_token("verify", email, minutes=minutes)


def test_signed_link_works_even_when_the_code_was_replaced(cclient, monkeypatch):
    """Resend replaces Cognito's code; an older email's link must still verify."""
    _signup(cclient)

    def stale(*a):
        raise cognito.CognitoError("CodeMismatchException", "Invalid code")

    monkeypatch.setattr(cognito, "confirm_sign_up", stale)
    r = cclient.get(f"/api/auth/verify-email?email=new%40example.com&t={_verify_token('new@example.com')}&code=1",
                    follow_redirects=False)
    assert r.headers["location"] == "/app/?mode=verified&email=new%40example.com"
    assert cognito.email_verified("new@example.com")
    user = cclient.idp.admin_get_user(UserPoolId=cclient.pool, Username="new@example.com")
    attrs = {a["Name"]: a["Value"] for a in user["UserAttributes"]}
    assert attrs.get("email_verified") == "true"
    assert cclient.post("/api/auth/login", json={"email": "new@example.com", "password": PASSWORD}).status_code == 200


def test_link_clicked_twice_or_prefetched_counts_as_verified(cclient, monkeypatch):
    _signup(cclient)
    cclient.get("/api/auth/verify-email?email=new@example.com&code=1")

    def used(*a):
        raise cognito.CognitoError("ExpiredCodeException", "used")

    monkeypatch.setattr(cognito, "confirm_sign_up", used)
    r = cclient.get("/api/auth/verify-email?email=new@example.com&code=1", follow_redirects=False)
    assert r.headers["location"].startswith("/app/?mode=verified")


def test_bad_link_offers_a_new_one(cclient, monkeypatch):
    _signup(cclient)

    def bad(*a):
        raise cognito.CognitoError("CodeMismatchException", "Invalid code")

    def denied(*a):
        raise cognito.CognitoError("AccessDeniedException", "no permission")

    monkeypatch.setattr(cognito, "confirm_sign_up", bad)
    r = cclient.get("/api/auth/verify-email?email=new@example.com&code=9", follow_redirects=False)
    assert r.headers["location"] == "/app/?mode=verify_failed&email=new%40example.com"

    # a genuine (signed) link that still fails gets a pending token, so the page can wait for the new link
    monkeypatch.setattr(cognito, "admin_confirm", denied)
    r = cclient.get(f"/api/auth/verify-email?t={_verify_token('new@example.com')}&code=9", follow_redirects=False)
    loc = r.headers["location"]
    assert loc.startswith("/app/?mode=verify_failed&email=new%40example.com&p=")
    from urllib.parse import parse_qs, urlparse

    pending = parse_qs(urlparse(loc).query)["p"][0]
    assert cclient.post("/api/auth/verification-status", json={"pending_token": pending}).json() == {"verified": False}

    # an expired signed link falls back to the code
    r = cclient.get(f"/api/auth/verify-email?email=new@example.com&t={_verify_token('new@example.com', -1)}&code=9",
                    follow_redirects=False)
    assert r.headers["location"] == "/app/?mode=verify_failed&email=new%40example.com"
    assert cclient.get("/api/auth/verify-email", follow_redirects=False).headers["location"] == "/app/?mode=verify_failed"


def _google_sign_in(c, monkeypatch, email="google.only@example.com", username="Google_1234567890"):
    from app.routes.auth import _state_token

    monkeypatch.setattr(cognito, "exchange_google_code",
                        lambda code: {"email": email, "name": "Google Doc", "cognito:username": username})
    r = c.get(f"/api/auth/google/callback?state={_state_token('web')}&code=abc", follow_redirects=False)
    assert r.headers["location"] == "/app/#sso=1"


def _fake_cognito_users(monkeypatch, users):
    """Cognito as it is live: a Google account is stored as Google_<number>, and its email finds nothing."""
    real = cognito._call

    def call(method, **kw):
        if method != "admin_get_user":
            return real(method, **kw)
        if kw["Username"] not in users:
            raise cognito.CognitoError("UserNotFoundException", "User does not exist.")
        return {"Enabled": users[kw["Username"]]}

    monkeypatch.setattr(cognito, "_call", call)


def _refresh(c):
    return c.post("/api/auth/refresh", headers={"X-Requested-With": "drsakhi"})


def test_google_only_account_stays_signed_in(cclient, monkeypatch):
    _fake_cognito_users(monkeypatch, {"Google_1234567890": True})
    _google_sign_in(cclient, monkeypatch)
    r = _refresh(cclient)
    assert r.status_code == 200, r.text
    assert r.json()["user"]["email"] == "google.only@example.com"


def test_a_first_google_sign_in_makes_no_clinic_until_they_say_they_own_one(cclient, monkeypatch):
    _fake_cognito_users(monkeypatch, {"Google_1234567890": True})
    _google_sign_in(cclient, monkeypatch)
    t = _refresh(cclient).json()
    assert t["choose_clinic"] and t["user"]["start"] == "ask"
    h = {"Authorization": f"Bearer {t['access_token']}"}
    t = cclient.post("/api/auth/clinics/own", headers=h, json={"clinic_name": "Google Physio"}).json()
    assert t["user"]["clinic_role"] == "owner" and _refresh(cclient).json()["user"]["clinic_id"] == t["user"]["clinic_id"]
    _google_sign_in(cclient, monkeypatch)                                       # the next sign-ins open it without asking
    assert not _refresh(cclient).json()["choose_clinic"]


def test_signing_up_for_a_clinic_that_added_me_keeps_no_clinic_name(cclient):
    from app import repository

    cclient.post("/api/auth/signup", json={"email": "new@example.com", "password": "Str0ng!Pass", "full_name": "Sara", "clinic_name": "x",
                                           "joining": True})
    user = repository.get_user_by_email("new@example.com")
    assert (user["start"], user["clinic_name"]) == ("team", "")


@pytest.mark.parametrize("users", [
    {"Google_1234567890": False},  # the Google account was disabled
    {},  # it was deleted
    {"Google_1234567890": True, "google.only@example.com": False},  # the same person's password account was disabled
])
def test_disabled_google_account_is_refused(cclient, monkeypatch, users):
    _fake_cognito_users(monkeypatch, users)
    _google_sign_in(cclient, monkeypatch)
    r = _refresh(cclient)
    assert r.json()["detail"]["code"] == "account_disabled"
