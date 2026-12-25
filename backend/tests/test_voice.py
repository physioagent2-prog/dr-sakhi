import json

import pytest

from app.config import get_settings
from app.services import voice

AUDIO = b"\x1aE\xdf\xa3" + b"0" * 2048  # looks like a small webm file

ANSWER = {
    "chief_complaint": "Right knee pain, 3 weeks", "pain_intensity": "6/10", "pain_worst": 14, "onset": "Not mentioned",
    "pain_types": ["Dull"], "rom": [{"joint": "Knee, right", "active": 110}, {"joint": "Hip"}, "bad"],
    "mmt": [{"muscle": "Quadriceps", "right": "3+"}], "treatment_plan": "not a field of the form",
}


@pytest.fixture
def groq(monkeypatch):
    """Fake Groq: records what was sent and answers like the real API."""
    monkeypatch.setenv("GROQ_API_KEY", "gsk_test")
    get_settings.cache_clear()
    calls = []

    def fake_request(path, body, content_type, timeout):
        calls.append({"path": path, "body": body, "content_type": content_type})
        if path == "audio/transcriptions":
            return {"text": " Patient has right knee pain for three weeks, pain 6 out of 10. "}
        if path == "chat/completions":
            return {"choices": [{"message": {"content": json.dumps(ANSWER)}}]}
        raise AssertionError(path)

    monkeypatch.setattr(voice, "_request", fake_request)
    yield calls
    get_settings.cache_clear()


def _post(client, auth, patient, data=AUDIO, ctype="audio/webm;codecs=opus", session=2):
    return client.post(
        f"/api/patients/{patient['id']}/voice-notes?session_number={session}&file_name=recording_1.webm",
        headers={**auth, "Content-Type": ctype},
        content=data,
    )


def test_voice_note_transcribes_summarises_and_saves(client, auth, patient, groq):
    r = _post(client, auth, patient)
    assert r.status_code == 201, r.text
    note = r.json()
    assert note["transcript"].startswith("Patient has right knee pain")
    assert "Right knee pain" in note["clinical_notes"]
    # Only the form's own fields, in the form's own types; nothing that was not said
    assert note["fields"] == {
        "chief_complaint": "Right knee pain, 3 weeks", "pain_types": ["Dull"], "pain_intensity": 6,
        "rom": [{"joint": "Knee, right", "active": "110", "passive": "", "pain": "", "limitation": ""}],
        "mmt": [{"muscle": "Quadriceps", "left": "", "right": "3+", "grade": ""}],
    }
    assert "Knee, right: active 110" in note["clinical_notes"] and "Pain intensity now:\n- 6/10" in note["clinical_notes"]
    assert note["session_number"] == 2 and note["patient_id"] == patient["id"]

    # Whisper got the audio and the model; the notes model got the transcript
    assert b'filename="recording.webm"' in groq[0]["body"] and b"whisper-large-v3-turbo" in groq[0]["body"]
    assert "right knee pain" in json.loads(groq[1]["body"])["messages"][1]["content"]

    _post(client, auth, patient, session=2)
    _post(client, auth, patient, session=3)
    url = f"/api/patients/{patient['id']}/voice-notes"
    assert len(client.get(url, headers=auth).json()) == 3
    assert len(client.get(f"{url}?session_number=2", headers=auth).json()) == 2
    assert client.get("/api/health").json()["voice_enabled"] is True


def test_voice_off_without_key(client, auth, patient):
    r = _post(client, auth, patient)
    assert r.status_code == 503
    assert "manually" in r.json()["detail"]
    assert client.get("/api/health").json()["voice_enabled"] is False


def test_voice_rejects_bad_input(client, auth, patient, groq):
    assert _post(client, auth, patient, ctype="text/plain").status_code == 415
    assert _post(client, auth, patient, data=b"").status_code == 400
    big = b"0" * (int(get_settings().VOICE_MAX_UPLOAD_MB * 1024 * 1024) + 1)
    assert _post(client, auth, patient, data=big).status_code == 413
    r = client.post("/api/patients/nope/voice-notes", headers={**auth, "Content-Type": "audio/webm"}, content=AUDIO)
    assert r.status_code == 404
    assert groq == []


def test_voice_needs_sign_in(client, patient):
    r = client.post(f"/api/patients/{patient['id']}/voice-notes", headers={"Content-Type": "audio/webm"}, content=AUDIO)
    assert r.status_code == 401


def test_notes_failure_keeps_transcript(client, auth, patient, groq, monkeypatch):
    def fake_request(path, body, content_type, timeout):
        if path == "audio/transcriptions":
            return {"text": "Low back pain after lifting."}
        raise voice.VoiceBusy("busy")

    monkeypatch.setattr(voice, "_request", fake_request)
    r = _post(client, auth, patient)
    assert r.status_code == 201
    assert r.json()["transcript"] == "Low back pain after lifting." and r.json()["clinical_notes"] == ""
    assert r.json()["fields"] == {}


def test_form_fields_survive_a_bad_answer():
    assert voice.form_fields("Sorry, I cannot do that") == {} and voice.form_fields("{broken") == {}
    assert voice.form_fields('Here it is: {"gait": "Limp", "pain_intensity": 0, "conditions": "Diabetes"} done') == {
        "conditions": ["Diabetes"], "pain_intensity": 0, "gait": "Limp"}


def test_silent_recording_and_groq_limit(client, auth, patient, groq, monkeypatch):
    monkeypatch.setattr(voice, "_request", lambda *a: {"text": "  "})
    assert _post(client, auth, patient).status_code == 422

    def busy(*a):
        raise voice.VoiceBusy("Too many recordings right now.")

    monkeypatch.setattr(voice, "_request", busy)
    assert _post(client, auth, patient).status_code == 429


def test_extension_for():
    assert voice.extension_for("audio/mp4") == "m4a"
    assert voice.extension_for("application/octet-stream", "visit.mp3") == "mp3"
    assert voice.extension_for("text/html", "x.exe") == ""


def test_a_refused_json_answer_is_asked_for_once_more(client, auth, patient, groq, monkeypatch):
    asked = []

    def fake_request(path, body, content_type, timeout):
        if path == "audio/transcriptions":
            return {"text": "She limps."}
        asked.append("response_format" in json.loads(body))
        if asked == [True]:
            raise voice.VoiceFailed("json_validate_failed")
        return {"choices": [{"message": {"content": '{"gait": "Limp"}'}}]}

    monkeypatch.setattr(voice, "_request", fake_request)
    assert _post(client, auth, patient).json()["fields"] == {"gait": "Limp"}
    assert asked == [True, False]


def test_a_number_that_was_said_is_never_lost():
    fields = {"rom": [{"joint": "Knee", "active": "100", "passive": "", "pain": "", "limitation": ""}], "pain_intensity": 6}
    said = "Knee bends to 100 degrees. Pain is 6 out of 10. She takes amlodipine 5 mg daily. Okay."
    assert voice.left_out(said, fields) == ["She takes amlodipine 5 mg daily."]
    assert voice.left_out("Okay, thank you.", {}) == []


def test_a_sentence_the_notes_leave_out_is_added_in_the_speakers_words(monkeypatch):
    monkeypatch.setattr(voice, "clinical_notes", lambda t: {"chief_complaint": "Right knee pain", "functional_limitations": ["Sleeping"]})
    said = "Patient has pain in the right knee. She can not sleep at night. Her son lives abroad. घुटने में दर्द है।"
    assert voice.organise(said)["doctor_notes"] == "Also said:\nHer son lives abroad."
    monkeypatch.setattr(voice, "clinical_notes", lambda t: {})
    assert voice.organise(said) == {}


def test_all_recordings_are_sorted_together(client, auth, patient, groq):
    url = f"/api/patients/{patient['id']}/voice-notes"
    r = client.post(f"{url}?sort=false", headers={**auth, "Content-Type": "audio/webm"}, content=AUDIO)
    assert r.status_code == 201 and r.json()["fields"] == {} and r.json()["transcript"].startswith("Patient has")
    assert [c["path"] for c in groq] == ["audio/transcriptions"]
    r = client.post(f"{url}/organise", headers=auth, json={"text": "Right knee pain.\nShe lives alone."})
    assert r.status_code == 200 and r.json()["fields"]["chief_complaint"] == "Right knee pain, 3 weeks"
    assert "She lives alone." in r.json()["fields"]["doctor_notes"]
    assert "She lives alone." in json.loads(groq[1]["body"])["messages"][1]["content"]
    assert client.post(f"{url}/organise", headers=auth, json={"text": ""}).status_code == 422
    assert client.post("/api/patients/nope/voice-notes/organise", headers=auth, json={"text": "x"}).status_code == 404


def test_without_a_key_the_words_are_kept_unsorted(client, auth, patient):
    r = client.post(f"/api/patients/{patient['id']}/voice-notes/organise", headers=auth, json={"text": "Knee pain"})
    assert r.status_code == 200 and r.json() == {"fields": {}}


def test_a_scanned_sheet_has_its_own_prompt_and_goes_out_without_who_the_patient_is(client, auth, patient, groq):
    url = f"/api/patients/{patient['id']}"
    assert client.patch(url, headers=auth, json={"full_name": "Asha Mehta", "address": "12 Palm Road, Surat"}).status_code == 200
    text = "C/O right knee pain 3 weeks, asha 98765 43210 a.m@example.com\nLives at 12 palm road\nPain 6, flexion 110, quads 3+"
    r = client.post(f"{url}/voice-notes/organise", headers=auth, json={"text": text, "source": "scan"})
    assert r.status_code == 200 and r.json()["fields"]["pain_intensity"] == 6 and "rom" in r.json()["fields"]
    system, user = (m["content"] for m in json.loads(groq[0]["body"])["messages"])
    assert system == voice.SCAN_PROMPT and "- chief_complaint:" in system and "said" not in system and "speaker" not in system
    assert "right knee pain 3 weeks" in user
    assert not [x for x in ("asha", "98765", "example.com", "palm road") if x in user.lower()]
    # A measurement that is not on the paper is not taken over
    r = client.post(f"{url}/voice-notes/organise", headers=auth, json={"text": "Right knee pain", "source": "scan"})
    assert "pain_intensity" not in r.json()["fields"] and "rom" not in r.json()["fields"]
    assert client.post(f"{url}/voice-notes/organise", headers=auth, json={"text": "x", "source": "fax"}).status_code == 422
