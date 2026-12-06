from fastapi import APIRouter, Depends, HTTPException, status

from ..repository import CLINICAL_ROLES
from ..schemas import ChatRequest, ChatResponse
from ..security import Context, require_roles
from ..services import ai

router = APIRouter()


@router.post("/chat", response_model=ChatResponse)
def chat(body: ChatRequest, ctx: Context = Depends(require_roles(*CLINICAL_ROLES))):
    try:
        return {"reply": ai.chat(body.message, body.patient_id, ctx.repo)}
    except ai.AIUnavailable as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from None
