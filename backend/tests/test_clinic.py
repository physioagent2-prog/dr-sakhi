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
    r = client.post("/api/clinic/staff/invites", headers=auth, json={"email": "staff@example.com", "role": "doctor"})
    assert r.status_code == 201, r.text
    staff_headers = signup(client, "staff@example.com")
    got = client.get("/api/clinic/profile", headers=staff_headers).json()
    assert got["id"] == owner["id"] and got["my_role"] == "doctor"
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


# ---------- one team (Clinic Profile > Team) ----------

def team(client, auth):
    return client.get("/api/clinic/staff", headers=auth).json()


def assignable(client, auth):
    """Who can take a patient, by name: (id, qualification)."""
    from app import scheduling
    clinic = client.get("/api/clinic/profile", headers=auth).json()["id"]
    return {m["name"]: (m["id"], m["qualification"]) for m in scheduling.members(repository.ClinicRepo(clinic))}


def test_old_list_gives_access_one_by_one(client, auth):
    listed = [{"name": "Dr. Rao", "role": "Physiotherapist", "qualification": "MPT", "experience_years": 6},
              {"name": "Asha Desk", "role": "Receptionist", "email": "Asha@example.com", "phone": "+91 98000 00001"},
              {"name": "Ramu", "role": "Support staff"}]
    client.put("/api/clinic/profile", headers=auth, json={**FULL, "staff": listed})
    before = assignable(client, auth)
    got = team(client, auth)
    assert [(x["full_name"], x["email"], x["designation"], x["designation_label"]) for x in got["listed"]] == [
        ("Dr. Rao", "", "physiotherapist", "Physiotherapist"), ("Asha Desk", "asha@example.com", "front_desk", "Receptionist"),
        ("Ramu", "", "other", "Support staff")]
    assert got["invites"] == [] and len(got["members"]) == 1          # nobody has access by themselves

    # An email makes the difference: the same person, the same id, now waiting for their first sign-in
    rao = got["listed"][0]
    r = client.post("/api/clinic/staff/invites", headers=auth, json={
        "email": "rao@example.com", "full_name": "Dr. Suresh Rao", "designation": "physiotherapist", "qualification": rao["qualification"],
        "experience_years": rao["experience_years"], "listed_id": rao["id"]})
    assert r.status_code == 201, r.text
    got = team(client, auth)
    assert [x["full_name"] for x in got["listed"]] == ["Asha Desk", "Ramu"]
    assert (got["invites"][0]["qualification"], got["invites"][0]["experience_years"]) == ("MPT", 6)
    assert assignable(client, auth)["Dr. Suresh Rao"] == before["Dr. Rao"]

    theirs = signup(client, "rao@example.com")
    me = client.get("/api/auth/me", headers=theirs).json()
    assert me["access"]["designation"] == "physiotherapist"
    got = team(client, auth)
    member = next(m for m in got["members"] if m["email"] == "rao@example.com")
    assert got["invites"] == [] and member["qualification"] == "MPT"
    assert assignable(client, auth)["Dr. Suresh Rao"] == before["Dr. Rao"]

    # Removed: no access, no name to give patients to, and not back on the old list either
    assert client.delete(f"/api/clinic/staff/{member['user_id']}", headers=auth).status_code == 204
    assert client.get("/api/clinic/profile", headers=theirs).status_code == 401
    assert "Dr. Suresh Rao" not in assignable(client, auth) and "Dr. Rao" not in assignable(client, auth)
    assert [x["full_name"] for x in team(client, auth)["listed"]] == ["Asha Desk", "Ramu"]
    # added again later: still the same person for their patients
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "rao@example.com", "full_name": "Suresh Rao"})
    assert assignable(client, auth)["Suresh Rao"][0] == before["Dr. Rao"][0]


def test_someone_who_was_only_added_can_get_patients_and_be_taken_back(client, auth):
    client.put("/api/clinic/profile", headers=auth, json={**FULL, "staff": []})
    add = {"email": "nina@example.com", "full_name": "Nina Kapoor", "designation": "physiotherapist", "qualification": "BPT"}
    client.post("/api/clinic/staff/invites", headers=auth, json=add)
    first = assignable(client, auth)["Nina Kapoor"]
    assert first[1] == "BPT"
    client.post("/api/clinic/staff/invites", headers=auth, json={**add, "full_name": "Nina K"})        # corrected before they came
    assert [i["full_name"] for i in team(client, auth)["invites"]] == ["Nina K"]
    signup(client, "nina@example.com")
    assert assignable(client, auth)["Nina K"] == first
    nina = next(m for m in team(client, auth)["members"] if not m["you"])
    r = client.patch(f"/api/clinic/staff/{nina['user_id']}", headers=auth, json={"qualification": "MPT", "experience_years": 4})
    assert (r.json()["qualification"], r.json()["experience_years"], r.json()["designation"]) == ("MPT", 4, "physiotherapist")

    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "late@example.com", "full_name": "Late"})
    assert client.delete("/api/clinic/staff/invites/late@example.com", headers=auth).status_code == 204
    assert "Late" not in assignable(client, auth)


def test_a_name_leaves_the_old_list_and_the_profile_page_keeps_it(client, auth):
    saved = client.put("/api/clinic/profile", headers=auth, json=FULL).json()
    # The profile page no longer sends the team: what is there stays
    page = {k: v for k, v in FULL.items() if k != "staff"}
    saved = client.put("/api/clinic/profile", headers=auth, json={**page, "version": saved["version"]}).json()
    assert [s["name"] for s in saved["staff"]] == ["Dr. Rao"]

    rao = team(client, auth)["listed"][0]
    assert client.post("/api/clinic/staff/invites", headers=auth, json={"email": "x@example.com",
                                                                            "listed_id": "mnobody"}).status_code == 404
    r = client.delete(f"/api/clinic/staff/listed/{rao['id']}", headers=auth)
    assert r.json() == {"version": saved["version"] + 1}
    assert team(client, auth)["listed"] == [] and "Dr. Rao" not in assignable(client, auth)
    assert client.delete(f"/api/clinic/staff/listed/{rao['id']}", headers=auth).status_code == 404
    assert client.put("/api/clinic/profile", headers=auth, json={**page, "version": r.json()["version"]}).status_code == 200


def test_only_who_manages_the_team_sees_the_old_list(client, auth):
    client.put("/api/clinic/profile", headers=auth, json=FULL)
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "desk@example.com", "designation": "front_desk"})
    desk = signup(client, "desk@example.com")
    got = team(client, desk)
    assert got["listed"] == [] and got["invites"] == []
    assert client.delete("/api/clinic/staff/listed/mx", headers=desk).status_code == 403
