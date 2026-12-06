"""Clinic onboarding and Profile: drafts, completing, editing, ownership and no duplicates."""

from app import repository

FULL = {
    "clinic": {"name": "Sakhi Physio", "type": "Physiotherapy clinic", "address": "12 MG Road", "city": "Pune",
               "phone": "+91 98765 43210", "email": "Hello@Sakhi.in", "working_days": ["Sat", "Mon", "Tue"],
               "opening_time": "09:00", "closing_time": "19:00"},
    "services": {"selected": ["Orthopaedic", "Sports"], "custom": ["Women's health"]},
    "infrastructure": {"treatment_rooms": 3, "amenities": ["Waiting area", "Parking"]},
    "equipment": [{"name": "TENS", "quantity": 2, "category": "Electrotherapy"}],
    "staff_counts": {"physiotherapists": 2, "receptionists": 1},
    "staff": [{"name": "Dr. Rao", "role": "Physiotherapist", "qualification": "MPT"}],
    "home_visit": {"available": True, "radius_km": 5},
    "capacity": {"patients_per_day": 30, "session_duration_mins": 45},
}


def signup(client, email):
    r = client.post("/api/auth/signup", json={"email": email, "password": "Secret@123", "full_name": "Dr Two"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_new_doctor_has_no_profile(client, auth):
    r = client.get("/api/clinic/profile", headers=auth)
    assert r.status_code == 200 and r.json() is None


def test_needs_sign_in(client):
    assert client.get("/api/clinic/profile").status_code == 401
    assert client.put("/api/clinic/profile", json=FULL).status_code == 401


def test_draft_then_complete(client, auth):
    r = client.put("/api/clinic/profile/draft", headers=auth,
                   json={"clinic": {"name": "Sakhi Physio"}, "onboarding_step": 2})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "draft" and r.json()["onboarding_step"] == 2
    got = client.get("/api/clinic/profile", headers=auth).json()
    assert got["clinic"]["name"] == "Sakhi Physio" and got["status"] == "draft"

    r = client.put("/api/clinic/profile", headers=auth, json=FULL)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "completed" and body["completed_at"]
    assert body["clinic"]["working_days"] == ["Mon", "Tue", "Sat"]
    assert body["clinic"]["email"] == "hello@sakhi.in"
    assert body["created_at"] == got["created_at"]
    # the account's clinic name follows the profile
    assert client.get("/api/auth/me", headers=auth).json()["clinic_name"] == "Sakhi Physio"
    # no more drafts once completed
    assert client.put("/api/clinic/profile/draft", headers=auth, json={}).status_code == 409


def test_incomplete_profile_is_refused(client, auth):
    r = client.put("/api/clinic/profile", headers=auth, json={**FULL, "services": {}, "staff_counts": {}})
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["code"] == "clinic_incomplete"
    assert {m["field"] for m in detail["missing"]} == {"services", "staff_counts.physiotherapists"}
    bad_hours = {**FULL, "clinic": {**FULL["clinic"], "closing_time": "08:00"}}
    assert client.put("/api/clinic/profile", headers=auth, json=bad_hours).json()["detail"]["missing"][0]["field"] \
        == "clinic.closing_time"


def test_bad_values_are_refused(client, auth):
    for clinic in ({"phone": "abc"}, {"email": "nope"}, {"opening_time": "9am"}):
        r = client.put("/api/clinic/profile/draft", headers=auth, json={"clinic": clinic})
        assert r.status_code == 422, clinic
    r = client.put("/api/clinic/profile/draft", headers=auth, json={"equipment": [{"name": "TENS", "quantity": -1}]})
    assert r.status_code == 422


def test_edit_and_no_duplicates(client, auth):
    first = client.put("/api/clinic/profile", headers=auth, json=FULL).json()
    for _ in range(3):  # repeated logins / saves
        client.get("/api/clinic/profile", headers=auth)
    edited = {**FULL, "clinic": {**FULL["clinic"], "name": "Sakhi Physio & Rehab"},
              "equipment": FULL["equipment"] + [{"name": "Ultrasound", "quantity": 1}]}
    r = client.put("/api/clinic/profile", headers=auth, json=edited)
    assert r.status_code == 200
    assert r.json()["id"] == first["id"] and len(r.json()["equipment"]) == 2
    table = repository.get_table()
    clinics = [i for i in table.scan()["Items"] if i.get("type") == "clinic"]
    members = [i for i in table.scan()["Items"] if i.get("type") == "clinic_member"]
    assert len(clinics) == 1 and len(members) == 1
    assert client.get("/api/clinic/profile", headers=auth).json()["clinic"]["name"] == "Sakhi Physio & Rehab"


def test_doctors_only_see_their_own_clinic(client, auth):
    client.put("/api/clinic/profile", headers=auth, json=FULL)
    other = signup(client, "second@example.com")
    assert client.get("/api/clinic/profile", headers=other).json() is None
    client.put("/api/clinic/profile", headers=other, json={**FULL, "clinic": {**FULL["clinic"], "name": "Other"}})
    assert client.get("/api/clinic/profile", headers=auth).json()["clinic"]["name"] == "Sakhi Physio"


def test_staff_member_cannot_edit(client, auth):
    owner = client.put("/api/clinic/profile", headers=auth, json=FULL).json()
    staff_headers = signup(client, "staff@example.com")
    staff = repository.get_user_by_email("staff@example.com")
    repository._put({"PK": f"MEMBER#{staff['id']}", "SK": f"CLINIC#{owner['id']}", "type": "clinic_member",
                     "clinic_id": owner["id"], "user_id": staff["id"], "role": "physiotherapist"})
    got = client.get("/api/clinic/profile", headers=staff_headers).json()
    assert got["id"] == owner["id"] and got["my_role"] == "physiotherapist"
    assert client.put("/api/clinic/profile", headers=staff_headers, json=FULL).status_code == 403


def test_old_clinic_setup_record_becomes_a_draft(client, auth):
    user = repository.get_user_by_email("therapist@example.com")
    repository._put({"PK": f"CLINIC#{user['id']}", "SK": "PROFILE", "type": "clinic", "uid": user["id"],
                     "clinic_name": "Old Name", "address": "Old St", "working_days": ["Monday", "Friday"],
                     "machines": ["IFT"], "specializations": ["Neuro"], "home_visit_available": True,
                     "updated_at": "2026-01-01T00:00:00+00:00"})
    got = client.get("/api/clinic/profile", headers=auth).json()
    assert got["status"] == "draft"
    assert got["clinic"]["name"] == "Old Name" and got["clinic"]["working_days"] == ["Mon", "Fri"]
    assert got["equipment"][0]["name"] == "IFT" and got["home_visit"]["available"] is True
    saved = client.put("/api/clinic/profile", headers=auth, json=FULL).json()
    assert saved["id"] == user["id"] and saved["status"] == "completed"
