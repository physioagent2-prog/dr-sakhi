"""AI treatment planning, end to end with the mocked model (AI_MOCK=true, no AWS, no cost)."""

import io
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from pypdf import PdfReader

from app.config import get_settings
from app.treatment import context as cx
from app.treatment import service
from app.treatment.pdf import build_pdf

PROFILE = {
    "clinic": {"name": "Sakhi Physio", "type": "Physiotherapy clinic", "address": "12 MG Road", "city": "Pune",
               "phone": "+91 98765 43210", "working_days": ["Mon", "Tue"], "opening_time": "09:00",
               "closing_time": "19:00"},
    "services": {"selected": ["Orthopaedic"]},
    "infrastructure": {"treatment_rooms": 2},
    "equipment": [{"name": "Resistance bands", "quantity": 4}, {"name": "Exercise bike", "quantity": 1}],
    "staff_counts": {"physiotherapists": 2},
    "capacity": {"session_duration_mins": 40},
}

ASSESSMENT = {"session_number": 1, "chief_complaint": "Right knee pain climbing stairs", "pain_score": 5,
              "onset": "3 months", "range_of_motion": "Knee flexion 110", "functional_limitations": "Stairs",
              "special_tests": "Patellar grind positive", "status": "completed"}


@pytest.fixture
def tx(monkeypatch, request):
    monkeypatch.setenv("AI_MOCK", "true")
    get_settings.cache_clear()
    client = request.getfixturevalue("client")
    get_settings.cache_clear()
    yield client
    get_settings.cache_clear()


def _signup(client, email):
    r = client.post("/api/auth/signup", json={"email": email, "password": "Secret@123", "full_name": "Dr " + email[:3]})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def setup(tx):
    h = _signup(tx, "physio@example.com")
    assert tx.put("/api/clinic/profile", headers=h, json=PROFILE).status_code == 200
    p = tx.post("/api/patients", headers=h, json={"full_name": "Asha Mehta", "date_of_birth": "1970-05-01",
                                                  "gender": "Female", "medical_history": "Type 2 diabetes"}).json()
    assert tx.put(f"/api/patients/{p['id']}/assessments", headers=h, json=ASSESSMENT).status_code == 200
    return tx, h, p["id"]


def _open(client, h, pid, a=1):
    r = client.post(f"/api/treatment/patients/{pid}/plans", headers=h, json={"assessment_session": a})
    assert r.status_code == 201, r.text
    return r.json()


def base(pid, plan):
    return f"/api/treatment/patients/{pid}/plans/{plan['id']}"


def pdf_text(data):
    return "\n".join(p.extract_text() for p in PdfReader(io.BytesIO(data)).pages)


def day(n):
    """The n-th coming day the clinic of PROFILE is open (Monday and Tuesday), from next week on."""
    monday = date.today() + timedelta(days=7 - date.today().weekday())
    return (monday + timedelta(days=7 * (n // 2) + n % 2)).isoformat()


def _member(c, h, name):
    return next(m for m in c.get("/api/appointments/options", headers=h).json()["members"] if m["name"] == name)


@pytest.fixture
def approved(setup):
    """A clinic with a physio and a front desk in its profile, and an approved plan of 4 weeks x 2 at Rs 500."""
    c, h, pid = setup
    team = [{"name": "Neha Shah", "role": "Physiotherapist"}, {"name": "Ravi Joshi", "role": "Front desk"}]
    r = c.put("/api/clinic/profile", headers=h, json={**PROFILE, "staff": team})
    assert r.status_code == 200, r.text
    plan = _open(c, h, pid)
    plan = c.post(base(pid, plan) + "/generate", headers=h, json={}).json()["plan"]
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"], "fee_paise": 50000})
    assert r.status_code == 200, r.text
    return c, h, pid, r.json()["plan"]


def test_the_first_message_is_checked_and_a_typed_start_makes_the_plan(setup):
    c, h, pid = setup
    plan = _open(c, h, pid)
    say = lambda text: c.post(base(pid, plan) + "/chat", headers=h, json={"message": text}).json()  # noqa: E731
    # asking for the plan is not a way around the check of what is missing
    first = say("Start creating a treatment plan for Asha Mehta.")
    assert first["start"] is False and first["messages"][1]["kind"] == "question"
    assert "not recorded" in first["messages"][1]["text"]
    ready = say("She takes metformin")
    assert ready["start"] is False and ready["messages"][1]["kind"] == "ready"
    assert say("OK, we can start now")["start"] is True
    chat = c.get(base(pid, plan), headers=h).json()["chat"]
    assert [m["role"] for m in chat] == ["user", "assistant"] * 3 and chat[2]["text"] == "She takes metformin"   # in order
    # instructions that were typed but not submitted are saved without a second question
    r = c.put(base(pid, plan) + "/instructions", headers=h, json={"instructions": "Avoid bridging", "ask": False}).json()
    assert r["messages"] == [] and r["plan"]["doctor_instructions"] == "Avoid bridging"


@pytest.mark.parametrize("text, after_ready, after_question", [
    ("we can start", True, True), ("Proceed", True, True),
    ("ok lets start creating the treatment plan for Asha Mehta", True, True),
    ("please generate the treatment plan", True, True), ("proceed without this", True, True), ("yes", True, False), ("Ok.", True, False),
    ("can we start?", False, False), ("don't start yet", False, False), ("start with gentle exercises", False, False),
    ("make the exercises easier", False, False), ("yes, she had surgery in 2020", False, False),
    ("continue her walking programme", False, False),
    # Hindi, Gujarati and Marathi, in English letters and in their own
    ("chalo sharu karo", True, True), ("haan shuru karo", True, True), ("plan banavo", True, True), ("ok plan bana do", True, True),
    ("suru kara", True, True), ("pudhe ja", True, True), ("શરૂ કરો", True, True), ("હા, પ્લાન બનાવો", True, True),
    ("चलो शुरू करो", True, True), ("सुरू करा", True, True), ("ha", True, False), ("theek hai", True, False), ("બરાબર છે", True, False),
    ("हो", True, False), ("mat shuru karo", False, False), ("na, shuru mat karo", False, False), ("nako", False, False),
    ("no", False, False), ("haan, dard kam hai", False, False), ("ઘરે કસરત કરશે", False, False)])
def test_what_counts_as_start(text, after_ready, after_question):
    assert (service.wants_start(text, "ready"), service.wants_start(text, "question")) == (after_ready, after_question)


def _ready(c, h, pid):
    plan = _open(c, h, pid)
    say = lambda text: c.post(base(pid, plan) + "/chat", headers=h, json={"message": text}).json()  # noqa: E731
    make = lambda: c.post(base(pid, plan) + "/generate", headers=h, json={}).json()  # noqa: E731
    say("Start creating a treatment plan for Asha Mehta.")
    say("She takes metformin")
    return say, make


def test_the_doctor_confirms_or_changes_the_strategy(setup):
    c, h, pid = setup
    say, make = _ready(c, h, pid)
    assert say("chalo sharu karo")["start"] is True
    assert "4 weeks, 2 sessions per week, 8 sessions in total" in make()["messages"][0]["text"]
    # a question is only answered: the plan still waits for a yes
    r = say("Why 2 sessions?")
    assert r["start"] is False and r["messages"][1]["kind"] == "answer" and r["plan"]["proposed"] is True
    # other numbers: made again at once, with exactly these numbers
    assert say("Make it 6 weeks and 3 sessions per week")["start"] is True
    r = make()
    assert r["messages"][0]["kind"] == "confirm" and r["plan"]["proposed"] is True
    assert "6 weeks, 3 sessions per week, 18 sessions in total" in r["messages"][0]["text"]
    r = say("haan theek hai")
    assert r["plan"]["proposed"] is False and r["start"] is False and r["messages"][-1]["kind"] == "plan_ready"
    # later: the shown plan stays until the doctor says go, and the new one is shown at once
    r = say("8 weeks please")
    assert r["start"] is False and r["messages"][1]["kind"] == "ready" and r["plan"]["content"]["strategy"]["duration_weeks"] == 6
    assert say("yes")["start"] is True
    r = make()
    assert r["plan"]["proposed"] is False and r["messages"][0]["kind"] == "plan_ready"
    st = r["plan"]["content"]["strategy"]
    assert (st["duration_weeks"], st["sessions_per_week"], st["estimated_sessions"]) == (8, 3, 24)


def test_a_start_in_other_words_is_understood_by_the_model(setup, monkeypatch):
    from app.treatment import llm
    c, h, pid = setup
    say, make = _ready(c, h, pid)
    seen = []

    def model(kind, clinic, system, prompt, schema, *a, **k):
        seen.append(prompt)
        return schema(reply="Fine.", ready=True, start=True, proposal_summary="", changes=[]), {"usd": 0}
    monkeypatch.setattr(llm, "call", model)
    r = say("have jaldi thi aa kaam patavi do")
    assert r["start"] is True and "Gujarati" in seen[0] and "Asha" not in seen[0]


def test_the_first_message_without_the_model(setup, monkeypatch):
    from app.treatment import llm
    c, h, pid = setup
    plan = _open(c, h, pid)

    def off(*a, **k):
        raise llm.AIError("ai_disabled", "off")
    monkeypatch.setattr(llm, "call", off)
    r = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "Start creating a treatment plan for Asha Mehta."})
    a = r.json()["messages"][1]
    assert a["kind"] == "question" and "not in the record" in a["text"]


@pytest.mark.parametrize("reply, fine", [
    ("Please provide the following information:", False), ("Please provide the following information.", False), ("  ", False),
    ("I need the following details to plan safely", False), ("Before we start, please tell me：", False),
    ("Please provide the following information: age and medication.", True), ("Is she taking any medication?", True),
    ("Please provide the following information:\n1. Age\n2. Medication", True), ("We can start with gentle exercises.", True)])
def test_an_answer_that_only_announces_a_list_is_refused(reply, fine):
    from pydantic import ValidationError

    from app.treatment.models import ChatAI
    data = {"reply": reply, "questions": [], "proposal_summary": "", "changes": []}
    if fine:
        assert ChatAI.model_validate(data).reply == reply
    else:
        with pytest.raises(ValidationError):
            ChatAI.model_validate(data)
        assert ChatAI.model_validate({**data, "questions": ["- Age", " "]}).questions == ["Age"]


def _model_says(monkeypatch, *replies):
    """The real call with its checks and its retry; only the model itself is replaced. Returns the list of calls."""
    from pydantic import ValidationError

    from app.treatment import llm
    left, calls = list(replies), []

    def model(kind, system, user, schema, max_tokens):
        calls.append(user)
        try:
            answer = {"ready": False, "questions": [], "proposal_summary": "", "changes": [], **left.pop(0)}
            parsed, stop = schema.model_validate(answer), "end_turn"
        except ValidationError:
            parsed, stop = None, "invalid"
        return parsed, llm._Usage(100, 50), stop, "groq:test"
    monkeypatch.setattr(llm, "enabled", lambda: True)
    monkeypatch.setattr(llm.get_settings(), "AI_MOCK", False)
    monkeypatch.setattr(llm, "_invoke_any", model)
    return calls


ONLY_INTRO = {"reply": "Please provide the following information:"}


def test_the_assistant_never_announces_questions_without_them(setup, monkeypatch):
    c, h, pid = setup
    plan = _open(c, h, pid)
    say = lambda text: c.post(base(pid, plan) + "/chat", headers=h, json={"message": text}).json()["messages"][1]  # noqa: E731
    # the model slips once: it is asked again, and every question is on its own line
    asked = ["Current medication: some slow healing", "Pain score: decides the load"]
    calls = _model_says(monkeypatch, ONLY_INTRO, {**ONLY_INTRO, "questions": asked})
    a = say("strt creating plan for Asha Mehta")
    assert len(calls) == 2 and a["kind"] == "question"
    assert a["text"] == "Please provide the following information:\n- Current medication: some slow healing\n- Pain score: decides the load"
    # what the doctor told is kept when no usable answer comes back: the plan can be made
    _model_says(monkeypatch, ONLY_INTRO, ONLY_INTRO)
    a = say("no medication, pain 4 of 10")
    assert a["kind"] == "ready" and "following information" not in a["text"]


def test_claude_is_asked_again_too(setup, monkeypatch):
    """Through the Anthropic SDK a refused answer comes as an exception."""
    from types import SimpleNamespace

    from app.treatment import llm
    from app.treatment.models import ChatAI
    answers = [ONLY_INTRO, {**ONLY_INTRO, "questions": ["Age"]}]

    def parse(**kw):
        parsed = ChatAI.model_validate({"questions": [], "proposal_summary": "", "changes": [], **answers.pop(0)})
        return SimpleNamespace(parsed_output=parsed, usage=llm._Usage(100, 50), stop_reason="end_turn")
    monkeypatch.setattr(llm, "enabled", lambda: True)
    monkeypatch.setattr(llm.get_settings(), "AI_MOCK", False)
    monkeypatch.setattr(llm, "_mode", 0)
    monkeypatch.setattr(llm, "_bedrock", lambda region: SimpleNamespace(messages=SimpleNamespace(parse=parse)))
    monkeypatch.setattr(llm, "_routes", lambda: [("anthropic.test", "x")])
    parsed, _ = llm.call("chat", "c1", "sys", "hi", ChatAI, 500)
    assert parsed.questions == ["Age"] and answers == []


def test_the_record_itself_is_asked_about_when_the_model_slips_twice(setup, monkeypatch):
    c, h, pid = setup
    plan = _open(c, h, pid)
    _model_says(monkeypatch, ONLY_INTRO, ONLY_INTRO)
    a = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "strt creating plan for Asha Mehta"}).json()["messages"][1]
    assert a["kind"] == "question" and a["text"].startswith("These are not in the record") and "\n- " in a["text"]


def test_plan_from_instructions_to_approval(setup):
    c, h, pid = setup
    ctx = c.get(f"/api/treatment/patients/{pid}/context?assessment_session=1", headers=h).json()
    assert ctx["context"]["assessment"]["chief_complaint"].startswith("Right knee") and ctx["plans"] == []
    assert [e["name"] for e in ctx["clinic"]["equipment"]] == ["Resistance bands", "Exercise bike"]

    plan = _open(c, h, pid)
    assert _open(c, h, pid)["id"] == plan["id"]  # no duplicate plan for the same assessment
    # the assistant asks for what is missing, and the doctor may go on without it
    r = c.put(base(pid, plan) + "/instructions", headers=h, json={"instructions": "Avoid sit to stand"}).json()
    assert r["plan"]["doctor_instructions"] == "Avoid sit to stand"
    assert r["messages"][0]["kind"] == "question" and "not recorded" in r["messages"][0]["text"]
    q, a = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "Not known, go on"}).json()["messages"]
    assert q["role"] == "user" and a["kind"] == "ready" and "start making the treatment plan" in a["text"]

    body = c.post(base(pid, plan) + "/generate", headers=h, json={}).json()
    plan = body["plan"]
    assert body["messages"][0]["kind"] == "confirm" and plan["proposed"] is True
    assert "4 weeks, 2 sessions per week, 8 sessions in total" in body["messages"][0]["text"]
    shown = c.post(base(pid, plan) + "/show", headers=h, json={}).json()
    plan = shown["plan"]
    assert plan["proposed"] is False and [m["kind"] for m in shown["messages"]] == ["plan_ready"]
    assert c.post(base(pid, plan) + "/show", headers=h, json={}).json()["messages"] == []       # a second tap adds nothing
    assert plan["status"] == "draft" and plan["current_version_no"] == 1
    names = [e["name"] for e in plan["content"]["exercises"]]
    assert "Exercise using Resistance bands" in names and "Sit to stand" not in names
    st = plan["content"]["strategy"]
    assert (st["duration_weeks"], st["sessions_per_week"], st["estimated_sessions"]) == (4, 2, 8)   # the total always fits
    assert c.post(base(pid, plan) + "/generate", headers=h, json={}).json()["reused"] is True   # nothing new: no second model call
    # more details after the plan: the assistant offers to make it again
    r = c.put(base(pid, plan) + "/instructions", headers=h, json={"instructions": "Avoid sit to stand and bridging"}).json()
    assert r["messages"][0]["kind"] == "ready" and "again" in r["messages"][0]["text"]

    a = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "Yes, proceed"}).json()
    assert a["start"] is True and a["messages"][1]["kind"] == "ready"

    # doctor edits: change sets, add a treadmill exercise (not in clinic) -> a note, shown once before the approval
    plan = r["plan"]
    content = plan["content"]
    content["exercises"][0]["sets"] = 3
    content["exercises"].append({**content["exercises"][0], "id": "ex9", "name": "Treadmill walking", "equipment": ["Treadmill"],
                                 "setting": "clinic"})
    r = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": content, "snapshot": True})
    assert r.status_code == 200, r.text
    plan = r.json()["plan"]
    assert any("Treadmill" in i for i in r.json()["issues"]) and plan["content"]["exercises"][0]["source"] == "doctor"
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"]})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "plan_has_notes"
    assert any("Treadmill" in i for i in r.json()["detail"]["issues"])
    next(e for e in plan["content"]["exercises"] if e["id"] == "ex9")["review"] = "rejected"
    plan = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": plan["content"]}).json()["plan"]
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"], "fee_paise": 60000})
    assert r.status_code == 200, r.text
    plan = r.json()["plan"]
    assert plan["status"] == "approved" and plan["approved_version_no"] == plan["current_version_no"]
    care = plan["care"]
    assert [care[k] for k in ("fee_paise", "duration_weeks", "sessions_per_week", "total_sessions", "staff_id")] == [60000, 4, 2, 8, ""]
    assert care["doctor_name"] == "Dr phy"
    # stale write refused, and it leaves nothing in the history
    before = c.get(base(pid, plan) + "/versions", headers=h).json()
    old = {"version": plan["version"] - 1}
    assert c.post(base(pid, plan) + "/approve", headers=h, json=old).status_code == 409
    assert c.put(base(pid, plan), headers=h, json={**old, "content": plan["content"], "snapshot": True}).status_code == 409
    assert c.get(base(pid, plan) + "/versions", headers=h).json() == before
    assert [v["status"] for v in before] == ["approved", "draft", "draft"]

    ov = c.get("/api/treatment/overview", headers=h).json()["patients"]
    assert [(x["patient_id"], x["status"]) for x in ov] == [(pid, "approved")] and ov[0]["age"] >= 55


def test_the_assistant_never_changes_a_plan_by_itself(approved):
    c, h, pid, plan = approved
    r = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "Can we reduce the intensity?"})
    a = r.json()["messages"][1]
    assert a["proposal_status"] == "pending"
    assert c.get(base(pid, plan), headers=h).json()["plan"]["content"] == plan["content"]
    url = base(pid, plan) + f"/chat/{a['id']}/decision"
    r = c.post(url, headers=h, json={"decision": "approve"})
    assert r.status_code == 200, r.text
    new = r.json()["plan"]
    assert new["content"]["exercises"][0]["sets"] == 1 and new["status"] == "draft"
    assert c.post(url, headers=h, json={"decision": "approve"}).status_code == 404  # decided once only
    # the approved plan is still in the history, and still the one in the PDF and on the dashboard
    v = c.get(base(pid, plan) + f"/versions/{plan['approved_version_no']}", headers=h).json()
    assert v["status"] == "approved" and v["content"]["exercises"][0]["sets"] == 2
    assert new["approved_version_no"] == plan["approved_version_no"] and new["care"] == plan["care"]
    a = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "Modify the home programme."}).json()["messages"][1]
    r = c.post(base(pid, plan) + f"/chat/{a['id']}/decision", headers=h, json={"decision": "reject"})
    assert r.json()["plan"]["content"] == new["content"]
    a = c.post(base(pid, plan) + "/chat", headers=h, json={"message": "Why sit to stand?"}).json()["messages"][1]
    assert a["kind"] == "answer" and a["proposal_status"] == "none"
    # bring the approved content back
    r = c.post(base(pid, plan) + f"/versions/{plan['approved_version_no']}/restore", headers=h, json={"version": new["version"]})
    plan = r.json()["plan"]
    assert plan["content"]["exercises"][0]["sets"] == 2
    # changes that were only saved in passing are kept in the history when a new plan takes their place
    plan["content"]["doctor_notes"] = "My own note"
    plan = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": plan["content"]}).json()["plan"]
    count = len(c.get(base(pid, plan) + "/versions", headers=h).json())
    plan = c.post(base(pid, plan) + "/generate", headers=h, json={}).json()["plan"]
    assert plan["content"]["doctor_notes"] == ""
    vs = c.get(base(pid, plan) + "/versions", headers=h).json()
    assert len(vs) == count + 2 and vs[1]["note"] == "Your changes"
    assert c.get(base(pid, plan) + f"/versions/{vs[1]['no']}", headers=h).json()["content"]["doctor_notes"] == "My own note"


def test_a_worse_patient_gets_a_longer_plan(setup):
    c, h, pid = setup
    c.put(f"/api/patients/{pid}/assessments", headers=h, json={**ASSESSMENT, "session_number": 2, "pain_score": 9})
    weeks = [c.post(base(pid, _open(c, h, pid, a)) + "/generate", headers=h, json={}).json()["plan"]["content"]["strategy"]
             ["duration_weeks"] for a in (1, 2)]
    assert weeks[1] > weeks[0]


def test_another_plan_later_keeps_the_first(approved):
    c, h, pid, plan = approved
    url = f"/api/treatment/patients/{pid}/plans"
    second = c.post(url, headers=h, json={"assessment_session": 1, "another": True}).json()
    assert second["id"] != plan["id"] and second["status"] == "empty"
    # not approved yet: asking again opens the same one
    assert c.post(url, headers=h, json={"assessment_session": 1, "another": True}).json()["id"] == second["id"]
    assert _open(c, h, pid)["id"] == second["id"]
    assert c.get(base(pid, plan), headers=h).json()["plan"]["status"] == "approved"


def test_staff_booking_summary_and_dashboard(approved):
    c, h, pid, plan = approved
    url = base(pid, plan)
    neha, ravi = _member(c, h, "Neha Shah"), _member(c, h, "Ravi Joshi")
    assert neha["designation"] == "Physiotherapist" and _member(c, h, "Dr phy")["role"] == "owner"
    items = [{"session_number": n + 1, "date": day(n), "time": "10:00"} for n in range(8)]
    items[7]["status"] = "Pending"
    assert c.post(url + "/appointments", headers=h, json={"items": items}).json()["detail"]["code"] == "staff_missing"
    assert c.put(url + "/staff", headers=h, json={"staff_id": "nobody"}).status_code == 422
    r = c.put(url + "/staff", headers=h, json={"staff_id": neha["id"]})
    assert r.status_code == 200 and r.json()["plan"]["care"]["staff_name"] == "Neha Shah"

    # one bad time: nothing is booked, and the answer says which and why
    other = c.post("/api/patients", headers=h, json={"full_name": "Bina Rao"}).json()["id"]
    book = {"patient_id": other, "date": day(2), "time": "10:20", "staff_id": neha["id"]}
    assert c.post("/api/appointments", headers=h, json=book).status_code == 201
    r = c.post(url + "/appointments", headers=h, json={"items": items})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "booking_conflicts"
    assert [(x["session_number"], "Bina Rao" in x["message"]) for x in r.json()["detail"]["conflicts"]] == [(3, True)]
    assert c.get(url, headers=h).json()["appointments"] == []
    for wrong, why in (({"date": day(0), "time": "18:40"}, "open from"), ({"date": day(0), "time": "08:00"}, "open from"),
                       ({"date": (date.fromisoformat(day(0)) + timedelta(days=2)).isoformat()}, "Wednesday"),
                       ({"date": "2020-01-06"}, "passed")):
        r = c.post(url + "/appointments", headers=h, json={"items": [{**items[0], **wrong}]})
        assert r.status_code == 409 and why in r.json()["detail"]["conflicts"][0]["message"], r.text
    twice = [items[0], {**items[1], "date": day(0), "time": "10:30"}]     # they overlap each other
    assert c.post(url + "/appointments", headers=h, json={"items": twice}).status_code == 409

    items[2]["time"] = "11:00"
    r = c.post(url + "/appointments", headers=h, json={"items": items})
    assert r.status_code == 201, r.text
    mine = r.json()["appointments"]
    assert [a["session_number"] for a in mine] == list(range(1, 9)) and mine[7]["status"] == "Pending"
    assert {(a["staff_name"], a["plan_id"], a["duration_minutes"]) for a in mine} == {("Neha Shah", plan["id"], 40)}
    assert c.post(url + "/appointments", headers=h, json={"items": items[:1]}).json()["detail"]["code"] == "session_booked"
    # the same person can't be booked twice, someone else can
    clash = {"patient_id": other, "date": day(0), "time": "10:30"}
    assert c.post("/api/appointments", headers=h, json={**clash, "staff_id": neha["id"]}).status_code == 409
    assert c.post("/api/appointments", headers=h, json={**clash, "staff_id": ravi["id"]}).status_code == 201

    # change one appointment: time, status, cancel
    first = mine[0]
    r = c.patch(f"/api/appointments/{first['id']}", headers=h, json={"time": "12:00", "status": "Completed"})
    assert r.status_code == 200, r.text
    assert c.patch(f"/api/appointments/{mine[1]['id']}", headers=h, json={"staff_id": ravi["id"]}).json()["staff_name"] == "Ravi Joshi"
    assert c.delete(f"/api/appointments/{mine[2]['id']}", headers=h).status_code in (200, 204)
    now = c.get(url, headers=h).json()["appointments"]
    assert [(a["time"], a["status"]) for a in now[:3]] == [("12:00", "Completed"), ("10:00", "Confirmed"), ("11:00", "Cancelled")]
    row, = c.get("/api/dashboard/plans", headers=h).json()
    assert [row[k] for k in ("patient_name", "doctor_name", "staff_name", "duration_weeks", "total_sessions", "status")] == \
        ["Asha Mehta", "Dr phy", "Neha Shah", 4, 8, "In progress"]
    assert [row[k] for k in ("upcoming", "pending", "completed", "cancelled")] == [5, 1, 1, 1] and row["next"]["session_number"] == 2
    assert "fee_paise" not in row
    # the cancelled session can be booked again
    again = {**items[2], "date": day(8)}
    assert c.post(url + "/appointments", headers=h, json={"items": [again]}).status_code == 201


def test_changing_the_staff_member_moves_the_coming_appointments(approved):
    c, h, pid, plan = approved
    url = base(pid, plan)
    neha, ravi = _member(c, h, "Neha Shah"), _member(c, h, "Ravi Joshi")
    c.put(url + "/staff", headers=h, json={"staff_id": neha["id"]})
    items = [{"session_number": n + 1, "date": day(n), "time": "10:00"} for n in range(2)]
    assert c.post(url + "/appointments", headers=h, json={"items": items}).status_code == 201
    other = c.post("/api/patients", headers=h, json={"full_name": "Bina Rao"}).json()["id"]
    book = {"patient_id": other, "date": day(1), "time": "10:00", "staff_id": ravi["id"]}
    busy = c.post("/api/appointments", headers=h, json=book).json()
    r = c.put(url + "/staff", headers=h, json={"staff_id": ravi["id"]})
    assert r.status_code == 409 and [x["session_number"] for x in r.json()["detail"]["conflicts"]] == [2]
    assert c.get(url, headers=h).json()["plan"]["care"]["staff_name"] == "Neha Shah"
    # only the plan
    r = c.put(url + "/staff", headers=h, json={"staff_id": ravi["id"], "move_appointments": False}).json()
    assert r["plan"]["care"]["staff_name"] == "Ravi Joshi" and {a["staff_name"] for a in r["appointments"]} == {"Neha Shah"}
    c.delete(f"/api/appointments/{busy['id']}", headers=h)
    r = c.put(url + "/staff", headers=h, json={"staff_id": ravi["id"]}).json()
    assert {a["staff_name"] for a in r["appointments"]} == {"Ravi Joshi"}
    # Neha's times are free again
    book = {"patient_id": other, "date": day(0), "time": "10:00", "staff_id": neha["id"]}
    assert c.post("/api/appointments", headers=h, json=book).status_code == 201


def test_documents_on_the_clinic_letterhead(approved):
    c, h, pid, plan = approved
    url = base(pid, plan)
    d = c.get(url + "/document", headers=h).json()
    assert d["saved"] is False and d["document"]["based_on_version"] == plan["approved_version_no"]
    doc = {**d["document"], "notes": "Bring comfortable shoes."}
    assert c.put(url + "/document", headers=h, json={"version": d["version"], "document": doc}).status_code == 200
    r = c.post(url + "/pdf", headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    text = pdf_text(r.content)
    for wanted in ("Dr phy", "Sakhi Physio", "12 MG Road, Pune", "+91 98765 43210", "Asha Mehta",
                   "Bring comfortable shoes.", "Approved on"):
        assert wanted in text, wanted
    assert "session_number" not in text and "Version" not in text

    assert c.post(url + "/appointments/pdf", headers=h).status_code == 422      # nothing booked yet
    c.put(url + "/staff", headers=h, json={"staff_id": _member(c, h, "Neha Shah")["id"]})
    items = [{"session_number": n + 1, "date": day(n), "time": "16:30", "status": "Pending" if n else "Confirmed"} for n in range(2)]
    first = c.post(url + "/appointments", headers=h, json={"items": items}).json()["appointments"][0]
    text = pdf_text(c.post(url + "/appointments/pdf", headers=h).content)
    d0 = date.fromisoformat(day(0))
    for wanted in ("Sakhi Physio", "Asha Mehta", "Neha Shah", "Physiotherapist", f"{d0.day} {d0.strftime('%B %Y')}", "Monday", "4:30 PM",
                   "Scheduled", "Pending", "\u20b9500.00", "\u20b94,000.00", "Reduce pain"):
        assert wanted in text, wanted
    assert first["id"] not in text and pid not in text
    # rescheduled: the next PDF has the new time
    assert c.patch(f"/api/appointments/{first['id']}", headers=h, json={"time": "17:15"}).status_code == 200
    text = pdf_text(c.post(url + "/appointments/pdf", headers=h).content)
    assert "5:15 PM" in text


def test_other_clinic_cannot_see_or_touch(setup):
    c, h, pid = setup
    plan = _open(c, h, pid)
    other = _signup(c, "other@example.com")
    assert c.get(f"/api/treatment/patients/{pid}/context", headers=other).status_code == 404
    assert c.get(base(pid, plan), headers=other).status_code == 404
    assert c.post(base(pid, plan) + "/generate", headers=other, json={}).status_code == 404
    for method, path, body in (("PUT", "/instructions", {"instructions": "x"}), ("POST", "/chat", {"message": "x"}),
                               ("POST", "/approve", {"version": 1}), ("PUT", "/staff", {"staff_id": "x"}),
                               ("POST", "/appointments", {"items": [{"session_number": 1, "date": day(0), "time": "10:00"}]}),
                               ("POST", "/appointments/pdf", None), ("POST", "/pdf", None)):
        assert c.request(method, base(pid, plan) + path, headers=other, json=body).status_code == 404, path
    assert c.get("/api/dashboard/plans", headers=other).json() == []
    assert c.post(f"/api/treatment/patients/{pid}/plans", headers=other, json={"assessment_session": 1}).status_code == 404
    assert all(r["patient_id"] != pid for r in c.get("/api/treatment/overview", headers=other).json()["patients"])
    assert c.get("/api/treatment/overview").status_code == 401


def test_red_flags_and_incomplete_assessment_block_generation(setup):
    c, h, pid = setup
    c.put(f"/api/patients/{pid}/assessments", headers=h,
          json={**ASSESSMENT, "session_number": 2, "symptoms": "New saddle numbness and bladder retention"})
    plan = _open(c, h, pid, 2)
    r = c.post(base(pid, plan) + "/generate", headers=h, json={})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "red_flags"
    assert any("cauda" in f.lower() for f in r.json()["detail"]["red_flags"])
    assert c.post(base(pid, plan) + "/generate", headers=h, json={"acknowledge_flags": True}).status_code == 200
    c.put(f"/api/patients/{pid}/assessments", headers=h, json={**ASSESSMENT, "session_number": 3, "status": "draft"})
    plan3 = _open(c, h, pid, 3)
    r = c.post(base(pid, plan3) + "/generate", headers=h, json={})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "assessment_incomplete"


def test_daily_cap_and_monthly_budget(setup, monkeypatch):
    c, h, pid = setup
    plan = _open(c, h, pid)
    monkeypatch.setenv("AI_DAILY_GENERATIONS_PER_CLINIC", "1")
    get_settings.cache_clear()
    assert c.post(base(pid, plan) + "/generate", headers=h, json={}).status_code == 200
    r = c.post(base(pid, plan) + "/generate", headers=h, json={"force": True})
    assert r.status_code == 429 and r.json()["detail"]["code"] == "ai_daily_limit"
    monkeypatch.setenv("AI_DAILY_GENERATIONS_PER_CLINIC", "50")
    monkeypatch.setenv("AI_MONTHLY_BUDGET_USD", "0.001")
    get_settings.cache_clear()
    r = c.post(base(pid, plan) + "/generate", headers=h, json={"force": True})
    assert r.status_code == 429 and r.json()["detail"]["code"] == "ai_budget_reached"


def test_ai_off_gives_clear_error(client, auth, patient):
    client.put(f"/api/patients/{patient['id']}/assessments", headers=auth, json=ASSESSMENT)
    plan = _open(client, auth, patient["id"])
    r = client.post(base(patient["id"], plan) + "/generate", headers=auth, json={})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "ai_disabled"


def test_staff_role_refused(setup):
    c, h, pid = setup
    from app import repository
    # demote a second member to staff
    staff_h = _signup(c, "desk@example.com")
    me = c.get("/api/auth/me", headers=staff_h).json()
    clinic = c.get("/api/auth/me", headers=h).json()["clinic_id"]
    repository.put_membership(repository.get_user_by_email("desk@example.com"), clinic, "staff")
    repository.set_membership_status(me["id"], me["clinic_id"], "left")
    # a fresh sign-in picks the staff membership
    r = c.post("/api/auth/login", json={"email": "desk@example.com", "password": "Secret@123"})
    if r.status_code == 200 and r.json()["user"].get("role") == "staff":
        sh = {"Authorization": f"Bearer {r.json()['access_token']}"}
        assert c.get("/api/treatment/overview", headers=sh).status_code == 403


# ---------------------------------------------------------------- unit checks of the safety agent


def test_notes_on_exercises_never_stop_the_doctor(approved):
    c, h, pid, plan = approved
    content = plan["content"]
    first = content["exercises"][0]
    first.update({"name": "Therapy putty pinch", "equipment": ["Therapy putty"], "setting": "clinic", "sets": 9, "steps": []})
    plan = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": content}).json()["plan"]
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"], "fee_paise": 50000})
    d = r.json()["detail"]
    assert r.status_code == 422 and d["code"] == "plan_has_notes" and len(d["issues"]) == 1
    assert all(w in d["issues"][0] for w in ("Therapy putty", "9 sets", "No execution steps"))
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"], "fee_paise": 50000, "notes_seen": True})
    assert r.status_code == 200, r.text
    plan = r.json()["plan"]
    assert plan["status"] == "approved" and plan["content"]["exercises"][0]["name"] == "Therapy putty pinch"
    assert plan["content"]["exercises"][0]["review"] == "approved"
    assert c.get(base(pid, plan) + "/versions", headers=h).json()[0]["note"] == "Approved after reading the notes"
    # a plan that can't be used at all is still not approved
    content = plan["content"]
    for e in content["exercises"]:
        e["review"] = "rejected"
    plan = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": content}).json()["plan"]
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"], "notes_seen": True})
    assert r.status_code == 422 and "at least one exercise" in r.json()["detail"]["message"]


@pytest.mark.parametrize("text", ["None", "None (use soft ball if putty unavailable)", "No equipment needed", "Not required", "N/A", "Nil"])
def test_an_exercise_without_equipment_has_no_note(text):
    e = {"name": "Finger pinch", "sets": 2, "reps": "10", "steps": ["a"], "equipment": [text]}
    assert [service.check_exercise({**e, "setting": s}, {"equipment": []}, False) for s in ("clinic", "home", "both")] == [[], [], []]
    assert service.check_exercise({**e, "equipment": ["Nordic bench"]}, {"equipment": []}, False)


def test_equipment_and_dose_checks():
    res = {"equipment": [{"name": "Resistance bands"}, {"name": "Parallel bars"}]}
    ok = {"name": "Band row", "setting": "clinic", "equipment": ["Resistance band"], "sets": 3, "reps": "12",
          "steps": ["a"]}
    assert service.check_exercise(ok, res, False) == []
    tread = {**ok, "equipment": ["Treadmill"]}
    assert service.check_exercise(tread, res, False) == ["Equipment not available at this clinic: Treadmill"]
    home = {**ok, "setting": "home", "equipment": ["Chair", "Towel"]}
    assert service.check_exercise(home, res, False) == []
    heavy = {**ok, "sets": 9, "reps": "50", "steps": []}
    assert len(service.check_exercise(heavy, res, False)) == 3


def test_ai_context_is_deidentified():
    ctx = {"patient": {"full_name": "Asha Mehta", "phone": "999", "age": 55, "gender": "Female",
                       "medical_history": "x", "date_of_birth": "1970-01-01"},
           "assessment": {"chief_complaint": "knee", "pain_score": 4}, "goals": None}
    res = {"equipment": [], "services": [], "facilities": [], "treatment_rooms": 1, "staff_counts": {},
           "session_minutes": 45, "home_visit": False}
    out = str(cx.for_ai(ctx, res, {"red_flags": [], "missing": [], "conflicts": []}))
    assert "Asha" not in out and "999" not in out and "1970" not in out


def test_the_model_gets_the_whole_assessment_form_but_not_the_referring_doctor():
    a = {"chief_complaint": "knee", "pain_score": None, "extra": {
        "diagnosis": "Knee osteoarthritis", "referred_by": "Dr. A Rao", "gait": "Limp", "duration": "3 months",
        "problem_list": "Incontinence", "mmt": [{"muscle": "Quadriceps", "left": "", "right": "3+", "grade": ""}]}}
    ctx = {"patient": {"age": 55}, "assessment": a, "goals": None}
    res = {"configured": True, "equipment": [], "services": [], "facilities": [], "treatment_rooms": 1, "staff_counts": {},
           "session_minutes": 45, "session_minutes_from_profile": True, "home_visit": False}
    fl = cx.flags(ctx, res)
    assert "New bladder or bowel dysfunction" in fl["red_flags"]
    assert "Pain score" in fl["missing"] and "Onset / duration of symptoms" not in fl["missing"]
    sent = cx.for_ai(ctx, res, fl)["assessment"]
    assert sent["diagnosis"] == "Knee osteoarthritis" and sent["gait"] == "Limp" and sent["pain_score"] == "not recorded"
    assert sent["muscle_strength"] == "Quadriceps: right 3+"
    assert "Rao" not in str(sent)


def test_notes_from_a_recording_reach_the_plan_without_changing_the_form():
    saved = {"chief_complaint": "Knee pain", "pain_score": None, "pain_types": ["Dull"], "entry_mode": "voice", "extra": {
        "chief_complaint": "Knee pain", "pain_worst": "", "rom": [], "mmt": [],
        "note": {"source": "voice", "check": [], "skip": ["tests"], "rows": {
            "chief_complaint": "Right knee pain on stairs", "pain_intensity": "6/10", "pain_worst": "8 or 9", "pain_types": "Dull, Sharp",
            "rom": "Knee: active 100", "mmt": "Quadriceps: right 3+", "duration": "3 months", "referred_by": "Dr. A Rao",
            "problem_list": "Asha cannot squat, call 98765 43210", "note_function": "Lives on the third floor",
            "allergies": "Penicillin", "personal_details": "Son Ravi, 12 Palm Road", "paper_plan": "Ultrasound 5 min"}}}}
    a = cx.with_note(saved)
    assert saved["pain_score"] is None and saved["chief_complaint"] == "Knee pain"
    assert cx.with_note({"chief_complaint": "x"}) == {"chief_complaint": "x"}
    assert cx.with_note({"entry_mode": "voice", "transcript": "Knee pain"})["extra"]["doctor_notes"] == "Knee pain"      # not sorted
    ctx = {"patient": {"age": 55, "full_name": "Asha Mehta"}, "assessment": a, "goals": None}
    res = {"configured": True, "equipment": [], "services": [], "facilities": [], "treatment_rooms": 1, "staff_counts": {},
           "session_minutes": 45, "session_minutes_from_profile": True, "home_visit": False}
    fl = cx.flags(ctx, res)
    assert not {"Pain score", "Range of motion findings", "Onset / duration of symptoms"} & set(fl["missing"])
    sent = cx.for_ai(ctx, res, fl)["assessment"]
    assert sent["chief_complaint"] == "Knee pain\nRight knee pain on stairs" and sent["pain_score"] == 6
    assert sent["pain_types"] == ["Dull", "Sharp"] and sent["range_of_motion"] == "Knee: active 100"
    assert sent["muscle_strength"] == "Quadriceps: right 3+" and sent["duration"] == "3 months"
    assert sent["doctor_notes"] == "Pain at its worst: 8 or 9\nLives on the third floor"
    assert sent["problem_list"] == "the patient cannot squat, call [phone]"
    assert not [x for x in ("Rao", "Ravi", "Palm", "Ultrasound") if x in str(sent)]


def test_pdf_is_valid_and_paginates():
    doc = {"clinic": {"name": "Clinic – Pune"}, "patient": {"name": "A"}, "summary": "word " * 3000,
           "phases": [{"name": "P1", "weeks": "1-2", "goals": ["g"], "move_on_when": ["m"]}],
           "clinic_exercises": [{"name": "Squat", "how": ["one", "two"], "dose": "2 sets"}],
           "doctor": {"name": "Dr X"}}
    pages = PdfReader(io.BytesIO(build_pdf(doc, "2026-12-25", {"doctor": "Dr X", "qualification": "BPT", "clinic": "Clinic – Pune",
                                                              "address": "", "phone": "", "logo": None, "own_mark": True}))).pages
    assert len(pages) >= 3 and all("MOVE BETTER" in p.extract_text() and "Clinic – Pune" in p.extract_text() for p in pages)


def test_converse_route_for_non_claude_models(setup, monkeypatch):
    """Nova / gpt-oss go through the Converse API: tool-choice fallback, wrapped answers, one retry on a bad answer,
    and every call (including the bad one) is counted towards the spend cap."""
    from botocore.exceptions import ClientError

    from app.treatment import llm

    c, h, pid = setup
    monkeypatch.setenv("AI_MOCK", "false")
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("TREATMENT_AI_MODEL", "openai.gpt-oss-120b-1:0")
    get_settings.cache_clear()
    monkeypatch.setattr(llm, "_conv_mode", 0)
    ctx = {"clinic": {"equipment": ["Resistance bands"], "session_minutes": 40},
           "assessment": {"chief_complaint": "Knee pain", "pain_score": 5}, "patient": {"age": 55}}
    calls = []

    class Fake:
        def converse(self, **req):
            calls.append(req)
            props = req.get("toolConfig", {}).get("tools", [{}])[0].get("toolSpec", {}).get("inputSchema", {}) \
                .get("json", {}).get("properties", {})
            assert "$ref" not in str(props)  # schema flattened for the model
            if req["toolConfig"]["toolChoice"] == {"tool": {"name": "answer"}}:
                raise ClientError({"Error": {"Code": "ValidationException",
                                             "Message": "This model doesn't support the toolChoice field"}}, "Converse")
            usage = {"inputTokens": 3000, "outputTokens": 2000}
            if len(calls) == 2:  # first real answer is incomplete JSON text -> retried
                return {"output": {"message": {"content": [{"text": '```json\n{"strategy": {}}\n```'}]}},
                        "stopReason": "end_turn", "usage": usage}
            return {"output": {"message": {"content": [{"toolUse": {"name": "answer", "toolUseId": "t1",
                                                                     "input": {"answer": service.mock_plan(ctx)}}}]}},
                    "stopReason": "tool_use", "usage": usage}

    monkeypatch.setattr(llm, "_converse_client", lambda region: Fake())
    plan = _open(c, h, pid)
    r = c.post(base(pid, plan) + "/generate", headers=h, json={})
    assert r.status_code == 200, r.text
    assert len(calls) == 3 and calls[-1]["toolConfig"]["toolChoice"] == {"any": {}}
    assert r.json()["plan"]["content"]["exercises"]
    u = llm.usage_summary()
    assert u["calls"] == 2 and u["model"] == "openai.gpt-oss-120b-1:0"  # the bad answer is billed too
    get_settings.cache_clear()


def test_fallback_model_when_main_model_is_blocked(setup, monkeypatch):
    """A new AWS account still being verified refuses the main model; the fallback answers, and the main model
    is not hammered on every request."""
    from app.treatment import llm

    c, h, pid = setup
    monkeypatch.setenv("AI_MOCK", "false")
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("TREATMENT_AI_MODEL", "au.anthropic.claude-haiku-5-5")
    monkeypatch.setenv("AI_FALLBACK_MODEL", "openai.gpt-oss-120b-1:0")
    monkeypatch.setenv("AI_FALLBACK_REGION", "us-west-2")
    get_settings.cache_clear()
    monkeypatch.setattr(llm, "_blocked", {})
    seen = []

    def main(model, region, *a):
        seen.append(("main", model, region))
        raise RuntimeError("Error code: 400 - {'message': 'Operation not allowed'}")

    def conv(model, region, kind, system, user, schema, max_tokens):
        seen.append(("fb", model, region))
        data = {"reply": "Fallback answer", "ready": False, "proposal_summary": "", "changes": []} if kind == "chat" else None
        return schema.model_validate(data), llm._Usage(100, 50), "end_turn"

    monkeypatch.setattr(llm, "_invoke", main)
    monkeypatch.setattr(llm, "_invoke_converse", conv)
    from app.treatment.models import ChatAI

    parsed, usage = llm.call("chat", "c1", "sys", "hi", ChatAI, 500)
    assert parsed.reply == "Fallback answer" and usage["model"] == "openai.gpt-oss-120b-1:0"
    llm.call("chat", "c1", "sys", "hi again", ChatAI, 500)
    assert seen == [("main", "au.anthropic.claude-haiku-5-5", "ap-southeast-2"),
                    ("fb", "openai.gpt-oss-120b-1:0", "us-west-2"), ("fb", "openai.gpt-oss-120b-1:0", "us-west-2")]
    get_settings.cache_clear()


def test_groq_free_fallback_when_bedrock_refuses_everything(setup, monkeypatch):
    """New AWS account on hold: every Bedrock model refused -> Groq free plan answers, at no recorded cost,
    and its answer budget fits the free plan's per-minute token limit."""
    import io
    import json as _json

    from app.treatment import llm
    from app.treatment.models import ChatAI

    monkeypatch.setenv("AI_MOCK", "false")
    monkeypatch.setenv("AI_ENABLED", "true")
    monkeypatch.setenv("AI_FALLBACK_MODEL", "openai.gpt-oss-120b-1:0")
    monkeypatch.setenv("AI_FALLBACK_REGION", "us-west-2")
    monkeypatch.setenv("AI_GROQ_FALLBACK_MODEL", "openai/gpt-oss-120b")
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    get_settings.cache_clear()
    monkeypatch.setattr(llm, "_blocked", {})

    def refused(*a):
        raise RuntimeError("ValidationException: Operation not allowed")

    monkeypatch.setattr(llm, "_invoke", refused)
    monkeypatch.setattr(llm, "_invoke_converse", refused)
    sent = []

    class Resp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_urlopen(req, timeout=0):
        sent.append(_json.loads(req.data))
        if len(sent) == 1:  # free plan's per-minute limit: wait as told, retry once
            import urllib.error
            raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", {}, io.BytesIO(
                b'{"error":{"message":"Rate limit reached ... Please try again in 10.2675s."}}'))
        out = {"choices": [{"finish_reason": "stop", "message": {"content": _json.dumps(
            {"reply": "Groq answer", "ready": False, "proposal_summary": "", "changes": []})}}],
            "usage": {"prompt_tokens": 900, "completion_tokens": 120}}
        return Resp(_json.dumps(out).encode())

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    slept = []
    monkeypatch.setattr(llm.time, "sleep", lambda t: slept.append(t))
    parsed, usage = llm.call("chat", "c9", "sys", "hello", ChatAI, 14000)
    assert parsed.reply == "Groq answer" and usage["model"] == "groq:openai/gpt-oss-120b" and usage["usd"] == 0
    assert sent[0]["max_completion_tokens"] < 8000 and sent[0]["reasoning_effort"] == "low"
    assert len(sent) == 2 and 10 < slept[0] < 12
    get_settings.cache_clear()


def test_medical_history_json_reads_as_text():
    raw = ('{"Known conditions (check all that apply)":["Hypertension","Diabetes","Other: Mild hypertension for 5 years. '
           '\\t•\\tType 2 diabetes, diagnosed 3 years ago."],"Current medications":"Amlodipine 5 mg once daily. '
           '\\t•\\tMetformin 500 mg twice daily.","Allergies":"NKDA"}')
    secs, text, meds = cx.parse_history(raw)
    assert secs[0] == {"label": "Known conditions", "items": ["Hypertension", "Diabetes", "Other: Mild hypertension for 5 years.",
                                                               "Type 2 diabetes, diagnosed 3 years ago."]}
    assert meds == "Amlodipine 5 mg once daily; Metformin 500 mg twice daily"
    assert "{" not in text and "\t" not in text and "•" not in text
    assert cx.parse_history("Type 2 diabetes")[1] == "Type 2 diabetes"
    assert cx.parse_history("")[0] == []


def test_age_typed_at_registration_is_used_without_a_date_of_birth():
    today = date.today()
    three_years_ago = today.replace(year=today.year - 3, day=min(today.day, 28)).isoformat()
    assert cx.patient_age({"extra": {"age": 40, "age_on": today.isoformat()}}) == 40
    assert cx.patient_age({"extra": {"age": 40, "age_on": three_years_ago}}) == 43
    assert cx.patient_age({"date_of_birth": f"{today.year - 30}-01-01", "extra": {"age": 40}}) == 30
    assert cx.patient_age({"extra": {"age": None}}) is None
    assert cx.patient_age({}) is None


def test_age_gender_and_occupation_reach_the_plan_and_nothing_else_about_the_person():
    def sent(patient, personal):
        rows = {"chief_complaint": "Knee pain", "personal_details": personal}
        note = {"entry_mode": "scan", "session_number": 1, "extra": {"note": {"rows": rows}}}
        repo = SimpleNamespace(get_patient=lambda _: patient, list_clinical=lambda kind, _: [note] if kind == "assessment" else [])
        res = {"equipment": [], "services": [], "facilities": [], "treatment_rooms": 1, "staff_counts": {},
               "session_minutes": 45, "home_visit": False}
        return cx.for_ai(cx.patient_context(repo, "p"), res, {"red_flags": [], "missing": [], "conflicts": []})

    paper = "Name: Asha Mehta\nAge: 52   Sex: F\nDOB: 03/04/1973\nAddress: 12 Palm Road\nOccupation: Tailor   Mobile: 98765 43210"
    # As registered; the paper only fills what is empty there
    out = sent({"full_name": "Asha Mehta", "date_of_birth": f"{date.today().year - 40}-01-01", "gender": "Female",
                "occupation": "Teacher", "address": "Surat"}, paper)
    assert [out["patient"][k] for k in ("age", "gender", "occupation")] == [40, "Female", "Teacher"]
    out = sent({"full_name": "Asha Mehta"}, paper)
    assert [out["patient"][k] for k in ("age", "gender", "occupation")] == [52, "Female", "Tailor"]
    assert not [x for x in ("Asha", "Mehta", "Palm", "98765", "1973", "Surat") if x in str(out)]
    assert cx.noted_person("Age/Sex: 45/M") == {"age": 45, "gender": "Male"}
    one_line = "Age: 45 yrs, Gender: Male, Occupation: farmer, Phone: 1"
    assert cx.noted_person(one_line) == {"age": 45, "gender": "Male", "occupation": "farmer"}
    assert cx.noted_person("Occupation:\nName: X") == {} and cx.noted_person("") == {}
