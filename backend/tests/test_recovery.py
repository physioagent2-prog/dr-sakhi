"""Recovery updates after a session, doctors' notes and the bell. Everything over the API, as two people really use it."""

from datetime import timedelta

import pytest

from app import recovery
from app.billing.calc import now_ist, today_ist
from app.repository import ClinicRepo
from tests.test_access import join, switch
from tests.test_treatment import PROFILE

GOOD = {"status": "moderate", "pain": 4, "condition": "Walks without a stick", "improvement": "Climbs stairs", "comment": "Doing well"}


def care_for(clinic_id, patient_id, staff_id, doctor_id, plan_id="A0001", total=6, weeks=3):
    """An approved plan, as treatment.py leaves it."""
    repo = ClinicRepo(clinic_id)
    care = {"staff_id": staff_id, "staff_name": "Sara", "doctor_id": doctor_id, "doctor_name": "Test Therapist", "duration_weeks": weeks,
            "sessions_per_week": 2, "total_sessions": total, "approved_at": now_ist().isoformat(timespec="seconds")}
    from app.treatment.store import TreatmentStore

    store = TreatmentStore(repo)
    plan = store.create_plan(patient_id, 1, "u")
    plan.update(care=care, status="approved", approved_version_no=1)
    repo.save_together(store.next_plan(plan, plan["version"], "u")[1])
    return plan["id"]


def session(clinic_id, patient, staff, plan_id, number, hours_ago, status="Confirmed"):
    """An appointment at any time, also in the past, which the API rightly refuses."""
    at = now_ist() - timedelta(hours=hours_ago)
    return ClinicRepo(clinic_id).create_appointment(
        {"patient_id": patient["id"], "date": at.strftime("%Y-%m-%d"), "time": at.strftime("%H:%M"), "session_type": f"Session {number}",
         "session_number": number, "status": status, "notes": "", "plan_id": plan_id, "staff_id": staff["id"], "staff_name": staff["name"],
         "duration_minutes": 30}, patient["full_name"])


@pytest.fixture
def clinic(client, auth, patient):
    """The owner (a doctor), Sara who treats Asha, and Ravi who doesn't."""
    assert client.put("/api/clinic/profile", headers=auth, json=PROFILE).status_code == 200
    me = client.get("/api/auth/me", headers=auth).json()
    sara, hs, us = join(client, auth, "sara@example.com", "Sara", designation="physiotherapist")
    ravi, hr, ur = join(client, auth, "ravi@example.com", "Ravi", designation="physiotherapist")
    team = {m["name"]: m for m in client.get("/api/appointments/options", headers=auth).json()["members"]}
    cid = me["clinic_id"]
    recovery.settings(ClinicRepo(cid))
    ClinicRepo(cid).t.update_item(Key={"PK": f"CLINIC#{cid}#MONITORING", "SK": "SETTINGS"}, UpdateExpression="SET #s = :d",
                                  ExpressionAttributeNames={"#s": "since"},
                                  ExpressionAttributeValues={":d": (today_ist() - timedelta(days=60)).isoformat()})
    plan = care_for(cid, patient["id"], team["Sara"]["id"], team["Test Therapist"]["id"])

    class C:
        id, owner, plan_id, patient_, team_ = cid, me, plan, patient, team
        c, h = client, auth
        s, sh, su = sara, hs, us
        r, rh, ru = ravi, hr, ur

        @staticmethod
        def session(number, hours_ago, status="Confirmed", who="Sara"):
            return session(cid, patient, team[who], plan, number, hours_ago, status)

        @staticmethod
        def write(appt, h=hs, **more):
            body = {**GOOD, "patient_id": patient["id"], "appointment_id": appt["id"], **more}
            return client.post("/api/recovery/updates", headers=h, json=body)

    return C


def test_an_update_after_a_session(clinic):
    C = clinic
    old, soon = C.session(1, 30), C.session(2, -48)
    [due] = C.s.get("/api/recovery/due", headers=C.sh).json()
    assert due["appointment_id"] == old["id"] and due["patient_name"] == "Asha Mehta" and due["late"] and due["total_sessions"] == 6
    assert C.r.get("/api/recovery/due", headers=C.rh).json() == []
    # Nothing but the form's own words is taken from the app
    r = C.write(old, staff_name="Somebody else", session_number=99)
    assert r.status_code == 201, r.text
    u = r.json()["update"]
    assert r.json()["completed"] and u["session_number"] == 1 and u["staff_name"] == "Sara" and u["author_name"] == "Sara"
    assert u["status_label"] == "Moderate Improvement" and not u["needs_doctor"]
    assert C.c.get(f"/api/appointments/{old['id']}", headers=C.h).json()["status"] == "Completed"
    assert C.s.get("/api/recovery/due", headers=C.sh).json() == []
    # One per session, and none before it starts
    assert C.write(old).json()["detail"]["code"] == "already_written"
    assert C.write(soon).json()["detail"]["code"] == "session_not_started"
    d = C.s.get(f"/api/recovery/patients/{C.patient_['id']}", headers=C.sh).json()
    assert {e["kind"] for e in d["timeline"]} == {"recovery", "plan"}
    assert d["plan"]["completed"] == 1 and d["next"]["session_number"] == 2


@pytest.mark.parametrize("status", ["Missed", "Cancelled"])
def test_no_update_without_a_session(clinic, status):
    a = clinic.session(1, 30, status)
    assert clinic.write(a).json()["detail"]["code"] == "session_not_held"
    assert clinic.s.get("/api/recovery/due", headers=clinic.sh).json() == []


def test_empty_or_wrong_updates_are_refused(clinic):
    a = clinic.session(1, 5)
    body = {"patient_id": clinic.patient_["id"], "appointment_id": a["id"], "status": "slight"}
    post = lambda **more: clinic.s.post("/api/recovery/updates", headers=clinic.sh, json={**body, **more}).status_code      # noqa: E731
    assert post() == 422 and post(comment="   ") == 422 and post(comment="ok", pain=11) == 422 and post(comment="ok", status="cured") == 422
    assert post(comment="ok", patient_id="someone-else") == 404
    assert post(comment="ok") == 201


def test_only_who_treats_the_patient(clinic):
    C = clinic
    a = C.session(1, 5)
    assert C.r.get(f"/api/recovery/patients/{C.patient_['id']}", headers=C.rh).status_code == 404
    assert C.write(a, h=C.rh).status_code == 404
    # Ravi sees every patient now, but it is still Sara's session
    switch(C.c, C.h, C.ru["id"], on=["patients.all"])
    assert C.write(a, h=C.rh).json()["detail"]["code"] == "not_your_session"
    switch(C.c, C.h, C.su["id"], off=["recovery.submit"])
    assert C.write(a).status_code == 403
    assert C.c.get("/api/recovery/due?everyone=true", headers=C.h).json()[0]["staff_name"] == "Sara"
    assert C.s.get("/api/recovery/due?everyone=true", headers=C.sh).status_code == 403
    # Another clinic sees nothing
    from tests.test_security import bearer, device, signup

    other = device(C.c)
    ho = bearer(signup(other, "other@example.com", "Other"))
    assert other.get(f"/api/recovery/patients/{C.patient_['id']}", headers=ho).status_code == 404
    assert C.write(a, h=ho).status_code == 404


def test_a_correction_keeps_the_first_words(clinic):
    C = clinic
    u = C.write(C.session(1, 5)).json()["update"]
    url = f"/api/recovery/updates/{u['id']}"
    new = {**GOOD, "status": "slight", "comment": "A little better", "version": 1, "reason": "Wrong patient notes"}
    assert C.c.put(url, headers=C.h, json=new).json()["detail"]["code"] == "not_yours"
    r = C.s.put(url, headers=C.sh, json=new)
    assert r.status_code == 200 and r.json()["version"] == 2 and r.json()["status"] == "slight"
    [k] = r.json()["corrections"]
    assert k["before"] == {"status": "moderate", "comment": "Doing well"} and k["by_name"] == "Sara" and k["at"]
    assert k["reason"] == "Wrong patient notes"
    assert C.s.put(url, headers=C.sh, json=new).json()["detail"]["code"] == "stale_version"
    # Saving the same words is no correction
    assert C.s.put(url, headers=C.sh, json={**new, "version": 2}).json()["version"] == 2


def test_the_doctor_hears_about_a_concern(clinic):
    C = clinic
    u = C.write(C.session(1, 5), status="worse", concerns="Swelling is back").json()["update"]
    assert u["needs_doctor"]
    assert C.c.get("/api/notifications/summary", headers=C.h).json() == {"unread": 1}
    [n] = C.c.get("/api/notifications", headers=C.h).json()
    assert n["title"] == "Condition Worsening: Asha Mehta" and n["text"] == "Swelling is back" and n["target"] == u["id"]
    assert n["urgent"] and n["new"]
    assert C.c.post("/api/notifications/seen", headers=C.h, json={"last": n["id"]}).json() == {"unread": 0}
    assert not C.c.get("/api/notifications", headers=C.h).json()[0]["new"]
    assert C.s.get("/api/notifications/summary", headers=C.sh).json() == {"unread": 0}
    # Read by the doctor: Sara is told, once
    assert C.s.post(f"/api/recovery/updates/{u['id']}/review", headers=C.sh).status_code == 403
    for _ in range(2):
        r = C.c.post(f"/api/recovery/updates/{u['id']}/review", headers=C.h).json()
        assert r["reviewed"]["by_name"] == "Test Therapist" and not r["needs_doctor"]
    assert [n["kind"] for n in C.s.get("/api/notifications", headers=C.sh).json()] == ["reviewed"]


def test_question_and_answer(clinic):
    C = clinic
    pid = C.patient_["id"]
    write = lambda h, **b: C.c.post("/api/recovery/notes", headers=h, json={"patient_id": pid, **b})      # noqa: E731
    r = write(C.h, kind="question", text="How is the swelling?")
    assert r.status_code == 201 and r.json()["to_name"] == "Sara"       # who treats the patient, without choosing
    [n] = C.s.get("/api/notifications", headers=C.sh).json()
    assert n["title"] == "Question from Test Therapist: Asha Mehta" and n["patient_id"] == pid
    r = C.s.post(f"/api/recovery/notes/{n['target']}/replies", headers=C.sh, json={"text": "Much less since Monday"})
    assert r.status_code == 201 and r.json()["replies"][0]["by_name"] == "Sara"
    assert C.c.get("/api/notifications", headers=C.h).json()[0]["title"] == "Sara replied"
    assert C.c.get("/api/recovery/notes", headers=C.h).json()[0]["patient_name"] == "Asha Mehta"
    # The staff ask the doctor too, but write no observations
    assert write(C.sh, kind="question", text="May I start with weights?").json()["to_name"] == "Test Therapist"
    assert write(C.sh, kind="observation", text="Looks fine").status_code == 403
    assert write(C.h, kind="question", text="And you?", to=C.ru["id"]).json()["detail"]["code"] == "no_patient_access"
    # Feedback for Sara is not for Ravi's eyes, an instruction is for everyone who treats her
    switch(C.c, C.h, C.ru["id"], on=["patients.all"])
    fb = write(C.h, kind="feedback", text="Good notes").json()
    todo = write(C.h, kind="instruction", text="Ice after each session").json()
    seen = {n["kind"] for n in C.r.get(f"/api/recovery/patients/{pid}", headers=C.rh).json()["notes"]}
    assert seen == {"instruction"}
    assert C.r.post(f"/api/recovery/notes/{fb['id']}/replies", headers=C.rh, json={"text": "?"}).status_code == 404
    assert C.r.post(f"/api/recovery/notes/{todo['id']}/done", headers=C.rh).status_code == 403
    assert C.s.post(f"/api/recovery/notes/{todo['id']}/done", headers=C.sh).json()["done"]["by_name"] == "Sara"


def test_a_note_to_a_colleague_without_a_patient(clinic):
    C = clinic
    r = C.c.post("/api/recovery/notes", headers=C.h, json={"kind": "feedback", "text": "Thank you for Sunday", "to": C.ru["id"]})
    assert r.status_code == 201, r.text
    assert C.r.get("/api/recovery/notes", headers=C.rh).json()[0]["text"] == "Thank you for Sunday"
    assert C.s.get("/api/recovery/notes", headers=C.sh).json() == []


def test_two_answers_at_once_are_both_kept(clinic):
    from concurrent.futures import ThreadPoolExecutor

    C = clinic
    body = {"kind": "question", "text": "How is she?", "patient_id": C.patient_["id"]}
    n = C.c.post("/api/recovery/notes", headers=C.h, json=body).json()
    url = f"/api/recovery/notes/{n['id']}/replies"
    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(lambda i: C.c.post(url, headers=C.sh if i % 2 else C.h, json={"text": f"Answer {i}"}).status_code, range(4)))
    assert codes == [201] * 4
    [n] = [x for x in C.c.get("/api/recovery/notes", headers=C.h).json() if x["id"] == n["id"]]
    assert {r["text"] for r in n["replies"]} == {f"Answer {i}" for i in range(4)}


def test_no_notice_about_a_patient_they_lost(clinic):
    C = clinic
    C.c.post("/api/recovery/notes", headers=C.h, json={"kind": "question", "text": "How is she?", "patient_id": C.patient_["id"]})
    assert len(C.s.get("/api/notifications", headers=C.sh).json()) == 1
    r = C.c.put(f"/api/treatment/patients/{C.patient_['id']}/plans/{C.plan_id}/staff", headers=C.h,
                json={"staff_id": C.team_["Ravi"]["id"], "move_appointments": True})
    assert r.status_code == 200, r.text
    assert C.s.get("/api/notifications", headers=C.sh).json() == []
    assert C.r.get("/api/notifications", headers=C.rh).json()[0]["kind"] == "assigned"
