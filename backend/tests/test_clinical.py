def test_assessment_upsert_per_session(client, auth, patient):
    url = f"/api/patients/{patient['id']}/assessments"
    r = client.put(url, headers=auth, json={"session_number": 1, "chief_complaint": "Back pain", "pain_score": 7})
    assert r.status_code == 200
    first = r.json()
    r = client.put(url, headers=auth, json={"session_number": 1, "chief_complaint": "Back pain", "pain_score": 5})
    assert r.json()["id"] == first["id"]
    client.put(url, headers=auth, json={"session_number": 2, "chief_complaint": "Better", "pain_score": 3})

    assert len(client.get(url, headers=auth).json()) == 2
    latest = client.get(f"{url}/latest", headers=auth).json()
    assert latest["session_number"] == 2
    s1 = client.get(f"{url}/latest?session_number=1", headers=auth).json()
    assert s1["pain_score"] == 5


def test_pain_score_range(client, auth, patient):
    r = client.put(f"/api/patients/{patient['id']}/assessments", headers=auth, json={"pain_score": 11})
    assert r.status_code == 422


def test_session_and_treatment_plans(client, auth, patient):
    r = client.put(
        f"/api/patients/{patient['id']}/session-plans",
        headers=auth,
        json={"short_term_goals": "Reduce pain", "modalities": ["TENS", "Manual therapy"], "duration_weeks": 6},
    )
    assert r.status_code == 200
    assert r.json()["modalities"] == ["TENS", "Manual therapy"]
    r = client.put(
        f"/api/patients/{patient['id']}/treatment-plans",
        headers=auth,
        json={"content": "Plan", "exercises": [{"name": "Bridge", "sets": 3, "reps": 10, "hold_seconds": 2.5}]},
    )
    assert r.status_code == 200
    assert r.json()["exercises"][0]["hold_seconds"] == 2.5


def test_latest_empty(client, auth, patient):
    assert client.get(f"/api/patients/{patient['id']}/treatment-plans/latest", headers=auth).json() is None


def test_unknown_patient(client, auth):
    assert client.put("/api/patients/nope/assessments", headers=auth, json={}).status_code == 404


def test_ai_off_by_default(client, auth):
    r = client.post("/api/ai/chat", headers=auth, json={"message": "hi"})
    assert r.status_code == 503


def test_assessment_draft_then_complete_later(client, auth, patient):
    url = f"/api/patients/{patient['id']}/assessments"
    # Old records (no status) count as completed
    r = client.put(url, headers=auth, json={"session_number": 1, "chief_complaint": "Neck pain"})
    assert r.json()["status"] == "completed" and r.json()["entry_mode"] == "manual"
    # A later session saved part-way as a draft, by voice
    r = client.put(url, headers=auth, json={"session_number": 3, "status": "draft", "entry_mode": "voice"})
    assert r.status_code == 200
    draft = r.json()
    assert draft["status"] == "draft" and draft["chief_complaint"] == ""
    # Finished later: same record, now completed
    r = client.put(url, headers=auth, json={"session_number": 3, "status": "completed", "chief_complaint": "Low back pain"})
    assert r.json()["id"] == draft["id"] and r.json()["status"] == "completed"
    statuses = {a["session_number"]: a["status"] for a in client.get(url, headers=auth).json()}
    assert statuses == {1: "completed", 3: "completed"}
    assert client.put(url, headers=auth, json={"status": "done"}).status_code == 422
