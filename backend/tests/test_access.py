"""Individual staff access: the server decides for every request, one person's change never touches another, and a change works
without signing in again."""

import pytest
from fastapi.routing import APIRoute

from app import permissions
from tests.test_security import PASSWORD, bearer, device, login, new_patient, signup

# Routes that every signed-in member may use: their own account, and what the app needs to draw itself
OPEN = {
    "GET /api/dashboard/stats", "GET /api/dashboard/plans",             # counted from what the person may see
    "GET /api/clinic/profile",                                          # a short form without clinic.view
    "PUT /api/clinic/profile", "PUT /api/clinic/profile/draft",         # clinic.edit, checked inside with its own message
    "GET /api/clinic/staff",                                            # only themselves without staff.view
    "POST /api/clinic/invites/accept",
    "GET /api/staff/me", "PUT /api/staff/me", "PUT /api/staff/me/photo", "DELETE /api/staff/me/photo",     # their own
    "GET /api/staff/{user_id}/photo",                                   # staff.view, checked inside
    "GET /api/notifications", "GET /api/notifications/summary", "POST /api/notifications/seen",             # their own
    "GET /api/clinic/brand", "GET /api/clinic/brand/logo", "GET /api/clinic/brand/letterpad",
}


def join(client, h, email, name="", **what):
    """The owner adds someone, who then signs up. Returns their own device, their headers and their membership."""
    r = client.post("/api/clinic/staff/invites", headers=h, json={"email": email, "full_name": name, **what})
    assert r.status_code == 201, r.text
    c = device(client)
    t = signup(c, email, name or email.split("@")[0])
    return c, bearer(t), t["user"]


def access(client, h, uid):
    r = client.get(f"/api/access/staff/{uid}", headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def switch(client, h, uid, on=(), off=(), **more):
    now = access(client, h, uid)
    keys = (set(now["on"]) | set(on)) - set(off)
    return client.put(f"/api/access/staff/{uid}", headers=h, json={"on": sorted(keys), "version": now["version"], **more})


def routes(where, prefix=""):
    for r in where.routes:
        if isinstance(r, APIRoute):
            yield prefix + r.path, r
        elif hasattr(r, "original_router"):
            yield from routes(r.original_router, prefix + (r.include_context.prefix or ""))


def test_every_route_has_a_permission(client):
    """A new route without one fails here."""
    def guarded(dep):
        return any(getattr(d.call, "__qualname__", "").startswith(("require.", "require_any.")) or guarded(d) for d in dep.dependencies)

    found = [(p, r) for p, r in routes(client.app) if p.startswith("/api/") and not p.startswith(("/api/auth/", "/api/health"))]
    assert len(found) > 100
    assert {f"{m} {p}" for p, r in found for m in r.methods if not guarded(r.dependant)} == OPEN


def test_designations_are_consistent():
    for d in permissions.DESIGNATIONS.values():
        assert permissions.working(d.defaults) == d.defaults
    assert "access.manage" not in permissions.DESIGNATIONS["clinic_admin"].defaults


def test_two_people_with_the_same_designation(client, auth, patient):
    a, ha, ua = join(client, auth, "a@example.com", "Sara", designation="physiotherapist")
    b, hb, ub = join(client, auth, "b@example.com", "Ravi", designation="physiotherapist")
    assert ua["access"]["title"] == "Physiotherapist" and ua["access"]["permissions"] == ub["access"]["permissions"]
    assert a.get("/api/billing/invoices", headers=ha).status_code == 403
    r = switch(client, auth, ua["id"], on=["billing.view", "patients.all"], reason="Helps at the desk")
    assert r.status_code == 200 and r.json()["custom"] and r.json()["status"] == "custom"
    # Works on the very next request, with the same token; Ravi's access is as it was
    r = a.get("/api/billing/invoices", headers=ha)
    assert r.status_code == 200 and r.headers["X-Access-Version"] == "1"
    assert "billing.view" in a.get("/api/auth/me", headers=ha).json()["access"]["permissions"]
    assert b.get("/api/billing/invoices", headers=hb).status_code == 403
    assert not access(client, auth, ub["id"])["custom"]
    # And back
    assert switch(client, auth, ua["id"], off=["billing.view"]).status_code == 200
    assert a.get("/api/billing/invoices", headers=ha).status_code == 403
    [last, first] = client.get("/api/access/history", headers=auth).json()
    assert first["reason"] == "Helps at the desk" and first["by_name"] == "Test Therapist" and first["name"] == "Sara"
    assert {(c["permission"], c["old"], c["new"]) for c in first["changes"]} == {
        ("billing.view", False, True), ("patients.all", False, True)}
    assert [c["permission"] for c in last["changes"]] == ["billing.view"]


def test_a_permission_needs_the_ones_below_it(client, auth):
    _, _, u = join(client, auth, "a@example.com", designation="patient_coordinator")
    r = switch(client, auth, u["id"], on=["assessments.edit"])
    assert "assessments.edit" not in r.json()["on"]
    r = switch(client, auth, u["id"], on=permissions.with_needed("assessments.edit"))
    assert {"assessments.edit", "assessments.view", "patients.history"} <= set(r.json()["on"])


def test_nobody_changes_their_own_or_the_owners_access(client, auth):
    owner = client.get("/api/auth/me", headers=auth).json()
    c, h, u = join(client, auth, "a@example.com", designation="doctor")
    assert c.get("/api/access/staff", headers=h).status_code == 403
    assert c.put(f"/api/access/staff/{u['id']}", headers=h, json={"on": sorted(permissions.ALL), "version": 0}).status_code == 403
    assert switch(client, auth, u["id"], on=["access.manage", "staff.manage"]).status_code == 200
    # Even with the right to manage access
    for uid in (u["id"], owner["id"]):
        r = c.put(f"/api/access/staff/{uid}", headers=h, json={"on": [], "version": 1})
        assert r.status_code == 403, r.text
    assert client.put(f"/api/access/staff/{owner['id']}", headers=auth, json={"on": [], "version": 0}).status_code == 403


def test_a_manager_gives_only_what_they_have(client, auth):
    c, h, u = join(client, auth, "boss@example.com", designation="doctor")
    _, _, desk = join(client, auth, "desk@example.com", designation="front_desk")
    _, _, admin = join(client, auth, "admin@example.com", designation="clinic_admin")
    switch(client, auth, u["id"], on=["access.manage", "staff.manage"])
    d = access(c, h, desk["id"])
    assert d["can_change"] and "audit.view" in d["locked"] and "access.manage" in d["locked"]
    r = switch(c, h, desk["id"], on=["audit.view", "access.manage", "billing.discount"])
    assert "billing.discount" in r.json()["on"] and not {"audit.view", "access.manage"} & set(r.json()["on"])
    assert switch(c, h, admin["id"], off=["billing.view"]).status_code == 403
    # Nor by a designation with more access
    r = c.post("/api/clinic/staff/invites", headers=h, json={"email": "x@example.com", "designation": "clinic_admin"})
    assert r.status_code == 403
    r = c.post("/api/clinic/staff/invites", headers=h, json={"email": "y@example.com", "designation": "physiotherapist"})
    assert r.status_code == 201


def test_two_managers_saving_at_once(client, auth):
    _, _, u = join(client, auth, "a@example.com", designation="front_desk")
    on = access(client, auth, u["id"])["on"]
    url = f"/api/access/staff/{u['id']}"
    assert client.put(url, headers=auth, json={"on": on[:-1], "version": 0}).status_code == 200
    r = client.put(url, headers=auth, json={"on": on, "version": 0})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "stale_version" and r.json()["detail"]["current_version"] == 1


def test_disable_all_enable_all_and_reset(client, auth, patient):
    c, h, u = join(client, auth, "a@example.com", designation="front_desk")
    url = f"/api/access/staff/{u['id']}"
    assert client.put(url, headers=auth, json={"on": [], "version": 0}).json()["status"] == "none"
    # Nothing is open, and nothing breaks: the app still gets its frame
    assert c.get("/api/patients", headers=h).status_code == 403
    for ok in ("/api/auth/me", "/api/dashboard/stats", "/api/dashboard/plans", "/api/clinic/profile", "/api/clinic/staff"):
        assert c.get(ok, headers=h).status_code == 200, ok
    assert c.get("/api/dashboard/stats", headers=h).json()["total_patients"] == 0
    r = client.put(url, headers=auth, json={"on": sorted(permissions.ALL), "version": 1})
    assert r.json()["enabled"] == r.json()["total"]
    r = client.post(url + "/reset", headers=auth, json={"version": 2})
    assert r.status_code == 200 and not r.json()["custom"] and r.json()["status"] == "default"
    assert c.get("/api/patients", headers=h).status_code == 200


def test_a_new_designation_keeps_or_replaces_the_access(client, auth):
    _, _, u = join(client, auth, "a@example.com", designation="front_desk")
    switch(client, auth, u["id"], on=["billing.discount"])
    url = f"/api/clinic/staff/{u['id']}"
    before = set(access(client, auth, u["id"])["on"])
    r = client.patch(url, headers=auth, json={"designation": "physiotherapist", "keep_access": True})
    assert r.status_code == 200 and r.json()["designation_label"] == "Physiotherapist"
    now = access(client, auth, u["id"])
    assert set(now["on"]) == before and now["custom"]
    r = client.patch(url, headers=auth, json={"designation": "other", "designation_title": "Yoga teacher"})
    assert r.json()["designation_label"] == "Yoga teacher"
    now = access(client, auth, u["id"])
    assert not now["custom"] and set(now["on"]) == permissions.DESIGNATIONS["other"].defaults
    notes = [r["note"] for r in client.get("/api/access/history", headers=auth, params={"user_id": u["id"]}).json()]
    assert notes[0] == "Designation: Physiotherapist to Yoga teacher"


def test_only_their_own_patients(client, auth):
    c, h, u = join(client, auth, "a@example.com", "Sara", designation="physiotherapist")
    mine, other = new_patient(client, auth, "Asha"), new_patient(client, auth, "Bina")
    staff = next(s for s in client.get("/api/appointments/options", headers=auth).json()["members"] if s["name"] == "Sara")
    body = {"date": "2030-01-07", "time": "10:00"}
    r = client.post("/api/appointments", headers=auth, json={**body, "patient_id": mine["id"], "staff_id": staff["id"]})
    assert r.status_code == 201, r.text
    r = client.post("/api/appointments", headers=auth, json={**body, "time": "12:00", "patient_id": other["id"]})
    assert r.status_code == 201, r.text
    assert [p["id"] for p in c.get("/api/patients", headers=h).json()] == [mine["id"]]
    assert [a["patient_id"] for a in c.get("/api/appointments", headers=h).json()] == [mine["id"]]
    assert c.get("/api/dashboard/stats", headers=h).json()["total_patients"] == 1
    for path in ("", "/profile", "/assessments", "/voice-notes", "/scans"):
        assert c.get(f"/api/patients/{other['id']}{path}", headers=h).status_code == 404, path
        assert c.get(f"/api/patients/{mine['id']}{path}", headers=h).status_code == 200, path
    assert c.get(f"/api/treatment/patients/{other['id']}", headers=h).status_code == 404


def test_hidden_details_are_not_sent_and_not_wiped(client, auth):
    c, h, u = join(client, auth, "a@example.com", designation="front_desk")
    switch(client, auth, u["id"], off=["patients.contact"])
    p = client.post("/api/patients", headers=auth, json={"full_name": "Asha", "phone": "9800000000", "email": "asha@example.com",
                                                         "medical_history": "Diabetes", "extra": {"age": 40, "allergies": "Dust"}}).json()
    seen = c.get(f"/api/patients/{p['id']}", headers=h).json()
    assert (seen["phone"], seen["email"], seen["medical_history"], seen["extra"]) == ("", None, "", {"age": 40})
    # Their app sends the whole form back, with the parts it could not show empty
    r = c.patch(f"/api/patients/{p['id']}", headers=h, json={**{k: seen[k] for k in ("phone", "email", "medical_history", "extra")},
                                                             "full_name": "Asha Mehta", "extra": {"age": 41}})
    assert r.status_code == 200, r.text
    now = client.get(f"/api/patients/{p['id']}", headers=auth).json()
    assert (now["full_name"], now["phone"], now["email"], now["medical_history"]) == (
        "Asha Mehta", "9800000000", "asha@example.com", "Diabetes")
    assert now["extra"] == {"age": 41, "allergies": "Dust"}


def test_a_discount_needs_its_own_permission(client, auth, patient):
    c, h, _ = join(client, auth, "a@example.com", designation="front_desk")
    line = {"description": "Session", "rate_paise": 100000}
    body = {"patient_id": patient["id"], "request_id": "req-discount-1", "lines": [{**line, "discount_paise": 5000}]}
    r = c.post("/api/billing/invoices", headers=h, json=body)
    assert r.status_code == 403 and r.json()["detail"]["permission"] == "billing.discount"
    r = c.post("/api/billing/invoices", headers=h, json={**body, "lines": [line], "discount": {"type": "percent", "value": 1000}})
    assert r.status_code == 403
    # A draft the owner made with a discount can still be worked on
    inv = client.post("/api/billing/invoices", headers=auth, json=body)
    assert inv.status_code == 201, inv.text
    head = inv.json()["head"]
    r = c.put(f"/api/billing/invoices/{head['id']}", headers=h,
              json={"lines": body["lines"], "notes": "Thank you", "version": head["version"]})
    assert r.status_code == 200, r.text


# ---------- joining ----------

@pytest.mark.parametrize("first", ["invite", "account"])
def test_staff_join_the_clinic_and_never_their_own(client, auth, first):
    """The invite never runs out, and it also works for someone who made an account before they were added."""
    c = device(client)
    if first == "account":
        assert signup(c, "sara@example.com", "Sara")["user"]["clinic_role"] == "owner"
    r = client.post("/api/clinic/staff/invites", headers=auth, json={"email": "Sara@Example.com", "full_name": "Sara Shah",
                                                                     "designation": "senior_physiotherapist"})
    assert r.status_code == 201, r.text
    user = (signup(c, "sara@example.com", "Sara") if first == "invite" else login(c, "sara@example.com"))["user"]
    owner = client.get("/api/auth/me", headers=auth).json()
    assert user["clinic_id"] == owner["clinic_id"] and user["access"]["designation"] == "senior_physiotherapist"
    team = client.get("/api/clinic/staff", headers=auth).json()
    assert team["invites"] == [] and [m["full_name"] for m in team["members"]] == ["Test Therapist", "Sara Shah"]


def test_a_clinic_in_use_is_not_left_by_itself(client, auth):
    c = device(client)
    h = bearer(signup(c, "sara@example.com", "Sara"))
    new_patient(c, h, "Asha")
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "sara@example.com", "designation": "doctor"})
    user = login(c, "sara@example.com")["user"]
    assert user["clinic_role"] == "owner" and user["clinic_id"] == user["id"]


def test_a_removed_person_has_no_way_back_until_added_again(client, auth):
    c, h, u = join(client, auth, "a@example.com", designation="doctor")
    assert client.delete(f"/api/clinic/staff/{u['id']}", headers=auth).status_code == 204
    assert c.get("/api/patients", headers=h).status_code == 401
    r = c.post("/api/auth/login", json={"email": "a@example.com", "password": PASSWORD})
    assert r.status_code == 403
    client.post("/api/clinic/staff/invites", headers=auth, json={"email": "a@example.com", "designation": "front_desk"})
    assert login(c, "a@example.com")["user"]["access"]["designation"] == "front_desk"


# ---------- staff profile ----------

def test_staff_profile(client, auth):
    c, h, u = join(client, auth, "sara@example.com", "Sara Shah", designation="physiotherapist")
    me = c.get("/api/staff/me", headers=h).json()
    assert me["full_name"] == "Sara Shah" and me["designation_label"] == "Physiotherapist" and not me["complete"]
    assert me["clinic"]["owner_name"] == "Test Therapist" and me["missing"] == ["Mobile number", "Date of birth", "Address"]
    body = {"full_name": "Dr. Sara Shah", "phone": "98000 00000", "date_of_birth": "1995-02-01", "address": "12 Lake Road",
            "designation": "clinic_admin", "role": "owner"}      # the last two are not theirs to change
    for bad in ({"phone": "123"}, {"date_of_birth": "2024-01-01"}, {"full_name": " "}):
        assert c.put("/api/staff/me", headers=h, json={**body, **bad}).status_code == 422, bad
    r = c.put("/api/staff/me", headers=h, json=body)
    assert r.status_code == 200, r.text
    me = r.json()
    assert me["complete"] and me["phone"] == "9800000000" and me["age"] >= 31 and me["designation"] == "physiotherapist"
    now = c.get("/api/auth/me", headers=h).json()
    assert now["full_name"] == "Dr. Sara Shah" and now["access"] == u["access"] and now["clinic_role"] == "doctor"
    [_, member] = client.get("/api/clinic/staff", headers=auth).json()["members"]
    assert member["full_name"] == "Dr. Sara Shah" and member["profile_complete"]
    # A second sign-in keeps it
    assert login(c, "sara@example.com")["user"]["full_name"] == "Dr. Sara Shah"


def test_staff_photo_and_other_clinics(client, auth):
    import io

    from PIL import Image

    c, h, u = join(client, auth, "sara@example.com", "Sara", designation="physiotherapist")
    out = io.BytesIO()
    Image.new("RGB", (900, 1200), "teal").save(out, "PNG")
    r = c.put("/api/staff/me/photo", headers=h, content=out.getvalue())
    assert r.status_code == 200 and r.json()["photo"]
    r = client.get(f"/api/staff/{u['id']}/photo", headers=auth)
    assert r.status_code == 200 and Image.open(io.BytesIO(r.content)).size == (320, 320)
    assert client.get("/api/access/staff", headers=auth).json()[1]["photo"]
    assert c.put("/api/staff/me/photo", headers=h, content=b"nothing").status_code == 415
    other = device(client)
    o = bearer(signup(other, "b@clinic-b.com", "Dr B"))
    for path in (f"/api/staff/{u['id']}/photo", f"/api/staff/{u['id']}", f"/api/access/staff/{u['id']}"):
        assert other.get(path, headers=o).status_code == 404, path
    assert c.delete("/api/staff/me/photo", headers=h).json()["photo"] == ""
    # The clinic's own profile stays the owner's
    assert c.put("/api/clinic/profile", headers=h, json={"clinic": {"name": "Mine"}}).status_code == 403
