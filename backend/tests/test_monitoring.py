"""Monitoring, feedback and the report, from real records: every number must be the one a person would count by hand."""

import io
import re

import pytest
from pypdf import PdfReader

from app import monitoring
from app.repository import ClinicRepo
from tests.test_access import join, switch
from tests.test_recovery import clinic, session  # noqa: F401
from tests.test_security import bearer, device, signup


def look(C, **q):
    r = C.c.get("/api/monitoring", headers=C.h, params=q)
    assert r.status_code == 200, r.text
    return r.json()


def reasons(d):
    return {r["kind"]: r for row in d["attention"] for r in row["reasons"]}


def test_the_numbers_are_the_records(clinic):  # noqa: F811
    C = clinic
    a = C.session(1, 5)
    C.session(2, 3)
    C.session(3, 2, "Missed")
    C.session(4, -30)
    assert C.write(a, status="slight").status_code == 201
    d = look(C, date_from=a["date"])
    c = d["cards"]
    assert all(c[k] == 1 for k in ("patients", "plans", "completed", "missed", "upcoming", "due", "improving", "unmarked")), c
    [case] = d["cases"]
    assert (case["completed"], case["remaining"], case["total"], case["recovery"], case["due"]) == (1, 5, 6, "slight", 1)
    assert case["next"]["session_number"] == 4 and case["status"] == "In progress"
    s = next(x for x in d["staff"] if x["name"] == "Sara")
    assert s["workload"] == {"assigned": 1, "active": 1, "handled": 1, "sessions": 3, "upcoming": 1}
    assert s["activity"]["attendance"] == 50 and s["documentation"] == {"written": 1, "pending": 1, "completion": 50}
    assert next(x for x in d["staff"] if x["name"] == "Ravi")["activity"]["attendance"] is None         # no data is not 0 %
    # The dashboard says the same
    [p] = C.c.get("/api/dashboard/plans", headers=C.h).json()
    assert p["status"] == case["status"] and p["completed"] == 1 and p["missed"] == 1


def test_filters(clinic):  # noqa: F811
    C = clinic
    a = C.session(1, 5)
    C.write(a, status="worse")
    today = {"date_from": a["date"]}
    assert look(C, staff_id=C.team_["Ravi"]["id"])["cards"]["patients"] == 0
    assert look(C, staff_id=C.team_["Sara"]["id"])["cards"]["patients"] == 1
    assert look(C, recovery="worse")["cards"]["plans"] == 1 and look(C, recovery="moderate")["cards"]["plans"] == 0
    assert look(C, attention=True)["cards"]["plans"] == 1
    assert look(C, appointment="completed", **today)["cards"]["completed"] == 1
    assert look(C, appointment="missed", **today)["cases"] == []
    assert look(C, plan_status="Completed")["cases"] == []
    assert look(C, date_from="2020-01-01", date_to="2020-01-31")["cards"]["completed"] == 0
    assert C.c.get("/api/monitoring", headers=C.h, params={"recovery": "cured"}).status_code == 422


def test_attention_and_review(clinic):  # noqa: F811
    C = clinic
    pid = C.patient_["id"]
    C.session(1, 24 * 9, "Missed")
    C.session(2, 24 * 6, "Missed")
    old = C.session(3, 48)
    late = reasons(look(C))
    assert set(late) == {"missed", "overdue"} and late["missed"]["text"] == "2 missed in the last 30 days"
    C.write(old, status="worse", concerns="Cannot bend the knee")
    d = look(C)
    assert set(reasons(d)) == {"missed", "worse"} and d["attention"][0]["serious"] and d["cards"]["attention"] == 1
    keys = [r["key"] for r in reasons(d).values()]
    url = "/api/monitoring/attention/review"
    assert C.s.post(url, headers=C.sh, json={"patient_id": pid, "keys": keys}).status_code == 403
    r = C.c.post(url, headers=C.h, json={"patient_id": pid, "keys": keys})
    assert r.status_code == 200 and r.json()["open"] == 0 and all(x["reviewed"]["by_name"] == "Test Therapist" for x in r.json()["reasons"])
    d = look(C)
    assert d["cards"]["attention"] == 0 and d["cases"][0]["remaining"] == 5          # and the plan is as it was
    # Something new flags the patient again
    C.write(C.session(4, 5), status="review")
    assert look(C)["cards"]["attention"] == 1


def test_stalled_and_pain_and_reassessment(clinic):  # noqa: F811
    C = clinic
    C.write(C.session(1, 24 * 20), pain=3, status="none")
    C.write(C.session(2, 24 * 15), pain=6, status="none")
    d = reasons(look(C))
    assert set(d) == {"stalled", "pain"} and d["pain"]["text"] == "Pain went from 3 to 6 of 10"
    C.write(C.session(3, 24 * 12), pain=6, status="none")
    assert reasons(look(C))["reassess"]["text"] == "No significant change in the last 3 updates"
    C.session(4, -30)       # a next appointment: not stalled any more
    assert "stalled" not in reasons(look(C))


def test_one_person(clinic):  # noqa: F811
    C = clinic
    a = C.session(1, 5)
    C.write(a)
    sara = C.team_["Sara"]["id"]
    d = C.c.get(f"/api/monitoring/staff/{sara}", headers=C.h, params={"date_from": a["date"]}).json()
    assert d["person"]["name"] == "Sara" and d["person"]["designation"] == "Physiotherapist"
    assert d["cases"][0]["patient_name"] == "Asha Mehta"
    assert d["sessions"][0]["state"] == "completed" and d["sessions"][0]["notes"] == "Doing well"
    assert {x["what"] for x in d["activity"]} == {"Recovery updated", "Session completed"}
    assert all(x["patient_name"] == "Asha Mehta" and x["by"] == "Sara" and x["at"] for x in d["activity"])
    assert C.c.get("/api/monitoring/staff/nobody", headers=C.h).status_code == 404
    r = C.c.get(f"/api/monitoring/staff/{sara}/report.pdf", headers=C.h, params={"date_from": a["date"]})
    text = "\n".join(p.extract_text() for p in PdfReader(io.BytesIO(r.content)).pages)
    for words in ("Staff Performance Report", "Sara", "Asha Mehta", "Moderate Improvement", "Important observations"):
        assert words in text


def test_who_may_monitor(clinic):  # noqa: F811
    C = clinic
    for url in ("", "/recovery", f"/staff/{C.team_['Sara']['id']}"):
        assert C.s.get(f"/api/monitoring{url}", headers=C.sh).status_code == 403
    assert C.s.get("/api/feedback", headers=C.sh).status_code == 403
    dr, hd, ud = join(C.c, C.h, "dr@example.com", "Dr Two", designation="doctor")
    assert dr.get("/api/monitoring", headers=hd).json()["staff"]
    switch(C.c, C.h, ud["id"], off=["monitoring.staff", "monitoring.recovery"])
    d = dr.get("/api/monitoring", headers=hd).json()
    assert d["staff"] == [] and d["attention"] == [] and d["cases"]
    assert dr.get("/api/monitoring/recovery", headers=hd).status_code == 403


def test_the_time_before():
    assert monitoring.before("2026-12-01", "2026-12-25") == ("2026-11-01", "2026-11-25")
    assert monitoring.before("2026-02-01", "2026-02-28") == ("2026-01-01", "2026-01-31")
    assert monitoring.before("2026-03-01", "2026-03-30") == ("2026-02-01", "2026-02-28")
    assert monitoring.before("2026-12-21", "2026-12-27") == ("2026-12-14", "2026-12-20")


# ---------- feedback ----------

@pytest.fixture
def asked(clinic):  # noqa: F811
    session(clinic.id, clinic.patient_, clinic.team_["Sara"], clinic.plan_id, 1, 5, "Completed")
    r = clinic.s.post("/api/feedback/ask", headers=clinic.sh, json={"patient_id": clinic.patient_["id"]})
    assert r.status_code == 201, r.text
    return clinic, r.json()


def test_a_patient_answers_once(asked):
    C, ask = asked
    phone = device(C.c)
    page = phone.get(ask["path"])
    assert page.status_code == 200 and "Hello Asha" in page.text and "Mehta" not in page.text and "Sakhi Physio" in page.text
    assert "script" not in page.text and page.headers["X-Frame-Options"] == "DENY"
    # Without stars nothing is saved, and what was typed is still there
    r = phone.post(ask["path"], data={"comments": "Good <b>people</b>"})
    assert r.status_code == 422 and "&lt;b&gt;people" in r.text and "Please choose the stars" in r.text
    r = phone.post(ask["path"], data={"rating": "5", "staff": "4", "treatment": "9", "comments": "Good people"})
    assert r.status_code == 200 and "was sent" in r.text
    assert "already sent" in phone.post(ask["path"], data={"rating": "1"}).text
    d = C.c.get("/api/feedback", headers=C.h).json()
    [f] = d["items"]
    assert (f["rating"], f["staff"], f.get("treatment"), f["staff_name"], f["patient_name"], f["mood"]) == (
        5, 4, None, "Sara", "Asha Mehta", "positive")
    assert d["summary"]["average"] == 5 and d["summary"]["positive"] == 1 and d["waiting"] == 0
    r = C.c.post(f"/api/feedback/{f['id']}/review", headers=C.h).json()
    assert r["reviewed"]["by_name"] == "Test Therapist" and r["rating"] == 5
    assert C.s.post("/api/feedback/ask", headers=C.sh, json={"patient_id": C.patient_["id"]}).json()["detail"]["code"] == "asked_recently"


def test_the_same_link_until_it_is_answered(asked):
    C, ask = asked
    again = C.c.post("/api/feedback/ask", headers=C.h, json={"patient_id": C.patient_["id"]}).json()
    assert again["again"] and again["path"] == ask["path"] and again["asked_by"] == "Sara"


@pytest.mark.parametrize("change", [lambda t: t[:-1] + ("0" if t[-1] != "0" else "1"), lambda t: "x", lambda t: t.replace(".", "..", 1),
                                    lambda t: re.sub(r"^/feedback/[^.]+", "/feedback/another-clinic", t)])
def test_a_changed_link_opens_nothing(asked, change):
    C, ask = asked
    path = change(ask["path"])
    path = path if path.startswith("/") else f"/feedback/{path}"
    assert C.c.get(path).status_code == 404 and C.c.post(path, data={"rating": "5"}).status_code == 404


def test_low_feedback_is_flagged(asked):
    C, ask = asked
    C.c.post(ask["path"], data={"rating": "2", "comments": "Waited one hour"})
    [n] = C.c.get("/api/notifications", headers=C.h).json()
    assert n["title"] == "2 of 5 stars from Asha Mehta" and n["urgent"]
    d = look(C)
    assert reasons(d)["feedback"]["text"] == "2 of 5 stars. Waited one hour" and d["cards"]["rating"] == 2
    assert look(C, rating="positive")["cards"]["feedback"] == 0 and look(C, rating="negative")["cards"]["feedback"] == 1
    key = reasons(d)["feedback"]["key"]
    C.c.post("/api/monitoring/attention/review", headers=C.h, json={"patient_id": C.patient_["id"], "keys": [key]})
    assert C.c.get("/api/feedback", headers=C.h).json()["items"][0]["reviewed"]


def test_when_to_ask(clinic):  # noqa: F811
    C = clinic
    assert C.s.post("/api/feedback/ask", headers=C.sh, json={"patient_id": C.patient_["id"]}).json()["detail"]["code"] == "no_session_yet"
    who = lambda: C.s.get("/api/feedback/ask", headers=C.sh).json()      # noqa: E731
    session(C.id, C.patient_, C.team_["Sara"], C.plan_id, 1, 30, "Completed")
    nxt = C.session(2, -48)
    assert who() == []                                   # one of six, more to come
    assert C.c.put("/api/feedback/settings", headers=C.h,
                   json={"feedback_every": 1, "feedback_at_end": False, "feedback_gap_days": 7}).json()["feedback_every"] == 1
    assert who()[0]["why"] == "1 session done"
    C.c.put("/api/feedback/settings", headers=C.h, json={"feedback_every": 0, "feedback_at_end": True, "feedback_gap_days": 7})
    assert who() == []
    ClinicRepo(C.id).update_appointment(nxt["id"], {"status": "Cancelled"})
    assert who() == []                                   # nothing booked, but five of the plan are still to be done
    for n in range(2, 7):
        session(C.id, C.patient_, C.team_["Sara"], C.plan_id, n, 28 - n, "Completed")
    assert who()[0]["why"] == "Sessions finished"
    C.s.post("/api/feedback/ask", headers=C.sh, json={"patient_id": C.patient_["id"]})
    assert who() == []


def test_another_clinic_sees_nothing(asked):
    C, _ = asked
    other = device(C.c)
    ho = bearer(signup(other, "other@example.com", "Other"))
    assert other.get("/api/feedback", headers=ho).json()["items"] == []
    d = other.get("/api/monitoring", headers=ho).json()
    assert d["cases"] == [] and d["cards"]["completed"] == 0
    assert other.get(f"/api/monitoring/staff/{C.team_['Sara']['id']}", headers=ho).status_code == 404
    assert other.post("/api/feedback/ask", headers=ho, json={"patient_id": C.patient_["id"]}).status_code == 404
