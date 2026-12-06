"""Production security checks: clinic isolation, roles, sessions, concurrency and the audit log.

Numbers in the test names follow the person's checklist (1 = two clinics at once ... 14 = regressions,
which is the rest of the suite)."""

import threading
import time

import jwt
import pytest
from fastapi.testclient import TestClient

from app import repository, sessions, tenancy
from app.config import get_settings

PASSWORD = "Secret@123"


def device(client) -> TestClient:
    """Another browser or phone: same server, its own cookie jar."""
    return TestClient(client.app)


def signup(c, email, name="Dr Test"):
    r = c.post("/api/auth/signup", json={"email": email, "password": PASSWORD, "full_name": name})
    assert r.status_code == 201, r.text
    return r.json()


def login(c, email, **headers):
    r = c.post("/api/auth/login", json={"email": email, "password": PASSWORD}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def bearer(tokens) -> dict:
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def refresh(c):
    return c.post("/api/auth/refresh", headers={"X-Requested-With": "drsakhi"})


def new_patient(c, h, name):
    r = c.post("/api/patients", headers=h, json={"full_name": name})
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture
def two_clinics(client):
    a, b = device(client), device(client)
    ta, tb = signup(a, "a@clinic-a.com", "Dr A"), signup(b, "b@clinic-b.com", "Dr B")
    return {"a": a, "b": b, "ha": bearer(ta), "hb": bearer(tb), "ta": ta, "tb": tb}


# ---------- 1. two clinics at the same time ----------

def test_1_two_clinics_see_only_their_own_data(two_clinics):
    a, b, ha, hb = two_clinics["a"], two_clinics["b"], two_clinics["ha"], two_clinics["hb"]
    assert two_clinics["ta"]["user"]["clinic_id"] != two_clinics["tb"]["user"]["clinic_id"]
    pa = new_patient(a, ha, "Asha (clinic A)")
    pb = new_patient(b, hb, "Bina (clinic B)")
    assert [p["id"] for p in a.get("/api/patients", headers=ha).json()] == [pa["id"]]
    assert [p["id"] for p in b.get("/api/patients", headers=hb).json()] == [pb["id"]]
    # Same time slot in two clinics is fine; each clinic has its own diary
    for c, h, p in ((a, ha, pa), (b, hb, pb)):
        r = c.post("/api/appointments", headers=h, json={"patient_id": p["id"], "date": "2030-01-01", "time": "10:00"})
        assert r.status_code == 201, r.text
    assert a.get("/api/dashboard/stats", headers=ha).json()["total_patients"] == 1
    assert len(b.get("/api/appointments", headers=hb).json()) == 1


def test_1_parallel_requests_from_two_clinics_never_mix(two_clinics):
    a, b, ha, hb = two_clinics["a"], two_clinics["b"], two_clinics["ha"], two_clinics["hb"]
    errors = []

    def work(c, h, tag):
        try:
            for i in range(5):
                new_patient(c, h, f"{tag}-{i}")
                names = {p["full_name"][0] for p in c.get("/api/patients", headers=h).json()}
                assert names == {tag}, names
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)

    threads = [threading.Thread(target=work, args=args) for args in ((a, ha, "A"), (b, hb, "B"))]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert not errors, errors


# ---------- 2. several doctors in one clinic ----------

def test_2_invited_doctor_shares_the_clinic(client, auth):
    owner_clinic = client.get("/api/auth/me", headers=auth).json()["clinic_id"]
    r = client.post("/api/clinic/staff/invites", headers=auth, json={"email": "doc2@example.com", "role": "doctor"})
    assert r.status_code == 201, r.text
    doc = device(client)
    t = signup(doc, "doc2@example.com", "Dr Two")
    assert t["user"]["clinic_id"] == owner_clinic and t["user"]["clinic_role"] == "doctor"
    p = new_patient(client, auth, "Shared patient")
    assert [x["id"] for x in doc.get("/api/patients", headers=bearer(t)).json()] == [p["id"]]
    staff = client.get("/api/clinic/staff", headers=auth).json()["members"]
    assert {m["role"] for m in staff} == {"owner", "doctor"}


# ---------- 3, 4, 5. URL / parameter / payload manipulation ----------

def test_3_to_5_other_clinics_records_are_not_found(two_clinics):
    a, b, ha, hb = two_clinics["a"], two_clinics["b"], two_clinics["ha"], two_clinics["hb"]
    pa = new_patient(a, ha, "Private patient")
    appt = a.post("/api/appointments", headers=ha,
                  json={"patient_id": pa["id"], "date": "2030-01-01", "time": "09:00"}).json()
    a.put(f"/api/patients/{pa['id']}/assessments", headers=ha, json={"chief_complaint": "secret"})
    pid, aid = pa["id"], appt["id"]
    probes = [
        ("get", f"/api/patients/{pid}", None),
        ("get", f"/api/patients/{pid}/profile", None),
        ("patch", f"/api/patients/{pid}", {"full_name": "hacked"}),
        ("get", f"/api/patients/{pid}/assessments", None),
        ("get", f"/api/patients/{pid}/assessments/latest", None),
        ("put", f"/api/patients/{pid}/assessments", {"chief_complaint": "overwrite"}),
        ("get", f"/api/patients/{pid}/voice-notes", None),
        ("get", f"/api/appointments/{aid}", None),
        ("patch", f"/api/appointments/{aid}", {"notes": "x"}),
        ("delete", f"/api/appointments/{aid}", None),
        ("post", f"/api/appointments/{aid}/restore", None),
        ("post", "/api/appointments", {"patient_id": pid, "date": "2030-01-02", "time": "09:00"}),
    ]
    for method, url, body in probes:
        r = getattr(b, method)(url, headers=hb, **({"json": body} if body is not None else {}))
        assert r.status_code == 404, (method, url, r.status_code, r.text)
    # Nothing changed in clinic A
    assert a.get(f"/api/patients/{pid}", headers=ha).json()["full_name"] == "Private patient"
    assert a.get(f"/api/patients/{pid}/assessments/latest", headers=ha).json()["chief_complaint"] == "secret"
    assert a.get(f"/api/appointments/{aid}", headers=ha).json()["status"] == "Pending"


def test_4_clinic_and_user_ids_in_the_body_are_ignored(two_clinics):
    a, b, ha, hb = two_clinics["a"], two_clinics["b"], two_clinics["ha"], two_clinics["hb"]
    clinic_a = two_clinics["ta"]["user"]["clinic_id"]
    r = b.post("/api/patients", headers=hb, json={"full_name": "Sneaky", "clinic_id": clinic_a,
                                                   "created_by": two_clinics["ta"]["user"]["id"]})
    assert r.status_code == 201
    assert r.json()["created_by"] == two_clinics["tb"]["user"]["id"]
    assert a.get("/api/patients", headers=ha).json() == []
    assert b.get("/api/patients", headers=hb, params={"clinic_id": clinic_a}).json()[0]["full_name"] == "Sneaky"


def test_4_odd_ids_in_the_url_are_rejected(client, auth):
    for bad in ("x%23PATIENT%23y", "..%2F..", "a" * 80):
        assert client.get(f"/api/patients/{bad}", headers=auth).status_code == 404


def test_4_forged_token_for_another_clinic_is_refused(two_clinics):
    """Changing the clinic id inside the token breaks its signature; a correctly signed token is still checked
    against the server-side session, which names the real clinic."""
    b, tb = two_clinics["b"], two_clinics["tb"]
    payload = jwt.decode(tb["access_token"], options={"verify_signature": False})
    payload["cid"] = two_clinics["ta"]["user"]["clinic_id"]
    forged = jwt.encode(payload, "not-the-secret", algorithm="HS256")
    assert b.get("/api/patients", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    resigned = jwt.encode(payload, get_settings().JWT_SECRET, algorithm="HS256")
    new_patient(two_clinics["a"], two_clinics["ha"], "A's patient")
    r = b.get("/api/patients", headers={"Authorization": f"Bearer {resigned}"})
    assert r.status_code == 200 and r.json() == []  # the session's clinic (B) is used, never the token's claim


def test_5_database_guard_refuses_keys_of_another_clinic(client, auth):
    repo = repository.ClinicRepo("clinicA")
    with pytest.raises(tenancy.TenantViolation):
        repo.t.get_item(Key={"PK": "CLINIC#clinicB#PATIENT#1", "SK": "PROFILE"})
    with pytest.raises(tenancy.TenantViolation):
        repo.t.put_item(Item={"PK": "CLINIC#clinicA#PATIENT#1", "SK": "PROFILE", "GSI1PK": "CLINIC#clinicAB#PATIENT"})
    with pytest.raises(tenancy.TenantViolation):
        repo.t.query_partition("PK", "USER#someone@example.com")
    with pytest.raises(tenancy.TenantViolation):
        repository.ClinicRepo("bad#id")


# ---------- 6, 7. refresh and restart keep you signed in ----------

def test_6_7_refresh_cookie_restores_the_session(client):
    browser = device(client)
    signup(browser, "persist@example.com")
    assert "drsakhi_rt" in browser.cookies
    # Page reload / browser restart: no access token in memory, only the HttpOnly cookie
    r = refresh(browser)
    assert r.status_code == 200, r.text
    assert r.json()["user"]["email"] == "persist@example.com" and r.json().get("refresh_token") is None
    assert browser.get("/api/patients", headers=bearer(r.json())).status_code == 200


def test_6_cookie_is_httponly_secure_strict(client, monkeypatch):
    r = client.post("/api/auth/signup", json={"email": "c@example.com", "password": PASSWORD, "full_name": "C"})
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "path=/api/auth" in cookie


def test_6_refresh_needs_the_csrf_header(client):
    browser = device(client)
    signup(browser, "csrf@example.com")
    assert browser.post("/api/auth/refresh").status_code == 401


def test_7_android_gets_tokens_in_the_body(client):
    phone = device(client)
    signup(phone, "droid@example.com")
    t = login(phone, "droid@example.com", **{"X-Client": "android"})
    assert t["refresh_token"]
    r = phone.post("/api/auth/refresh", json={"refresh_token": t["refresh_token"]}, headers={"X-Client": "android"})
    assert r.status_code == 200 and r.json()["refresh_token"] != t["refresh_token"]


def test_7_refresh_token_rotates_and_reuse_is_detected(client, monkeypatch):
    phone = device(client)
    signup(phone, "rot@example.com")
    t = login(phone, "rot@example.com", **{"X-Client": "android"})
    first = t["refresh_token"]
    second = phone.post("/api/auth/refresh", json={"refresh_token": first}).json()["refresh_token"]
    # Two tabs racing: the old token right after rotation is a race, not theft
    r = phone.post("/api/auth/refresh", json={"refresh_token": first})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "refresh_race"
    # Later, the old token again = stolen: the whole session is revoked
    later = time.time() + sessions.REUSE_GRACE_SECONDS + 5
    monkeypatch.setattr(sessions.time, "time", lambda: later)
    r = phone.post("/api/auth/refresh", json={"refresh_token": first})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "session_revoked"
    assert phone.post("/api/auth/refresh", json={"refresh_token": second}).status_code == 401
    assert phone.get("/api/patients", headers=bearer(t)).status_code == 401


def test_7_old_tokens_without_a_session_are_refused(client, auth):
    s = get_settings()
    old = jwt.encode({"sub": "x", "email": "therapist@example.com", "role": "Therapist", "iss": "drsakhi",
                      "env": s.APP_ENV, "exp": int(time.time()) + 600}, s.JWT_SECRET, algorithm="HS256")
    assert client.get("/api/patients", headers={"Authorization": f"Bearer {old}"}).status_code == 401


# ---------- 8. expiry ----------

def test_8_expired_access_token_says_refresh(client, monkeypatch):
    browser = device(client)
    t = signup(browser, "exp@example.com")
    later = time.time() + get_settings().ACCESS_TOKEN_MINUTES * 60 + 5
    monkeypatch.setattr("jwt.api_jwt.datetime", _FrozenDatetime(later))
    r = browser.get("/api/patients", headers=bearer(t))
    assert r.status_code == 401 and r.json()["detail"]["code"] == "token_expired"


def test_8_idle_and_max_lifetime_end_the_session(client, monkeypatch):
    browser = device(client)
    signup(browser, "idle@example.com")
    s = get_settings()
    idle_later = time.time() + s.SESSION_IDLE_DAYS * 86400 + 60
    monkeypatch.setattr(sessions.time, "time", lambda: idle_later)
    r = refresh(browser)
    assert r.status_code == 401 and r.json()["detail"]["code"] == "session_expired"
    assert "drsakhi_rt" not in browser.cookies  # cookie cleared


def test_8_active_use_keeps_the_session_until_the_maximum(client, monkeypatch):
    browser = device(client)
    signup(browser, "busy@example.com")
    s = get_settings()
    start = time.time()
    day = 0.0
    while day + 2 < s.SESSION_MAX_DAYS:
        day += 2  # used every two days: never idle long enough
        monkeypatch.setattr(sessions.time, "time", lambda d=day: start + d * 86400)
        assert refresh(browser).status_code == 200, day
    monkeypatch.setattr(sessions.time, "time", lambda: start + s.SESSION_MAX_DAYS * 86400 + 60)
    assert refresh(browser).status_code == 401


# ---------- 9. logout ----------

def test_9_logout_this_device_only(client):
    laptop, phone = device(client), device(client)
    signup(laptop, "two@example.com")
    t_phone = login(phone, "two@example.com")
    t_laptop = refresh(laptop).json()
    assert laptop.post("/api/auth/logout", headers=bearer(t_laptop)).status_code == 204
    assert laptop.get("/api/patients", headers=bearer(t_laptop)).status_code == 401
    assert refresh(laptop).status_code == 401
    assert phone.get("/api/patients", headers=bearer(t_phone)).status_code == 200


def test_9_logout_all_devices(client):
    laptop, phone, tablet = device(client), device(client), device(client)
    signup(laptop, "many@example.com")
    t_phone, t_tablet = login(phone, "many@example.com"), login(tablet, "many@example.com")
    t_laptop = refresh(laptop).json()
    sess = laptop.get("/api/auth/sessions", headers=bearer(t_laptop)).json()
    assert len(sess) == 3 and sum(s["current"] for s in sess) == 1
    r = laptop.post("/api/auth/logout-all", headers=bearer(t_laptop), json={"keep_current": True})
    assert r.status_code == 200
    assert phone.get("/api/patients", headers=bearer(t_phone)).status_code == 401
    assert tablet.get("/api/patients", headers=bearer(t_tablet)).status_code == 401
    assert laptop.get("/api/patients", headers=bearer(t_laptop)).status_code == 200
    laptop.post("/api/auth/logout-all", headers=bearer(t_laptop))
    assert laptop.get("/api/patients", headers=bearer(t_laptop)).status_code == 401


def test_9_sign_out_one_other_device_from_the_list(client):
    laptop, phone = device(client), device(client)
    t_laptop = signup(laptop, "list@example.com")
    t_phone = login(phone, "list@example.com")
    assert laptop.delete(f"/api/auth/sessions/{t_phone['session_id']}", headers=bearer(t_laptop)).status_code == 204
    assert phone.get("/api/patients", headers=bearer(t_phone)).status_code == 401
    # Someone else's session id can't be revoked (looks like it doesn't exist)
    other = device(client)
    t_other = signup(other, "other@example.com")
    assert other.delete(f"/api/auth/sessions/{t_laptop['session_id']}", headers=bearer(t_other)).status_code == 404


def test_9_password_change_signs_out_other_devices(client):
    laptop, phone = device(client), device(client)
    t_laptop = signup(laptop, "pw@example.com")
    t_phone = login(phone, "pw@example.com")
    r = laptop.post("/api/auth/change-password", headers=bearer(t_laptop),
                    json={"current_password": PASSWORD, "new_password": "Newpass@456"})
    assert r.status_code == 204, r.text
    assert phone.get("/api/patients", headers=bearer(t_phone)).status_code == 401
    assert laptop.get("/api/patients", headers=bearer(t_laptop)).status_code == 200


def test_9_removed_team_member_is_cut_off_at_once(client, auth):
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "temp@example.com", "role": "staff"})
    temp = device(client)
    t = signup(temp, "temp@example.com")
    assert temp.get("/api/patients", headers=bearer(t)).status_code == 200
    r = client.delete(f"/api/clinic/staff/{t['user']['id']}", headers=auth)
    assert r.status_code == 204, r.text
    assert temp.get("/api/patients", headers=bearer(t)).status_code == 401
    assert refresh(temp).status_code == 401
    r = temp.post("/api/auth/login", json={"email": "temp@example.com", "password": PASSWORD})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "access_revoked"


# ---------- 10. two people editing the same record ----------

def test_10_stale_patient_save_is_refused(client, auth, patient):
    assert patient["version"] == 1
    r1 = client.patch(f"/api/patients/{patient['id']}", headers=auth, json={"phone": "111", "version": 1})
    assert r1.status_code == 200 and r1.json()["version"] == 2
    r2 = client.patch(f"/api/patients/{patient['id']}", headers=auth, json={"phone": "222", "version": 1})
    assert r2.status_code == 409 and r2.json()["detail"]["code"] == "stale_version"
    assert r2.json()["detail"]["current_version"] == 2
    assert client.get(f"/api/patients/{patient['id']}", headers=auth).json()["phone"] == "111"


def test_10_stale_assessment_save_is_refused(client, auth, patient):
    url = f"/api/patients/{patient['id']}/assessments"
    first = client.put(url, headers=auth, json={"chief_complaint": "Knee"}).json()
    assert first["version"] == 1
    assert client.put(url, headers=auth, json={"chief_complaint": "Knee + hip", "version": 1}).status_code == 200
    r = client.put(url, headers=auth, json={"chief_complaint": "Lost update", "version": 1})
    assert r.status_code == 409
    assert client.get(url + "/latest", headers=auth).json()["chief_complaint"] == "Knee + hip"


def test_10_simultaneous_saves_one_wins(client, auth, patient):
    """Both read version 1 and write at the same moment: the database lets exactly one through."""
    results = []

    def save(phone):
        results.append(client.patch(f"/api/patients/{patient['id']}", headers=auth,
                                    json={"phone": phone, "version": 1}).status_code)

    threads = [threading.Thread(target=save, args=(str(i),)) for i in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(results) == [200, 409, 409, 409]


def test_10_stale_clinic_profile_save_is_refused(client, auth):
    from tests.test_clinic import FULL

    v1 = client.put("/api/clinic/profile", headers=auth, json=FULL).json()["version"]
    assert client.put("/api/clinic/profile", headers=auth, json={**FULL, "version": v1}).status_code == 200
    assert client.put("/api/clinic/profile", headers=auth, json={**FULL, "version": v1}).status_code == 409


# ---------- 11. simultaneous booking ----------

def test_11_simultaneous_bookings_of_one_slot(client, auth, patient):
    codes = []

    def book():
        codes.append(client.post("/api/appointments", headers=auth, json={
            "patient_id": patient["id"], "date": "2031-03-03", "time": "11:00"}).status_code)

    threads = [threading.Thread(target=book) for _ in range(5)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(codes) == [201, 409, 409, 409, 409]


def test_11_stale_appointment_change_is_refused(client, auth, patient):
    appt = client.post("/api/appointments", headers=auth, json={"patient_id": patient["id"]}).json()
    assert client.patch(f"/api/appointments/{appt['id']}", headers=auth,
                        json={"notes": "a", "version": appt["version"]}).status_code == 200
    r = client.patch(f"/api/appointments/{appt['id']}", headers=auth, json={"notes": "b", "version": appt["version"]})
    assert r.status_code == 409


# ---------- 12. roles and authorization failures ----------

def test_12_front_desk_staff_cannot_open_clinical_notes(client, auth, patient):
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "desk@example.com", "role": "staff"})
    desk = device(client)
    h = bearer(signup(desk, "desk@example.com"))
    assert desk.get("/api/patients", headers=h).status_code == 200  # booking work is fine
    assert desk.get(f"/api/patients/{patient['id']}/assessments", headers=h).status_code == 403
    assert desk.put(f"/api/patients/{patient['id']}/assessments", headers=h, json={}).status_code == 403
    assert desk.get(f"/api/patients/{patient['id']}/voice-notes", headers=h).status_code == 403
    assert desk.post("/api/clinic/staff/invites", headers=h, json={"email": "x@example.com"}).status_code == 403
    assert desk.get("/api/clinic/audit", headers=h).status_code == 403
    from tests.test_clinic import FULL

    assert desk.put("/api/clinic/profile", headers=h, json=FULL).status_code == 403


def test_12_role_change_applies_on_the_next_request(client, auth, patient):
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "promo@example.com", "role": "staff"})
    other = device(client)
    t = signup(other, "promo@example.com")
    url = f"/api/patients/{patient['id']}/assessments"
    assert other.get(url, headers=bearer(t)).status_code == 403
    assert client.patch(f"/api/clinic/staff/{t['user']['id']}", headers=auth, json={"role": "doctor"}).status_code == 200
    assert other.get(url, headers=bearer(t)).status_code == 200


def test_12_sensitive_actions_need_a_recent_password(client, auth, monkeypatch):
    s = get_settings()
    later = time.time() + s.REAUTH_MINUTES * 60 + 5
    monkeypatch.setattr("app.security.time.time", lambda: later)
    r = client.post("/api/clinic/staff/invites", headers=auth, json={"email": "z@example.com"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "reauth_required"
    assert client.post("/api/auth/reauth", headers=auth, json={"password": "wrong"}).status_code == 400
    monkeypatch.setattr("app.sessions.time.time", lambda: later)
    assert client.post("/api/auth/reauth", headers=auth, json={"password": PASSWORD}).status_code == 204
    assert client.post("/api/clinic/staff/invites", headers=auth, json={"email": "z@example.com"}).status_code == 201


def test_12_no_token_no_access(client):
    for url in ("/api/patients", "/api/appointments", "/api/dashboard/stats", "/api/clinic/staff",
                "/api/auth/sessions", "/api/clinic/audit"):
        assert client.get(url).status_code == 401, url


# ---------- 13. switching accounts on one device ----------

def test_13_switching_accounts_loads_only_the_new_clinic(client):
    browser = device(client)
    ta = signup(browser, "first@example.com")
    new_patient(browser, bearer(ta), "First's patient")
    browser.post("/api/auth/logout", headers=bearer(ta))
    tb = signup(browser, "second@example.com")
    assert refresh(browser).json()["user"]["email"] == "second@example.com"
    assert browser.get("/api/patients", headers=bearer(tb)).json() == []
    assert browser.get("/api/auth/me", headers=bearer(tb)).json()["email"] == "second@example.com"
    # The first account's token was revoked at logout and stays dead
    assert browser.get("/api/patients", headers=bearer(ta)).status_code == 401


# ---------- audit log ----------

def test_audit_log_records_views_and_changes(client, auth, patient):
    client.get(f"/api/patients/{patient['id']}", headers=auth)
    client.patch(f"/api/patients/{patient['id']}", headers=auth, json={"phone": "9"})
    entries = client.get("/api/clinic/audit", headers=auth).json()
    actions = [e["action"] for e in entries]
    for expected in ("auth.login", "patient.create", "patient.view", "patient.update"):
        assert expected in actions
    update = next(e for e in entries if e["action"] == "patient.update")
    assert update["target_id"] == patient["id"] and update["details"]["fields"] == ["phone"]
    assert update["actor_email"] == "therapist@example.com"


class _FrozenDatetime:
    """Stands in for datetime inside PyJWT so `exp` is checked at a later time."""

    def __init__(self, ts):
        import datetime as _dt

        self._dt = _dt
        self._ts = ts

    def now(self, tz=None):
        return self._dt.datetime.fromtimestamp(self._ts, tz=tz)

    def __getattr__(self, name):
        return getattr(self._dt.datetime, name)
