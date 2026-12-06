from fastapi import APIRouter, Depends, HTTPException, status

from ..schemas import ChatRequest, ChatResponse
from ..security import get_current_user
from ..services import ai

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.post("/chat", response_model=ChatResponse)
def chat(body: ChatRequest):
    try:
        return {"reply": ai.chat(body.message, body.patient_id)}
    except ai.AIUnavailable as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from None
