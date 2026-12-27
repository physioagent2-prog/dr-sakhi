"""One email in several clinics: choosing one after signing in, switching with a new sign-in, and losing access to one of them."""

import io

import pytest
from PIL import Image

from app import repository, sessions
from app.db import get_table
from tests.test_access import join
from tests.test_security import PASSWORD, bearer, device, login, new_patient, refresh, signup


def clinic(client, email, name):
    """A clinic in use, with its owner. Returns the owner's headers and the clinic id."""
    c = device(client)
    t = signup(c, email, f"Dr {name}")
    h = bearer(t)
    r = c.put("/api/clinic/profile/draft", headers=h, json={"clinic": {"name": name}})
    assert r.status_code == 200, r.text
    new_patient(c, h, f"Patient of {name}")
    return h, t["user"]["clinic_id"]


def invite(client, h, email, designation):
    r = client.post("/api/clinic/staff/invites", headers=h, json={"email": email, "full_name": "Sara Shah", "designation": designation})
    assert r.status_code == 201, r.text


def patients(c, h):
    r = c.get("/api/patients", headers=h)
    return [p["full_name"] for p in r.json()] if r.status_code == 200 else r.json()["detail"]["code"]


def choose(c, h, clinic_id):
    return c.post("/api/auth/clinics/choose", headers=h, json={"clinic_id": clinic_id})


@pytest.fixture
def two(client):
    """Sara is added by two clinics before she has an account."""
    a, b = clinic(client, "a@example.com", "Alpha Physio"), clinic(client, "b@example.com", "Beta Rehab")
    invite(client, a[0], "sara@example.com", "doctor")
    invite(client, b[0], "sara@example.com", "front_desk")
    return {"a": a, "b": b}


def test_first_sign_in_asks_which_clinic(client, two):
    png = io.BytesIO()
    Image.new("RGB", (80, 60), "#0a7").save(png, "PNG")
    assert client.put("/api/clinic/brand/logo", headers=two["a"][0], content=png.getvalue()).status_code == 200
    c = device(client)
    t = signup(c, "sara@example.com", "Sara")
    h = bearer(t)
    assert t["choose_clinic"] and t["user"]["clinic_id"] == ""
    assert patients(c, h) == "choose_clinic"                                    # nothing is open before the choice
    assert c.get("/api/auth/me", headers=h).status_code == 403
    assert refresh(c).json()["choose_clinic"]                                   # the app was closed on the page with the cards

    cards = c.get("/api/auth/clinics", headers=h).json()
    assert [(x["name"], x["owner_name"], x["designation"], x["invited"]) for x in cards] == [
        ("Alpha Physio", "Dr Alpha Physio", "Doctor", True), ("Beta Rehab", "Dr Beta Rehab", "Front desk", True)]
    assert cards[0]["logo"].startswith("data:image/png;base64,") and cards[1]["logo"] == ""

    r = choose(c, h, two["b"][1])
    assert r.status_code == 200 and not r.json()["choose_clinic"]
    hb = bearer(r.json())
    me = c.get("/api/auth/me", headers=hb).json()
    assert me["clinic_id"] == two["b"][1] and me["access"]["designation"] == "front_desk"
    assert patients(c, hb) == ["Patient of Beta Rehab"]
    assert c.get("/api/auth/clinics", headers=h).status_code == 401             # the session of the choice is used up
    assert login(device(client), "sara@example.com")["user"]["clinic_id"] == two["b"][1]      # remembered: no question again


def test_only_ones_own_clinics_can_be_chosen(client, two):
    stranger = clinic(client, "c@example.com", "Gamma")[1]
    c = device(client)
    h = bearer(signup(c, "sara@example.com", "Sara"))
    assert choose(c, h, stranger).status_code == 404
    assert choose(c, h, "no-such-clinic").status_code == 404
    client.delete("/api/clinic/staff/invites/sara@example.com", headers=two["a"][0])
    assert choose(c, h, two["a"][1]).status_code == 404                         # taken back while she was looking at it
    assert patients(c, h) == "choose_clinic"


def test_choosing_ends_after_a_while(client, two, monkeypatch):
    c = device(client)
    h = bearer(signup(c, "sara@example.com", "Sara"))
    later = sessions.time.time() + sessions.CHOOSE_SECONDS + 5
    monkeypatch.setattr(sessions.time, "time", lambda: later)
    assert choose(c, h, two["a"][1]).status_code == 401
    assert refresh(c).json()["detail"]["code"] == "session_expired"


def member_of_both(client, two):
    c = device(client)
    h = bearer(choose(c, bearer(signup(c, "sara@example.com", "Sara")), two["a"][1]).json())
    return c, h


def test_switching_needs_a_new_sign_in(client, two):
    c, h = member_of_both(client, two)
    assert patients(c, h) == ["Patient of Alpha Physio"]
    assert choose(c, h, two["b"][1]).json()["detail"]["code"] == "reauth_required"      # no way around the sign-in
    assert c.post("/api/auth/clinics/switch", headers=h, json={"clinic_id": two["a"][1]}).status_code == 400
    r = c.post("/api/auth/clinics/switch", headers=h, json={"clinic_id": two["b"][1]})
    assert r.status_code == 200 and r.json() == {"clinic_id": two["b"][1], "name": "Beta Rehab", "email": "sara@example.com"}
    assert patients(c, h) == "session_revoked" and refresh(c).status_code == 401
    assert c.post("/api/auth/login", json={"email": "sara@example.com", "password": "Wrong@123"}).status_code == 401
    t = login(c, "sara@example.com")
    assert t["user"]["clinic_id"] == two["b"][1] and t["user"]["access"]["title"] == "Front desk"
    assert patients(c, bearer(t)) == ["Patient of Beta Rehab"]
    log = client.get("/api/clinic/audit", headers=two["a"][0]).json()
    assert any(e["action"] == "auth.clinic_switched" for e in log) and "Beta" not in str(log)       # other clinics are nobody's business


def test_permissions_are_per_clinic(client, two):
    c, h = member_of_both(client, two)
    can_a = set(c.get("/api/auth/me", headers=h).json()["access"]["denied"])
    c.post("/api/auth/clinics/switch", headers=h, json={"clinic_id": two["b"][1]})
    can_b = set(login(c, "sara@example.com")["user"]["access"]["denied"])
    assert "assessments.view" in can_b - can_a


def test_removal_ends_one_clinic_at_once_and_keeps_the_other(client, two):
    c, h = member_of_both(client, two)
    tablet = device(client)
    c.post("/api/auth/clinics/switch", headers=h, json={"clinic_id": two["b"][1]})
    hb = bearer(login(tablet, "sara@example.com"))                              # the tablet stays in Beta
    c.post("/api/auth/login", json={"email": "sara@example.com", "password": PASSWORD})
    uid = client.get("/api/clinic/staff", headers=two["a"][0]).json()["members"][1]["user_id"]
    repository.remember_clinic({"email": "sara@example.com"}, two["a"][1])
    ha = bearer(login(c, "sara@example.com"))
    assert patients(c, ha) == ["Patient of Alpha Physio"]

    assert client.delete(f"/api/clinic/staff/{uid}", headers=two["a"][0]).status_code == 204
    assert patients(c, ha) == "access_revoked"
    r = refresh(c)
    assert r.status_code == 401 and r.json()["detail"]["code"] == "access_revoked"
    assert patients(tablet, hb) == ["Patient of Beta Rehab"]                    # the other clinic goes on

    t = login(c, "sara@example.com")                                            # the account is still there
    assert t["user"]["clinic_id"] == two["b"][1] and not t["choose_clinic"]
    assert [x["name"] for x in c.get("/api/auth/clinics", headers=bearer(t)).json()] == ["Beta Rehab"]
    assert c.post("/api/auth/clinics/switch", headers=bearer(t), json={"clinic_id": two["a"][1]}).status_code == 404

    done = {e["action"]: e for e in client.get("/api/clinic/audit", headers=two["a"][0]).json()}
    assert done["staff.removed"]["target_id"] == uid and done["staff.removed"]["details"]["designation"] == "Doctor"
    assert done["access.revoked"]["details"]["sessions_signed_out"] == 1
    assert "Removed from the clinic" in client.get("/api/access/history", headers=two["a"][0]).json()[0]["note"]


def test_a_new_clinic_asks_once(client, auth):
    """Somebody with a clinic in use is added by another one: they are asked at the next sign-in, and not again after that."""
    other, other_id = clinic(client, "b@example.com", "Beta Rehab")
    new_patient(client, auth, "Asha")
    own = client.get("/api/auth/me", headers=auth).json()["clinic_id"]
    c = device(client)
    assert login(c, "therapist@example.com")["user"]["clinic_id"] == own       # one clinic: never asked
    invite(client, other, "therapist@example.com", "doctor")
    t = login(c, "therapist@example.com")
    assert t["choose_clinic"]
    cards = c.get("/api/auth/clinics", headers=bearer(t)).json()
    assert [(x["designation"], x["invited"]) for x in cards] == [("Doctor", True), ("Clinic owner", False)]
    assert choose(c, bearer(t), own).json()["user"]["clinic_role"] == "owner"
    t = login(c, "therapist@example.com")
    assert t["user"]["clinic_id"] == own                                        # the invitation waits under Switch Clinic
    c.post("/api/auth/clinics/switch", headers=bearer(t), json={"clinic_id": other_id})
    t = login(c, "therapist@example.com")
    assert t["user"]["clinic_id"] == other_id and t["user"]["access"]["designation"] == "doctor"
    assert patients(client, auth) == ["Asha"]                                   # their own clinic is untouched


def test_an_empty_clinic_of_ones_own_is_not_offered(client, two):
    c = device(client)
    h = bearer(signup(c, "early@example.com", "Early"))                         # an account before any clinic added them
    for x in "ab":
        invite(client, two[x][0], "early@example.com", "physiotherapist")
    h = bearer(login(c, "early@example.com"))
    assert [x["name"] for x in c.get("/api/auth/clinics", headers=h).json()] == ["Alpha Physio", "Beta Rehab"]
    assert choose(c, h, two["a"][1]).status_code == 200


def test_people_with_one_clinic_are_never_asked(client, auth):
    c, h, u = join(client, auth, "sara@example.com", "Sara", designation="doctor")
    for _ in range(2):
        t = login(c, "sara@example.com")
        assert not t["choose_clinic"] and t["user"]["clinic_id"] == u["clinic_id"]
    assert len(c.get("/api/auth/clinics", headers=bearer(t)).json()) == 1


# ---------- clinics and staff from before the new profiles ----------

def test_new_clinic_details_are_asked_until_added_or_skipped(client, auth):
    todo = lambda: client.get("/api/clinic/brand", headers=auth).json()["todo"]     # noqa: E731
    me = client.get("/api/auth/me", headers=auth).json()
    client.put("/api/clinic/profile/draft", headers=auth, json={"clinic": {"name": "Old Clinic"}})
    assert todo() == []                                                         # still being set up: the setup itself asks
    get_table().update_item(Key={"PK": f"CLINIC#{me['clinic_id']}", "SK": "PROFILE"}, UpdateExpression="SET completed_at = :t",
                            ExpressionAttributeValues={":t": "2026-11-20T10:00:00+00:00"})
    assert todo() == ["logo", "letterpad"]
    png = io.BytesIO()
    Image.new("RGB", (80, 60), "#0a7").save(png, "PNG")
    client.put("/api/clinic/brand/logo", headers=auth, content=png.getvalue())
    assert todo() == ["letterpad"]
    assert client.put("/api/clinic/brand/skip", headers=auth, json={"what": "letterpad"}).json()["todo"] == []
    client.delete("/api/clinic/brand/logo", headers=auth)
    assert todo() == ["logo"]
    client.put("/api/clinic/brand/skip", headers=auth, json={"what": "letterpad", "skip": False})
    assert todo() == ["logo", "letterpad"]
    c, h, _ = join(client, auth, "sara@example.com", designation="front_desk")
    assert c.put("/api/clinic/brand/skip", headers=h, json={"what": "logo"}).status_code == 403


def test_staff_from_before_the_profiles(client, auth):
    c, h, u = join(client, auth, "sara@example.com", "Sara", designation="doctor")
    assert not c.get("/api/staff/me", headers=h).json()["earlier"]
    repository.change_member(u["id"], u["clinic_id"], {"accepted_at": "2026-12-01T10:00:00+00:00"})
    me = c.get("/api/staff/me", headers=h).json()
    assert me["earlier"] and not me["complete"]


# ------------------------------------------------------------------ "My clinic added me"

def join_signup(c, email):
    r = c.post("/api/auth/signup", json={"email": email, "password": PASSWORD, "clinic_name": "Typed by mistake", "joining": True})
    assert r.status_code == 201, r.text
    return r.json()


def test_somebody_their_clinic_added_goes_straight_in(client):
    h, clinic_id = clinic(client, "a@example.com", "Alpha Physio")
    invite(client, h, "sara@example.com", "front_desk")
    t = join_signup(device(client), "sara@example.com")
    assert not t["choose_clinic"] and (t["user"]["clinic_id"], t["user"]["clinic_role"]) == (clinic_id, "staff")
    # the name comes from the clinic: nobody asks for it again
    assert t["user"]["full_name"] == repository.get_user_by_email("sara@example.com")["full_name"] == "Sara Shah"
    members = client.get("/api/clinic/staff", headers=h).json()["members"]
    assert "Sara Shah" in [m["full_name"] for m in members if m["email"] == "sara@example.com"]


def test_an_email_no_clinic_added_waits_and_never_gets_an_empty_clinic(client):
    c = device(client)
    t = join_signup(c, "sara@example.com")
    h = bearer(t)
    assert t["choose_clinic"] and t["user"]["start"] == "team"
    assert t["user"]["clinic_id"] == t["user"]["clinic_name"] == t["user"]["full_name"] == ""
    assert patients(c, h) == "choose_clinic" and c.get("/api/auth/clinics", headers=h).json() == []
    assert refresh(c).json()["choose_clinic"] and login(c, "sara@example.com")["choose_clinic"]       # closing the app changes nothing
    user = repository.get_user_by_email("sara@example.com")
    assert repository.list_memberships(user["id"]) == []

    owner, clinic_id = clinic(client, "a@example.com", "Alpha Physio")
    assert choose(c, h, clinic_id).json()["detail"]["code"] == "clinic_gone"                          # saying it gives no access
    invite(client, owner, "sara@example.com", "front_desk")
    assert [x["clinic_id"] for x in c.get("/api/auth/clinics", headers=h).json()] == [clinic_id]      # "Check again"
    # starting an own clinic now would hide the one that is waiting
    r = c.post("/api/auth/clinics/own", headers=h, json={"clinic_name": "Sara Physio"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "clinic_waiting"
    t = choose(c, h, clinic_id).json()
    assert t["user"]["clinic_id"] == clinic_id and patients(c, bearer(t)) == ["Patient of Alpha Physio"]
    assert len(repository.list_memberships(user["id"])) == 1

    # removed later: no access, and still no clinic of their own
    assert client.delete(f"/api/clinic/staff/{user['id']}", headers=owner).status_code == 204
    r = c.post("/api/auth/login", json={"email": "sara@example.com", "password": PASSWORD})
    assert r.json()["detail"]["code"] == "access_revoked"


def test_waiting_by_mistake_an_owner_can_still_start_their_clinic(client):
    c = device(client)
    h = bearer(join_signup(c, "sara@example.com"))
    assert c.post("/api/auth/clinics/own", headers=h, json={"clinic_name": "  "}).status_code == 422
    t = c.post("/api/auth/clinics/own", headers=h, json={"clinic_name": " Sara Physio ", "full_name": "Dr. Sara"}).json()
    assert [t["user"][k] for k in ("clinic_role", "clinic_name", "full_name", "start")] == ["owner", "Sara Physio", "Dr. Sara", ""]
    assert c.post("/api/auth/clinics/own", headers=h, json={"clinic_name": "Again"}).status_code == 401      # that session is over
    h = bearer(t)
    assert c.post("/api/auth/clinics/own", headers=h, json={"clinic_name": "Again"}).json()["detail"]["code"] == "reauth_required"
    assert login(c, "sara@example.com")["user"]["clinic_role"] == "owner"


def test_an_owner_signs_up_as_before(client):
    r = client.post("/api/auth/signup", json={"email": "sara@example.com", "password": PASSWORD, "full_name": " "})
    assert r.status_code == 422                                                 # an owner still writes their name
    t = signup(device(client), "sara@example.com")
    assert not t["choose_clinic"] and t["user"]["clinic_role"] == "owner" and t["user"]["start"] == ""
