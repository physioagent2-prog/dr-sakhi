from fastapi import APIRouter, Depends, HTTPException, status

from ..schemas import ChatRequest, ChatResponse
from ..security import Context, require
from ..services import ai
from .patients import require_patient

router = APIRouter()


@router.post("/chat", response_model=ChatResponse)
def chat(body: ChatRequest, ctx: Context = Depends(require("assistant.chat"))):
    if body.patient_id:
        require_patient(ctx, body.patient_id)
    try:
        return {"reply": ai.chat(body.message, body.patient_id, ctx.repo)}
    except ai.AIUnavailable as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from None
