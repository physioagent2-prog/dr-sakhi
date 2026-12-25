"""Model calls for treatment planning on Amazon Bedrock.

Two routes, picked from the model id:
* anthropic.* / au.anthropic.* -> the Anthropic SDK on bedrock-runtime (structured output).
* anything else (Amazon Nova, OpenAI gpt-oss, ...) -> the Bedrock Converse API with a forced tool call whose
  input schema is the answer schema; if the model refuses tool choice, plain JSON text. Either way the answer
  is validated here against the Pydantic schema, never trusted as is.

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
        "fallback_model": s.AI_FALLBACK_MODEL if not s.AI_MOCK else "",
        "free_fallback_model": ("groq:" + s.AI_GROQ_FALLBACK_MODEL)
        if s.AI_GROQ_FALLBACK_MODEL and s.GROQ_API_KEY and not s.AI_MOCK else "",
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
    free = str(usage.get("model", "")).startswith("groq:")  # Groq free plan: tokens counted, no charge
    usd = 0.0 if free else cost(usage["input_tokens"], usage["output_tokens"])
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

_clients: dict = {}
# Which request shape this deployment's Bedrock accepts, learnt on the first call (a 400 costs nothing):
# 0 = JSON output + effort, 1 = JSON output, 2 = forced tool call (schema-validated here).
_mode = 0


def _bedrock(region: str):
    """bedrock-runtime (InvokeModel) through the Anthropic SDK; in Sydney the model is reached through the
    Australia-only inference profile (au.anthropic.*), so patient data stays in Australia."""
    if region not in _clients:
        from anthropic import AnthropicBedrock

        _clients[region] = AnthropicBedrock(aws_region=region, max_retries=2, timeout=170)
    return _clients[region]


def _invoke(model: str, region: str, kind: str, system: str, user: str, schema: Type[BaseModel], max_tokens: int):
    """Returns (parsed model, usage, stop_reason)."""
    import anthropic

    global _mode
    base = {"model": model, "max_tokens": max_tokens, "system": system,
            "messages": [{"role": "user", "content": user}]}
    while True:
        try:
            if _mode < 2:
                kw = {"output_config": {"effort": "low" if kind == "chat" else "medium"}} if _mode == 0 else {}
                msg = _bedrock(region).messages.parse(**base, **kw, output_format=schema)
                return msg.parsed_output, msg.usage, msg.stop_reason
            tool = {"name": "answer", "description": "Return the answer in this exact structure.",
                    "input_schema": schema.model_json_schema()}
            msg = _bedrock(region).messages.create(**base, tools=[tool], tool_choice={"type": "tool", "name": "answer"})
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
        except ValidationError as exc:
            if kind != "chat":
                raise           # a whole plan is long: asking again is left to the doctor
            logger.warning("ai answer failed validation: %s", str(exc)[:500])
            return None, _Usage((len(system) + len(user)) // 3, 150), "invalid"     # the SDK gives no usage here: estimated


def _inline_refs(schema: dict) -> dict:
    """Pydantic puts nested models under $defs/$ref; several Bedrock models want a flat JSON schema."""
    defs = schema.get("$defs", {})

    def walk(node, depth=0):
        if isinstance(node, dict):
            if "$ref" in node and depth < 12:
                return walk(defs[node["$ref"].split("/")[-1]], depth + 1)
            return {k: walk(v, depth) for k, v in node.items() if k not in ("$defs", "title")}
        if isinstance(node, list):
            return [walk(v, depth) for v in node]
        return node

    return walk(schema)


_runtimes: dict = {}
# Converse tool choice this model accepts, learnt on the first call: 0 = forced tool, 1 = any tool, 2 = JSON text.
_conv_mode = 0


def _converse_client(region: str):
    if region not in _runtimes:
        import boto3
        from botocore.config import Config

        _runtimes[region] = boto3.client("bedrock-runtime", region_name=region, config=Config(
            read_timeout=170, connect_timeout=10, retries={"max_attempts": 2}))
    return _runtimes[region]


def _extract_json(text: str):
    text = (text or "").strip()
    if "```" in text:
        parts = text.split("```")
        for part in parts[1::2]:
            part = part.split("\n", 1)[1] if part.lower().startswith("json") else part
            try:
                return json.loads(part)
            except ValueError:
                continue
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        return json.loads(text[start:end + 1])
    except ValueError:
        return None


class _Usage:
    def __init__(self, i, o):
        self.input_tokens, self.output_tokens = i, o


def _invoke_converse(model: str, region: str, kind: str, system: str, user: str, schema: Type[BaseModel],
                     max_tokens: int):
    global _conv_mode
    s = get_settings()
    flat = _inline_refs(schema.model_json_schema())
    if s.AI_MAX_OUTPUT_TOKENS:
        max_tokens = min(max_tokens, s.AI_MAX_OUTPUT_TOKENS)
    while True:
        sys_text = system
        req = {"modelId": model, "messages": [{"role": "user", "content": [{"text": user}]}],
               "inferenceConfig": {"maxTokens": max_tokens, "temperature": 0.3}}
        if _conv_mode < 2:
            choice = {"tool": {"name": "answer"}} if _conv_mode == 0 else {"any": {}}
            req["toolConfig"] = {"tools": [{"toolSpec": {
                "name": "answer", "description": "Return the complete answer in exactly this structure.",
                "inputSchema": {"json": flat}}}], "toolChoice": choice}
            sys_text += "\n\nReturn your whole answer by calling the tool `answer` once, with every required field."
        else:
            sys_text += ("\n\nReturn ONLY one JSON object (no prose, no code fences) that matches this JSON schema "
                         "exactly, with every required field:\n" + json.dumps(flat, separators=(",", ":")))
        req["system"] = [{"text": sys_text}]
        try:
            resp = _converse_client(region).converse(**req)
        except ClientError as exc:
            text = str(exc).lower()
            if exc.response.get("Error", {}).get("Code") == "ValidationException" and _conv_mode < 2 and \
                    any(w in text for w in ("tool", "toolchoice", "tool_choice", "not support")):
                logger.warning("converse rejected tool mode %s, trying the next: %s", _conv_mode, exc)
                _conv_mode += 1
                continue
            raise
        u = resp.get("usage", {})
        usage = _Usage(int(u.get("inputTokens", 0)), int(u.get("outputTokens", 0)))
        stop = resp.get("stopReason", "")
        data = None
        texts = []
        for block in resp.get("output", {}).get("message", {}).get("content", []):
            if "toolUse" in block and data is None:
                data = block["toolUse"].get("input")
                if isinstance(data, str):
                    data = _extract_json(data)
            elif "text" in block:
                texts.append(block["text"])
        if data is None and texts:
            data = _extract_json("\n".join(texts))
        if isinstance(data, dict) and len(data) == 1 and isinstance(next(iter(data.values())), dict) \
                and next(iter(data)) not in schema.model_fields:
            data = next(iter(data.values()))  # some models wrap the answer one level deep
        stop = {"max_tokens": "max_tokens", "content_filtered": "refusal", "guardrail_intervened": "refusal"}.get(stop, stop)
        try:
            parsed = schema.model_validate(data) if data is not None else None
        except ValidationError as exc:
            logger.warning("ai answer failed validation: %s", str(exc)[:500])
            parsed, stop = None, (stop if stop == "max_tokens" else "invalid")
        return parsed, usage, stop


def _groq_wait(exc, detail: str):
    """Seconds Groq asks us to wait, from the retry-after header or the message ("try again in 10.26s")."""
    import re

    hdr = exc.headers.get("retry-after") if getattr(exc, "headers", None) else None
    try:
        if hdr:
            return float(hdr)
    except ValueError:
        pass
    m = re.search(r"try again in (?:(\d+)m)?([\d.]+)s", detail)
    return (int(m.group(1) or 0) * 60 + float(m.group(2))) if m else None


def _groq_raise(code: int, detail: str):
    if code in (429, 413):
        raise RuntimeError(f"rate limited by Groq ({code}): {detail}")
    if code in (401, 403):
        raise RuntimeError(f"access denied by Groq: {detail}")
    raise RuntimeError(f"Groq error {code}: {detail}")


def _invoke_groq(model: str, region: str, kind: str, system: str, user: str, schema: Type[BaseModel],
                 max_tokens: int):
    """Groq's free plan (OpenAI-compatible), already used here for voice notes. Last resort when Bedrock refuses
    every model. Free-plan requests are limited to about 8,000 tokens a minute (prompt + max_tokens), so the
    answer budget is trimmed to fit."""
    import urllib.error
    import urllib.request

    s = get_settings()
    flat = _inline_refs(schema.model_json_schema())
    sys_text = (system + "\n\nReturn ONLY one JSON object that matches this JSON schema exactly, with every required "
                "field. Keep wording concise.\n" + json.dumps(flat, separators=(",", ":")))
    est_in = (len(sys_text) + len(user)) // 3
    budget = max(1500, min(max_tokens, s.AI_GROQ_TPM - est_in - 200))
    body = {"model": model, "temperature": 0.3, "max_completion_tokens": budget,
            "messages": [{"role": "system", "content": sys_text}, {"role": "user", "content": user}],
            "response_format": {"type": "json_object"}}
    if "gpt-oss" in model:
        body["reasoning_effort"] = "low"
    req = urllib.request.Request(f"{s.GROQ_BASE_URL.rstrip('/')}/chat/completions", method="POST",
                                 data=json.dumps(body).encode(), headers={
                                     "Authorization": f"Bearer {s.GROQ_API_KEY}", "Content-Type": "application/json",
                                     "User-Agent": "drsakhi-api"})
    for attempt in (0, 1):
        try:
            with urllib.request.urlopen(req, timeout=170) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:400]
            wait = _groq_wait(exc, detail)
            if exc.code == 429 and attempt == 0 and wait is not None and wait <= 60:
                logger.info("groq per-minute limit, waiting %.1fs then retrying once", wait)
                time.sleep(wait + 0.5)  # the free plan frees tokens within the minute
                continue
            _groq_raise(exc.code, detail)
    u = data.get("usage") or {}
    usage = _Usage(int(u.get("prompt_tokens", 0)), int(u.get("completion_tokens", 0)))
    choice = (data.get("choices") or [{}])[0]
    stop = {"length": "max_tokens", "content_filter": "refusal"}.get(choice.get("finish_reason"), "end_turn")
    parsed = None
    found = _extract_json((choice.get("message") or {}).get("content") or "")
    if isinstance(found, dict) and len(found) == 1 and isinstance(next(iter(found.values())), dict) \
            and next(iter(found)) not in schema.model_fields:
        found = next(iter(found.values()))
    try:
        parsed = schema.model_validate(found) if found is not None else None
    except ValidationError as exc:
        logger.warning("groq answer failed validation: %s", str(exc)[:500])
        stop = stop if stop == "max_tokens" else "invalid"
    return parsed, usage, stop


def _anthropic_model(model: str) -> bool:
    return "anthropic." in model


# The main model can be unusable for reasons the app cannot fix (a new AWS account still being verified, model
# access not granted yet). Such refusals cost nothing; the fallback model is then used, and the main model is
# tried again after a while so it takes over by itself once access arrives.
_blocked: dict = {}
_BLOCK_SECONDS = 600


def _access_problem(exc: Exception) -> bool:
    low = str(exc).lower()
    return any(w in low for w in ("operation not allowed", "being verified", "accessdenied", "access denied",
                                  "not authorized", "don't have access", "do not have access",
                                  "model identifier is invalid", "use case", "use-case"))


def _routes():
    """Models to try, in order: main, Bedrock fallback, Groq (free plan) fallback."""
    s = get_settings()
    out = [(s.TREATMENT_AI_MODEL, s.BEDROCK_REGION or s.AWS_REGION)]
    if s.AI_FALLBACK_MODEL:
        out.append((s.AI_FALLBACK_MODEL, s.AI_FALLBACK_REGION or s.BEDROCK_REGION or s.AWS_REGION))
    if s.AI_GROQ_FALLBACK_MODEL and s.GROQ_API_KEY:
        out.append(("groq:" + s.AI_GROQ_FALLBACK_MODEL, "groq"))
    return out


def _invoke_any(kind, system, user, schema, max_tokens):
    """Returns (parsed, usage, stop, model). Routes refused for access reasons are skipped for a while."""
    order = _routes()
    now = time.time()
    usable = [r for r in order[:-1] if _blocked.get(r, 0) <= now] + order[-1:]
    for i, (model, region) in enumerate(usable):
        if model.startswith("groq:"):
            fn, model_id = _invoke_groq, model[5:]
        else:
            fn, model_id = (_invoke if _anthropic_model(model) else _invoke_converse), model
        try:
            parsed, u, stop = fn(model_id, region, kind, system, user, schema, max_tokens)
            return parsed, u, stop, model
        except Exception as exc:  # noqa: BLE001
            if i + 1 < len(usable) and _access_problem(exc):
                logger.warning("ai model %s in %s not usable (%s); trying %s", model, region, exc, usable[i + 1][0])
                _blocked[(model, region)] = time.time() + _BLOCK_SECONDS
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
            parsed, u, stop, model = _invoke_any(kind, system, user, schema, max_tokens)
            if stop == "invalid":  # cheap models slip now and then: bill the miss, then one retry
                _record(clinic_id, {"input_tokens": u.input_tokens, "output_tokens": u.output_tokens, "model": model})
                _check_budget(max_tokens, est_input)
                parsed, u, stop, model = _invoke_any(kind, system, user, schema, max_tokens)
        except Exception as exc:  # noqa: BLE001 (any SDK, auth or network failure -> one clear message)
            logger.exception("bedrock call failed")
            raise _friendly(exc) from None
        usage = {"input_tokens": u.input_tokens, "output_tokens": u.output_tokens, "model": model}
        if stop == "refusal" or stop == "max_tokens" or parsed is None:
            _record(clinic_id, usage)  # still billed
            if stop == "refusal":
                raise AIError("ai_refused", "The AI declined this request. Rephrase it or plan this part manually.", 422)
            if stop == "invalid":
                raise AIError("ai_invalid", "The AI answer did not match the plan format. Try again.", 502)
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
    if _access_problem(exc) or "403" in low:
        return AIError("ai_access", "This server is not yet allowed to use the AI model (AWS access). "
                       "Ask the administrator to enable model access.", 503)
    if "throttl" in low or "429" in low or "rate" in low:
        return AIError("ai_busy", "The AI service is busy. Wait a minute and try again.", 503)
    if "timeout" in low or "timed out" in low:
        return AIError("ai_timeout", "The AI took too long to answer. Try again.", 504)
    if isinstance(exc, ClientError):
        return AIError("ai_error", "The AI service returned an error. Try again later.", 502)
    return AIError("ai_error", "The AI service could not be reached. Try again later.", 502)
