"""Optional AI assistant using Amazon Bedrock.

Bedrock is billed per request, so it is off unless AI_ENABLED=true and BEDROCK_MODEL_ID is set.
"""

import logging
from typing import Optional

from ..config import get_settings
from ..treatment.context import with_note

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = (
    "You are the Move Better assistant for physiotherapists. Give concise, evidence-based clinical "
    "suggestions. You support the therapist's judgement and never replace it. If something needs "
    "urgent medical attention, say so clearly."
)


class AIUnavailable(Exception):
    pass


def is_enabled() -> bool:
    s = get_settings()
    return s.AI_ENABLED and bool(s.BEDROCK_MODEL_ID)


def _patient_context(patient_id: Optional[str], repo) -> str:
    if not patient_id:
        return ""
    patient = repo.get_patient(patient_id)
    if not patient:
        return ""
    lines = [f"Patient: {patient['full_name']}, gender {patient.get('gender') or 'n/a'}, DOB {patient.get('date_of_birth') or 'n/a'}"]
    if patient.get("medical_history"):
        lines.append(f"History: {patient['medical_history']}")
    assessment = repo.get_clinical("assessment", patient_id)
    if assessment:
        assessment = with_note(assessment)
        pain = assessment.get("pain_score")
        lines.append(
            f"Latest assessment (session {assessment['session_number']}): complaint {assessment.get('chief_complaint')}, "
            f"pain {'not recorded' if pain is None else f'{pain}/10'}, limitations {assessment.get('functional_limitations')}"
        )
    return "\n".join(lines)


def chat(message: str, patient_id: Optional[str] = None, repo=None) -> str:
    """`repo` is the caller's ClinicRepo, so patient context only ever comes from their own clinic."""
    if not is_enabled():
        raise AIUnavailable("The AI assistant is turned off. Set AI_ENABLED=true and BEDROCK_MODEL_ID to use it.")
    import boto3

    s = get_settings()
    context = _patient_context(patient_id, repo) if repo is not None else ""
    text = f"{context}\n\nQuestion: {message}" if context else message
    client = boto3.client("bedrock-runtime", region_name=s.AWS_REGION)
    resp = client.converse(
        modelId=s.BEDROCK_MODEL_ID,
        system=[{"text": SYSTEM_PROMPT}],
        messages=[{"role": "user", "content": [{"text": text}]}],
        inferenceConfig={"maxTokens": 800},
    )
    return "".join(part.get("text", "") for part in resp["output"]["message"]["content"])
