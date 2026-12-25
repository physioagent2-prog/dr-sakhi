"""Voice assessments: upload a recording, get back the transcript and AI clinical notes.

Each recording is kept in DynamoDB under the patient (PATIENT#<id> / VOICENOTE#<session>#<time>),
so a session can hold several recordings. The audio itself is not stored.
"""

import re
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from .. import repository
from ..config import get_settings
from ..schemas import OrganisedText, SpokenText, VoiceNote
from ..security import Context, require, require_any
from ..services import voice
from ..treatment.context import anonymous
from .patients import require_patient

router = APIRouter()


@router.post(
    "/{patient_id}/voice-notes",
    response_model=VoiceNote,
    status_code=status.HTTP_201_CREATED,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"audio/*": {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
async def create_voice_note(
    patient_id: str,
    request: Request,
    session_number: int = Query(1, ge=1, le=999),
    file_name: str = Query("", max_length=200),
    sort: bool = Query(True, description="false = only write the words down; sort them later with /voice-notes/organise"),
    ctx: Context = Depends(require_any("assessments.voice", "assistant.chat", "plans.generate", "recovery.submit")),
):
    """Send the raw audio as the request body (Content-Type audio/webm, audio/mp4, audio/mpeg, audio/wav...)."""
    s = get_settings()
    require_patient(ctx, patient_id)
    if not voice.is_enabled():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "Voice assessments are not set up on this server yet. Please fill the form manually for now.",
        )

    content_type = request.headers.get("content-type", "")
    ext = voice.extension_for(content_type, file_name)
    if not ext:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Please upload an audio file (MP3, M4A, WAV, WEBM or OGG).")

    max_bytes = int(s.VOICE_MAX_UPLOAD_MB * 1024 * 1024)
    audio = await request.body()
    if not audio:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The recording is empty. Please record again.")
    if len(audio) > max_bytes:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            f"This recording is too large (limit {s.VOICE_MAX_UPLOAD_MB:g} MB, about 15 minutes). Please record in shorter parts.",
        )

    if not repository.hit_rate_limit(f"voice#{ctx.user_id}", s.VOICE_HOURLY_LIMIT, 3600):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many recordings this hour. Please try again later.")

    try:
        transcript, notes, fields = voice.process(audio, ext, sort)
    except voice.VoiceUnavailable as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from None
    except voice.VoiceBusy as exc:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, str(exc)) from None
    except voice.VoiceFailed as exc:
        raise HTTPException(422, str(exc)) from None

    note = ctx.repo.save_voice_note(
        patient_id,
        session_number,
        {
            "transcript": transcript[:30000],
            "clinical_notes": notes[:10000],
            "file_name": file_name or f"recording.{ext}",
            "content_type": content_type.split(";")[0][:60],
            "size_bytes": len(audio),
            "stt_model": s.VOICE_STT_MODEL,
            "notes_model": s.VOICE_NOTES_MODEL if notes else "",
        },
        ctx.user_id,
    )
    ctx.audit("voice_note.create", "patient", patient_id, session_number=session_number, note_id=note["id"])
    # The answers for the form go back once; the doctor checks them and saves them with the assessment.
    return {**note, "fields": fields}


@router.post("/{patient_id}/voice-notes/organise", response_model=OrganisedText)
def organise_voice_notes(patient_id: str, body: SpokenText, ctx: Context = Depends(require_any("assessments.voice", "assessments.scan"))):
    """All that was recorded for an assessment, or read from its paper, sorted under the form's headings. Nothing is
    saved here. The text of a paper goes to the model without the patient's name, address, phone number and email."""
    patient = require_patient(ctx, patient_id)
    if not voice.is_enabled():
        return {"fields": {}}
    if not repository.hit_rate_limit(f"voice#{ctx.user_id}", get_settings().VOICE_HOURLY_LIMIT, 3600):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many recordings this hour. Please try again later.")
    if body.source == "scan":
        text = anonymous(body.text, patient.get("full_name", ""))
        for part in re.split(r"[,\n]", patient.get("address") or ""):
            if len(part.strip()) >= 4:
                text = re.sub(rf"(?<!\w){re.escape(part.strip())}(?!\w)", "[address]", text, flags=re.I)
        return {"fields": voice.organise_sheet(text)}
    return {"fields": voice.organise(body.text)}


@router.get("/{patient_id}/voice-notes", response_model=List[VoiceNote])
def list_voice_notes(patient_id: str, session_number: Optional[int] = Query(None, ge=1, le=999),
                     ctx: Context = Depends(require("assessments.view"))):
    require_patient(ctx, patient_id)
    return ctx.repo.list_voice_notes(patient_id, session_number)
