import json

import pytest

from app.config import get_settings
from app.services import voice

AUDIO = b"\x1aE\xdf\xa3" + b"0" * 2048  # looks like a small webm file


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
            return {"choices": [{"message": {"content": "Chief Complaint:\n- Right knee pain, 3 weeks"}}]}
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
