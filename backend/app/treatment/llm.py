"""Model calls for treatment planning: Claude on Amazon Bedrock (bedrock-runtime, Australian inference profile).

Cost guard, enforced here in code before every call (never left to the model):
* AI must be switched on (AI_ENABLED) or mocked (AI_MOCK).
* Per clinic per day: a cap on plan/session generations and on chat messages.
* Whole deployment per month: estimated spend (worst case for the call about to be made, priced a little
  above list) must stay under AI_MONTHLY_BUDGET_USD. Actual token usage is recorded after each call.
Counters live in the identity part of the table (Lambda role), like the existing rate limits.
"""

import json
import logging
import time
from datetime import datetime, timezone
from decimal import Decimal
from typing import Tuple, Type

from botocore.exceptions import ClientError
from pydantic import BaseModel, ValidationError

from .. import repository
from ..config import get_settings
from ..db import get_table

logger = logging.getLogger(__name__)


class AIError(Exception):
    def __init__(self, code: str, message: str, status: int = 503):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def enabled() -> bool:
    s = get_settings()
    return s.AI_MOCK or (s.AI_ENABLED and bool(s.TREATMENT_AI_MODEL))


# ----------------------------------------------------------------------------- usage and caps

_WINDOW = 2 * 24 * 3600  # the key already holds the day; the window only sets the counter's expiry


def _month() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def _day() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def cost(input_tokens: int, output_tokens: int) -> float:
    s = get_settings()
    return input_tokens / 1e6 * s.AI_PRICE_INPUT_PER_M + output_tokens / 1e6 * s.AI_PRICE_OUTPUT_PER_M


def usage_summary(clinic_id: str = "") -> dict:
    t = get_table()
    s = get_settings()
    item = t.get_item(Key={"PK": f"RATE#aiusage#{_month()}", "SK": "TOTAL"}).get("Item") or {}
    out = {
        "month": _month(),
        "estimated_usd": round(float(item.get("usd", 0)), 4),
        "budget_usd": s.AI_MONTHLY_BUDGET_USD,
        "calls": int(item.get("calls", 0)),
        "input_tokens": int(item.get("input_tokens", 0)),
        "output_tokens": int(item.get("output_tokens", 0)),
        "model": s.TREATMENT_AI_MODEL if not s.AI_MOCK else "mock",
    }
    if clinic_id:
        c = t.get_item(Key={"PK": f"RATE#aiusage#{_month()}", "SK": f"CLINIC#{clinic_id}"}).get("Item") or {}
        out["clinic_estimated_usd"] = round(float(c.get("usd", 0)), 4)
        out["clinic_calls"] = int(c.get("calls", 0))
        w = f"W#{int(time.time()) // _WINDOW}"
        d = t.get_item(Key={"PK": f"RATE#aigen#{clinic_id}#{_day()}", "SK": w}).get("Item") or {}
        ch = t.get_item(Key={"PK": f"RATE#aichat#{clinic_id}#{_day()}", "SK": w}).get("Item") or {}
        out["today"] = {"generations": int(d.get("hits", 0)), "generation_limit": s.AI_DAILY_GENERATIONS_PER_CLINIC,
                        "chats": int(ch.get("hits", 0)), "chat_limit": s.AI_DAILY_CHATS_PER_CLINIC}
    return out


def _check_budget(max_tokens: int, est_input: int) -> None:
    s = get_settings()
    spent = usage_summary()["estimated_usd"]
    worst = cost(est_input, max_tokens)
    if spent + worst > s.AI_MONTHLY_BUDGET_USD:
        raise AIError("ai_budget_reached",
                      f"The AI spending cap for this month (USD {s.AI_MONTHLY_BUDGET_USD:.2f}) has been reached "
                      f"(used about USD {spent:.2f}). AI features pause until next month; everything else still works.",
                      429)


def _take_daily(kind: str, clinic_id: str) -> None:
    s = get_settings()
    limit = s.AI_DAILY_GENERATIONS_PER_CLINIC if kind == "gen" else s.AI_DAILY_CHATS_PER_CLINIC
    key = f"ai{'gen' if kind == 'gen' else 'chat'}#{clinic_id}#{_day()}"
    if not repository.hit_rate_limit(key, limit, _WINDOW):
        what = "plan generations" if kind == "gen" else "AI chat messages"
        raise AIError("ai_daily_limit", f"Your clinic has used today's {limit} {what}. The limit resets at midnight UTC.", 429)


def _record(clinic_id: str, usage: dict) -> float:
    usd = cost(usage["input_tokens"], usage["output_tokens"])
    t = get_table()
    exp = int(time.time()) + 400 * 24 * 3600
    for sk in ("TOTAL", f"CLINIC#{clinic_id}"):
        t.update_item(
            Key={"PK": f"RATE#aiusage#{_month()}", "SK": sk},
            UpdateExpression="ADD usd :u, calls :one, input_tokens :i, output_tokens :o SET expires_at = :e",
            ExpressionAttributeValues={":u": Decimal(str(round(usd, 6))), ":one": 1, ":i": usage["input_tokens"],
                                       ":o": usage["output_tokens"], ":e": exp},
        )
    return usd


# ----------------------------------------------------------------------------- the call

_client = None
# Which request shape this deployment's Bedrock accepts, learnt on the first call (a 400 costs nothing):
# 0 = JSON output + effort, 1 = JSON output, 2 = forced tool call (schema-validated here).
_mode = 0


def _bedrock():
    """bedrock-runtime (InvokeModel) through the Anthropic SDK; in Sydney the model is reached through the
    Australia-only inference profile (au.anthropic.*), so patient data stays in Australia."""
    global _client
    if _client is None:
        from anthropic import AnthropicBedrock

        s = get_settings()
        _client = AnthropicBedrock(aws_region=s.BEDROCK_REGION or s.AWS_REGION, max_retries=2, timeout=170)
    return _client


def _invoke(kind: str, system: str, user: str, schema: Type[BaseModel], max_tokens: int):
    """Returns (parsed model, usage, stop_reason)."""
    import anthropic

    global _mode
    s = get_settings()
    base = {"model": s.TREATMENT_AI_MODEL, "max_tokens": max_tokens, "system": system,
            "messages": [{"role": "user", "content": user}]}
    while True:
        try:
            if _mode < 2:
                kw = {"output_config": {"effort": "low" if kind == "chat" else "medium"}} if _mode == 0 else {}
                msg = _bedrock().messages.parse(**base, **kw, output_format=schema)
                return msg.parsed_output, msg.usage, msg.stop_reason
            tool = {"name": "answer", "description": "Return the answer in this exact structure.",
                    "input_schema": schema.model_json_schema()}
            msg = _bedrock().messages.create(**base, tools=[tool], tool_choice={"type": "tool", "name": "answer"})
            block = next((b for b in msg.content if b.type == "tool_use"), None)
            parsed = schema.model_validate(block.input) if block is not None else None
            return parsed, msg.usage, msg.stop_reason
        except anthropic.BadRequestError as exc:
            text = str(exc).lower()
            if _mode < 2 and any(w in text for w in ("output_config", "effort", "format", "json_schema",
                                                     "extra inputs", "not permitted", "unsupported")):
                logger.warning("bedrock rejected request shape %s, trying the next: %s", _mode, exc)
                _mode += 1
                continue
            raise


def call(kind: str, clinic_id: str, system: str, user: str, schema: Type[BaseModel], max_tokens: int,
         mock=None) -> Tuple[BaseModel, dict]:
    """One structured call. `kind` is "gen" (plan/session) or "chat". Returns (parsed, usage)."""
    if not enabled():
        raise AIError("ai_disabled", "AI treatment planning is switched off on this server.", 503)
    s = get_settings()
    est_input = (len(system) + len(user)) // 3 + 1500  # chars->tokens, erring high, plus schema
    _check_budget(max_tokens, est_input)
    _take_daily(kind, clinic_id)
    started = time.time()
    if s.AI_MOCK:
        data = mock() if mock else {}
        parsed = schema.model_validate(data)
        usage = {"input_tokens": est_input, "output_tokens": len(json.dumps(data)) // 4, "model": "mock"}
    else:
        try:
            parsed, u, stop = _invoke(kind, system, user, schema, max_tokens)
        except Exception as exc:  # noqa: BLE001 (any SDK, auth or network failure -> one clear message)
            logger.exception("bedrock call failed")
            raise _friendly(exc) from None
        usage = {"input_tokens": u.input_tokens, "output_tokens": u.output_tokens, "model": s.TREATMENT_AI_MODEL}
        if stop == "refusal" or stop == "max_tokens" or parsed is None:
            _record(clinic_id, usage)  # still billed
            if stop == "refusal":
                raise AIError("ai_refused", "The AI declined this request. Rephrase it or plan this part manually.", 422)
            raise AIError("ai_incomplete", "The AI answer was cut off before it finished. Try again.", 502)
    usage["usd"] = round(_record(clinic_id, usage), 5)
    usage["seconds"] = round(time.time() - started, 1)
    logger.info("ai %s clinic=%s in=%s out=%s usd=%.5f %.1fs", kind, clinic_id, usage["input_tokens"],
                usage["output_tokens"], usage["usd"], usage["seconds"])
    return parsed, usage


def _friendly(exc: Exception) -> AIError:
    text = str(exc)
    low = text.lower()
    if isinstance(exc, ValidationError):
        return AIError("ai_invalid", "The AI answer did not match the plan format. Try again.", 502)
    if "accessdenied" in low or "not authorized" in low or "403" in low:
        return AIError("ai_access", "This server is not yet allowed to use the AI model (AWS access). "
                       "Ask the administrator to enable model access.", 503)
    if "throttl" in low or "429" in low or "rate" in low:
        return AIError("ai_busy", "The AI service is busy. Wait a minute and try again.", 503)
    if "timeout" in low or "timed out" in low:
        return AIError("ai_timeout", "The AI took too long to answer. Try again.", 504)
    if isinstance(exc, ClientError):
        return AIError("ai_error", "The AI service returned an error. Try again later.", 502)
    return AIError("ai_error", "The AI service could not be reached. Try again later.", 502)
