"""AI treatment planning, end to end with the mocked model (AI_MOCK=true, no AWS, no cost)."""

from datetime import date
from types import SimpleNamespace

import pytest

from app.config import get_settings
from app.treatment import context as cx
from app.treatment import service
from app.treatment.pdf import build_pdf, page_count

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


def test_full_workflow(setup):
    c, h, pid = setup
    # context shows registration, assessment, clinic resources and gaps
    ctx = c.get(f"/api/treatment/patients/{pid}/context?assessment_session=1", headers=h).json()
    assert ctx["context"]["assessment"]["chief_complaint"].startswith("Right knee")
    assert [e["name"] for e in ctx["clinic"]["equipment"]] == ["Resistance bands", "Exercise bike"]
    assert "Patient goals and expected outcomes" in ctx["flags"]["missing"]

    plan = _open(c, h, pid)
    assert _open(c, h, pid)["id"] == plan["id"]  # no duplicate plan for the same assessment
    r = c.post(base(pid, plan) + "/generate", headers=h, json={})
    assert r.status_code == 200, r.text
    body = r.json()
    plan = body["plan"]
    assert plan["status"] == "draft" and plan["current_version_no"] == 1
    names = [e["name"] for e in plan["content"]["exercises"]]
    assert "Exercise using Resistance bands" in names
    assert all(e["review"] == "pending" and e["source"] == "ai" for e in plan["content"]["exercises"])
    # same context, no force -> no second model call
    again = c.post(base(pid, plan) + "/generate", headers=h, json={}).json()
    assert again["reused"] is True

    # session 01 created with blocks that add up to the clinic's 40 minutes
    s1 = c.get(base(pid, plan) + "/sessions/1", headers=h).json()["session"]
    assert s1["content"]["total_minutes"] == 40
    assert sum(b["minutes"] for b in s1["content"]["blocks"]) == 40

    # doctor edits: change sets, add a treadmill exercise (not in clinic) -> flagged, approval refused
    content = plan["content"]
    content["exercises"][0]["sets"] = 3
    bad = dict(content["exercises"][0], id="ex9", name="Treadmill walking", equipment=["Treadmill"], setting="clinic")
    content["exercises"].append(bad)
    r = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": content, "snapshot": True})
    assert r.status_code == 200, r.text
    plan = r.json()["plan"]
    assert any("Treadmill" in i for i in r.json()["issues"])
    assert plan["content"]["exercises"][0]["source"] == "doctor"
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"]})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "plan_has_issues"
    # reject the unsafe exercise, then approve
    for e in plan["content"]["exercises"]:
        if e["id"] == "ex9":
            e["review"] = "rejected"
    plan = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": plan["content"]}).json()["plan"]
    r = c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"]})
    assert r.status_code == 200, r.text
    plan = r.json()["plan"]
    assert plan["status"] == "approved" and plan["approved_version_no"] == plan["current_version_no"]
    # stale write refused
    assert c.post(base(pid, plan) + "/approve", headers=h, json={"version": plan["version"] - 1}).status_code == 409

    # session 01: chat, proposal approved explicitly
    r = c.post(base(pid, plan) + "/sessions/1/chat", headers=h, json={"message": "Can we reduce the intensity?"})
    assert r.status_code == 200, r.text
    q, a = r.json()["messages"]
    assert a["proposal_status"] == "pending"
    s1 = c.get(base(pid, plan) + "/sessions/1", headers=h).json()["session"]
    assert s1["content"]["exercises"][0]["sets"] == 2  # not applied silently
    r = c.post(base(pid, plan) + f"/sessions/1/chat/{a['id']}/decision", headers=h, json={"decision": "approve"})
    assert r.status_code == 200, r.text
    s1 = r.json()["session"]
    assert s1["content"]["exercises"][0]["sets"] == 1 and s1["content_source"] == "chat"
    assert c.post(base(pid, plan) + f"/sessions/1/chat/{a['id']}/decision", headers=h,
                  json={"decision": "approve"}).status_code == 404  # decided once only
    r = c.post(base(pid, plan) + "/sessions/1/approve", headers=h, json={"version": s1["version"]})
    assert r.status_code == 200, r.text
    s1 = r.json()["session"]

    # session 02 cannot be generated before session 01's outcome is recorded? it can, but AI is told to reassess
    s2 = c.post(base(pid, plan) + "/sessions", headers=h, json={}).json()
    assert s2["number"] == 2
    assert c.post(base(pid, plan) + "/sessions", headers=h, json={}).status_code == 422  # S02 still empty
    r = c.post(base(pid, plan) + "/sessions/2/generate", headers=h, json={})
    assert r.json()["previous"]["baseline_decision"] == "reassess"
    # record session 01's actual outcome, then plan session 02 from it
    done = [e["id"] for e in s1["content"]["exercises"]]
    r = c.put(base(pid, plan) + "/sessions/1/progress", headers=h, json={
        "version": s1["version"], "completed": True,
        "progress": {"completed_exercise_ids": done + ["bogus"], "pain_before": 5, "pain_after": 3,
                     "objectives_met": "yes", "patient_feedback": "Felt easier"}})
    assert r.status_code == 200, r.text
    assert "bogus" not in r.json()["session"]["progress"]["completed_exercise_ids"]
    r = c.post(base(pid, plan) + "/sessions/2/generate", headers=h, json={})
    assert r.status_code == 200, r.text
    assert r.json()["previous"]["baseline_decision"] == "progress"
    s2 = r.json()["session"]
    assert s2["content"]["recommendation"] == "progress"
    assert s2["content"]["exercises"][0]["session_change"] == "progressed"
    # each session keeps its own chat
    assert len(c.get(base(pid, plan) + "/sessions/1", headers=h).json()["chat"]) == 2
    assert c.get(base(pid, plan) + "/sessions/2", headers=h).json()["chat"] == []

    # versions and restore
    vers = c.get(base(pid, plan) + "/versions", headers=h).json()
    assert [v["status"] for v in vers][0] == "approved" and len(vers) >= 3

    # document + PDF from the approved version
    d = c.get(base(pid, plan) + "/document", headers=h).json()
    assert d["saved"] is False and d["document"]["based_on_version"] == plan["approved_version_no"]
    assert all(e["name"] != "Treadmill walking" for e in d["document"]["clinic_exercises"])
    doc = d["document"]
    doc["notes"] = "Bring comfortable shoes."
    r = c.put(base(pid, plan) + "/document", headers=h, json={"version": d["version"], "document": doc})
    assert r.status_code == 200, r.text
    r = c.post(base(pid, plan) + "/pdf", headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert r.content.startswith(b"%PDF-1.4") and b"Bring comfortable shoes." in r.content
    assert r.headers["x-plan-version"] == str(plan["approved_version_no"])

    # editing after approval keeps the approved version for the PDF
    plan = c.get(base(pid, plan), headers=h).json()["plan"]
    plan["content"]["doctor_notes"] = "changed later"
    plan = c.put(base(pid, plan), headers=h, json={"version": plan["version"], "content": plan["content"]}).json()["plan"]
    assert plan["status"] == "draft" and plan["approved_version_no"]
    assert c.get(base(pid, plan) + "/document", headers=h).json()["saved"] is True

    # sidebar overview
    ov = c.get("/api/treatment/overview", headers=h).json()
    row = next(x for x in ov["patients"] if x["patient_id"] == pid)
    assert [s["number"] for s in row["plans"][0]["sessions"]] == [1, 2]

    # usage is tracked
    u = c.get("/api/treatment/usage", headers=h).json()
    assert u["calls"] >= 4 and u["today"]["generations"] >= 2


def test_other_clinic_cannot_see_or_touch(setup):
    c, h, pid = setup
    plan = _open(c, h, pid)
    other = _signup(c, "other@example.com")
    assert c.get(f"/api/treatment/patients/{pid}/context", headers=other).status_code == 404
    assert c.get(base(pid, plan), headers=other).status_code == 404
    assert c.post(base(pid, plan) + "/generate", headers=other, json={}).status_code == 404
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


def test_session_time_is_fixed_or_flagged():
    c = {"blocks": [{"kind": "warm_up", "title": "W", "minutes": 10},
                    {"kind": "therapeutic_exercise", "title": "Main", "minutes": 25}]}
    notes = service.fix_session_time(c, 40)
    assert c["blocks"][1]["minutes"] == 30 and notes
    c2 = {"blocks": [{"kind": "warm_up", "title": "W", "minutes": 5}]}
    assert "not the 60 min" in service.fix_session_time(c2, 60)[0]


def test_progress_never_assumed():
    s = [{"number": 1, "status": "planned", "content": {"exercises": []}, "progress": None}]
    assert cx.progress_digest(s, 2)["baseline_decision"] == "reassess"
    s[0].update(status="completed", progress={"pain_before": 3, "pain_after": 6})
    assert cx.progress_digest(s, 2)["baseline_decision"] == "regress"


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
    pdf = build_pdf(doc, "Version 1")
    assert pdf.startswith(b"%PDF") and pdf.rstrip().endswith(b"%%EOF") and page_count(pdf) >= 3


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
           "assessment": {"chief_complaint": "Knee pain"}, "patient": {"age": 55}}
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
        data = {"reply": "Fallback answer", "proposal_summary": "", "changes": []} if kind == "chat" else None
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
            {"reply": "Groq answer", "proposal_summary": "", "changes": []})}}],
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


def test_block_tolerates_missing_title_and_none_placeholders():
    from app.treatment.models import Block

    b = Block.model_validate({"kind": "warm_up", "minutes": 10, "exercise_ids": ["ex1", "None"],
                              "equipment": ["None", "Exercise bike"]})
    assert b.title == "Warm up" and b.details == "" and b.exercise_ids == ["ex1"] and b.equipment == ["Exercise bike"]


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
    assert cx._patient_age({"extra": {"age": 40, "age_on": today.isoformat()}}) == 40
    assert cx._patient_age({"extra": {"age": 40, "age_on": three_years_ago}}) == 43
    assert cx._patient_age({"date_of_birth": f"{today.year - 30}-01-01", "extra": {"age": 40}}) == 30
    assert cx._patient_age({"extra": {"age": None}}) is None
    assert cx._patient_age({}) is None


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
