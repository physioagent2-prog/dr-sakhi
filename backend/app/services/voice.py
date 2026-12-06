"""Voice assessments: speech-to-text with Whisper and clinical notes with a Llama model, both on Groq's free plan.

This replaces the old app's local Whisper + Claude on Bedrock, which needed a big server and paid calls.
Uses only the standard library, so the Lambda zip stays small.
"""

import json
import logging
import urllib.error
import urllib.request
import uuid
from typing import Tuple

from ..config import get_settings

logger = logging.getLogger(__name__)

NOTES_PROMPT = (
    "You are an expert physiotherapy assistant. Below is the transcript of a physiotherapist's "
    "assessment (dictated notes or a conversation with the patient). It may mix English with Hindi or "
    "Gujarati. Write concise, professional clinical notes in English using only what the transcript says. "
    "Use these headings, as plain text with '-' bullet points: Chief Complaint, History & Onset, "
    "Pain (location, type, score out of 10), Assessment Observations (posture, ROM, special tests), "
    "Functional Limitations, Suggested Next Steps. Write 'Not mentioned' under a heading the transcript "
    "does not cover. Do not invent findings."
)

AUDIO_TYPES = {
    "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/m4a": "m4a",
    "audio/x-m4a": "m4a", "audio/aac": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav",
    "audio/x-wav": "wav", "audio/wave": "wav", "audio/flac": "flac", "audio/x-flac": "flac", "video/mp4": "mp4",
    "audio/3gpp": "m4a",
}


class VoiceUnavailable(Exception):
    """Voice is not set up on this server (no Groq key) or the key was refused."""


class VoiceBusy(Exception):
    """The free plan's limit was reached; try again in a minute."""


class VoiceFailed(Exception):
    """The audio could not be transcribed."""


def is_enabled() -> bool:
    return bool(get_settings().GROQ_API_KEY)


def extension_for(content_type: str, filename: str = "") -> str:
    base = (content_type or "").split(";")[0].strip().lower()
    if base in AUDIO_TYPES:
        return AUDIO_TYPES[base]
    if base not in ("", "application/octet-stream"):
        return ""
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return ext if ext in set(AUDIO_TYPES.values()) | {"mpga", "mpeg", "opus"} else ""


def _request(path: str, body: bytes, content_type: str, timeout: int) -> dict:
    s = get_settings()
    req = urllib.request.Request(
        f"{s.GROQ_BASE_URL.rstrip('/')}/{path}",
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {s.GROQ_API_KEY}",
            "Content-Type": content_type,
            "User-Agent": "drsakhi-api",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:300]
        logger.warning("Groq %s failed: %s %s", path, exc.code, detail)
        if exc.code in (401, 403):
            raise VoiceUnavailable("The voice service key was refused. Check GROQ_API_KEY on the server.") from None
        if exc.code == 429:
            raise VoiceBusy("Too many recordings right now. Please wait a minute and try again.") from None
        if exc.code in (400, 413, 415, 422):
            raise VoiceFailed("This audio could not be read. Try recording again or upload an MP3/M4A/WAV file.") from None
        raise VoiceFailed("The voice service is not responding. Please try again.") from None
    except (urllib.error.URLError, TimeoutError) as exc:
        logger.warning("Groq %s unreachable: %s", path, exc)
        raise VoiceFailed("The voice service is not responding. Please try again.") from None


def transcribe(audio: bytes, ext: str) -> str:
    if not is_enabled():
        raise VoiceUnavailable("Voice assessments are not set up on this server yet (GROQ_API_KEY is missing).")
    s = get_settings()
    boundary = uuid.uuid4().hex
    parts = []
    for name, value in (("model", s.VOICE_STT_MODEL), ("response_format", "json"), ("temperature", "0")):
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.{ext}"\r\n'
        f"Content-Type: application/octet-stream\r\n\r\n".encode()
        + audio
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode())
    data = _request("audio/transcriptions", b"".join(parts), f"multipart/form-data; boundary={boundary}", 45)
    return (data.get("text") or "").strip()


def clinical_notes(transcript: str) -> str:
    """Turn a transcript into structured notes. Returns "" if the notes step fails, so the transcript is never lost."""
    if not transcript.strip():
        return ""
    s = get_settings()
    req = {
        "model": s.VOICE_NOTES_MODEL,
        "temperature": 0.2,
        "max_tokens": 900,
        "messages": [
            {"role": "system", "content": NOTES_PROMPT},
            {"role": "user", "content": f"Transcript:\n{transcript[:15000]}"},
        ],
    }
    if "gpt-oss" in s.VOICE_NOTES_MODEL:
        # Reasoning model: its thinking counts against max_tokens, so keep it short and leave room for the notes.
        req["reasoning_effort"] = "low"
        req["max_tokens"] = 2500
    body = json.dumps(req).encode()
    try:
        data = _request("chat/completions", body, "application/json", 25)
        return (data["choices"][0]["message"]["content"] or "").strip()
    except (VoiceFailed, VoiceBusy, KeyError, IndexError) as exc:
        logger.warning("Clinical notes skipped: %s", exc)
        return ""


def process(audio: bytes, ext: str) -> Tuple[str, str]:
    transcript = transcribe(audio, ext)
    if not transcript:
        raise VoiceFailed("No speech was heard in this recording. Please try again closer to the microphone.")
    return transcript, clinical_notes(transcript)
