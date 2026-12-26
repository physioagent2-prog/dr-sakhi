"""Orchestration of the treatment-planning agents, and the deterministic checks every plan must pass.

Agents (see context.py for the deterministic ones):
  Patient Context, Clinic Resource                    -> context.py (code, no model)
  Clinical Reasoning + Treatment Planning             -> one model call (PlanAI)
  Clinical Safety                                     -> context.flags() before, check_* here after (code)
  Treatment Assistant (chat)                          -> model call (ChatAI); proposals applied only on approval
  Report Generation                                   -> build_document() here (code, from the approved version)
"""

import copy
import re
from typing import List, Optional, Tuple

from ..config import get_settings
from . import context as cx
from . import llm, prompts
from .models import ChatAI, Exercise, PlanAI, PlanContent, StoredExercise

MAX = {"sets": 6, "reps": 30, "hold": 120}


# ============================================================================ Clinical Safety Agent (after)

def _int_in(text: str) -> List[int]:
    return [int(x) for x in re.findall(r"\d+", text or "")]


def check_exercise(e: dict, resources: dict, high_pain: bool) -> List[str]:
    out = []
    setting = e.get("setting") or "clinic"
    for item in e.get("equipment") or []:
        if setting in ("home", "both") and not cx.equipment_available(item, resources, "home") \
                and not cx.equipment_available(item, resources, "clinic"):
            out.append(f"Equipment not available: {item}")
        elif setting == "clinic" and not cx.equipment_available(item, resources, "clinic"):
            out.append(f"Equipment not available at this clinic: {item}")
        elif setting == "home" and not cx.equipment_available(item, resources, "home"):
            out.append(f"Home exercise needs clinic equipment ({item}): check the patient has it")
    sets = int(e.get("sets") or 0)
    if sets > MAX["sets"]:
        out.append(f"{sets} sets is above the safe ceiling ({MAX['sets']})")
    reps = _int_in(str(e.get("reps") or ""))
    if reps and max(reps) > MAX["reps"]:
        out.append(f"{max(reps)} repetitions is above the safe ceiling ({MAX['reps']})")
    if not e.get("steps"):
        out.append("No execution steps")
    if high_pain and any(w in f"{e.get('intensity', '')} {e.get('name', '')}".lower()
                         for w in ("plyometric", "jump", "high intensity", "heavy", "sprint", "rpe 7", "rpe 8")):
        out.append("High-intensity exercise while pain is 8/10 or more")
    return out


def check_plan(content: dict, resources: dict, fl: dict) -> Tuple[dict, List[str]]:
    """Flags each exercise in place and returns (content, notes for the doctor)."""
    issues = []
    ids = set()
    for e in content.get("exercises", []):
        if e.get("id") in ids:
            e["id"] = f"{e['id']}b"
        ids.add(e["id"])
        e["flags"] = check_exercise(e, resources, fl.get("high_pain", False))
        if e["flags"] and e.get("review") != "rejected":
            issues.append(f"{e.get('name')}: " + "; ".join(e["flags"]))
    for ph in content.get("phases", []):
        ph["exercise_ids"] = [i for i in ph.get("exercise_ids", []) if i in ids]
    hp = content.get("home_programme") or {}
    hp["exercise_ids"] = [i for i in hp.get("exercise_ids", []) if i in ids]
    return content, issues


def fit_sessions(strategy: dict) -> dict:
    """Duration, visits per week and the total always agree: 4 weeks x 2 = 8."""
    weeks, per_week = min(max(int(strategy["duration_weeks"]), 1), 52), min(max(int(strategy["sessions_per_week"]), 1), 7)
    strategy.update({"duration_weeks": weeks, "sessions_per_week": per_week, "estimated_sessions": weeks * per_week})
    return strategy


# ============================================================================ shaping model output

def _stored(e: dict, source="ai") -> dict:
    return StoredExercise.model_validate({**e, "review": "pending", "source": source, "flags": []}).model_dump()


def plan_content_from_ai(ai: PlanAI) -> dict:
    return PlanContent(clinical_reasoning=ai.clinical_reasoning, strategy=ai.strategy, phases=ai.phases,
                       exercises=[_stored(e.model_dump()) for e in ai.exercises], home_programme=ai.home_programme,
                       safety=ai.safety, missing_information=ai.missing_information,
                       evidence_notes=ai.evidence_notes).model_dump()


# ============================================================================ model-backed agents

def generate_plan(clinic_id: str, ctx: dict, resources: dict, fl: dict, instructions: str, ack: bool, history: List[dict]):
    ai_ctx = cx.for_ai(ctx, resources, fl)
    name = ctx["patient"].get("full_name", "")
    wanted = wanted_numbers(history)
    parsed, usage = llm.call("gen", clinic_id, prompts.SYSTEM,
                             prompts.plan_request(ai_ctx, cx.anonymous(instructions, name), ack,
                                                  cx.anonymous(_said(history), name), wanted),
                             PlanAI, get_settings().AI_MAX_TOKENS_PLAN, mock=lambda: mock_plan(ai_ctx, instructions))
    content = plan_content_from_ai(parsed)
    content["strategy"].update(wanted)
    fit_sessions(content["strategy"])
    # Gaps in the record that the model may have missed are always listed too
    for m in fl["missing"]:
        if m not in content["missing_information"]:
            content["missing_information"].append(m)
    content, issues = check_plan(content, resources, fl)
    return content, issues, usage


def _said(history: List[dict]) -> List[dict]:
    return [{"role": m["role"], "text": m["text"]} for m in history if m.get("kind") != "plan_ready"]


def wanted_numbers(history: List[dict]) -> dict:
    """The weeks and sessions a week the doctor asked for in the chat; the last word counts."""
    wanted = {}
    for m in history:
        wanted.update(m.get("wanted") or {})
    return wanted


def strategy_line(content: dict) -> str:
    s = content["strategy"]
    say = lambda n, word: f"{n} {word}{'' if n == 1 else 's'}"  # noqa: E731
    return (f"{say(s['duration_weeks'], 'week')}, {say(s['sessions_per_week'], 'session')} per week, "
            f"{say(s['estimated_sessions'], 'session')} in total")


# What the doctor writes when they want to go on. The model decides too; this only makes sure they are never held up.
GO_ON = re.compile(r"\b(proceed|go ahead|skip|not (required|needed|necessary)|no need|don'?t (need|consider)|"
                   r"(generate|make|create|start)( the| a| this)?( treatment)? plan|nothing (else|more)|that'?s all)\b", re.I)
AGAIN = re.compile(r"\b(re-?generate|re-?create|re-?make|(generate|make|create|build)\b.{0,40}\b(again|fresh|new)|"
                   r"(new|fresh) (treatment )?plan|start over)\b", re.I)


# A message that only says "start": the plan is made at once, without asking the model or for another tap.
START = re.compile(r"^((ok(ay)?|yes|yeah|sure|fine|great|good|perfect|please|now|so|all ?right|then|ready)\b[\s,.!]*)*"
                   r"((we|you|i) (can|want to|should) |let'?s |let us )?(now |please )?"
                   r"(start|begin|proceed|go ahead|go on|continue|(re-?)?(generate|create|make))\b"
                   r"([\s,]+(now|please|it|with|without|that|this|them|the|a|to|and|again|treatment|plan|process|start(ing)?|"
                   r"(re-?)?(creat|mak|generat)(e|ing)|for( [\w.'-]+){1,5}))*[\s.!]*$", re.I)
YES = re.compile(r"^(ok(ay)?|yes|yeah|sure|fine|great|good|perfect|done|ready|please|all ?right)"
                 r"([\s,]+(ok(ay)?|please|sure|good|do it))*[\s.!]*$", re.I)


# The same in Hindi, Gujarati and Marathi, for the usual words. Other ways to say it are understood by the model.
_IN = r"(chalo|chala|haa?n?|ho|hoy|ji|ok(ay)?|theek|thik|hai|che|ahe|barabar|barobar|saru|bas|ab|have|ata|aata|tame|aap|tumhi|" \
      r"treatment plan( no| ka| ko)?|plan( no| ka| ko)?|treatment|aa|ye|te|हाँ|हां|हा|हो|जी|चलो|चला|ठीक|है|आहे|अब|आता|प्लान|प्लॅन|"\
      r"ट्रीटमेंट|का|को|હા|જી|ચાલો|ઠીક|બરાબર|સારું|છે|હવે|પ્લાન|" \
      r"ટ્રીટમેન્ટ)"
_GO = r"(shuru|sharu|suru|chalu|banao|banavo|banaavo|banavi|bana|banva|banwa|tayar|taiyar|aage|aagal|agal|pudhe|शुरू|शुरु|सुरू|चालू|" \
      r"बनाओ|बना|बनाइए|बनवा|तैयार|तयार|आगे|पुढे|શરૂ|ચાલુ|બનાવો|બનાવી|તૈયાર|આગળ)"
_DO = r"(karo|kar|kariye|karie|kariya|karu|kara|kari|na|do|de|dya|dyo|ja|jao|jaa|badho|badhao|vadho|vadharo|करो|कर|करें|कीजिए|करा|करू|" \
      r"दो|दीजिए|द्या|दे|जा|जाओ|बढ़ो|बढ़ाओ|કરો|કરી|કરીએ|દો|આપો|વધો)"
LOCAL_START = re.compile(rf"^({_IN}[\s,.!]+)*{_GO}([\s,]+{_DO})*[\s.!।]*$", re.I)
LOCAL_YES = re.compile(r"^((haa?n?|ho|hoy|ji|theek( hai)?|thik( che| ahe| hai)?|barabar( che)?|barobar( ahe)?|saru|chalo|chala|"
                       r"हाँ|हां|हा|हो|जी|ठीक( है| आहे)?|चलो|चला|હા|જી|ઠીક( છે)?|બરાબર( છે)?|સારું|ચાલો)([\s,.!।]+|$))+$", re.I)


def wants_start(message: str, asked: str) -> bool:
    """`asked` is the kind of the assistant's last message: a plain "yes" starts only after "We can start"."""
    text = message.strip()
    return bool(START.match(text) or LOCAL_START.match(text) or asked == "ready" and (YES.match(text) or LOCAL_YES.match(text)))


def chat(clinic_id: str, ctx: dict, resources: dict, fl: dict, instructions: str, plan: Optional[dict], approved: bool,
         history: List[dict], message: str) -> Tuple[ChatAI, dict]:
    ai_ctx = cx.for_ai(ctx, resources, fl)
    name = ctx["patient"].get("full_name", "")
    ans, usage = llm.call("chat", clinic_id, prompts.SYSTEM,
                          prompts.chat_request(ai_ctx, cx.anonymous(instructions, name), plan or {}, approved,
                                               cx.anonymous(_said(history), name), cx.anonymous(message, name)),
                          ChatAI, get_settings().AI_MAX_TOKENS_CHAT, mock=lambda: mock_chat(plan, fl, message, history))
    # "Make the plan" as the very first message still gets a look at what is missing
    if (AGAIN if plan else GO_ON).search(message) and (plan or any(m["role"] == "assistant" for m in history)):
        if not ans.ready:
            ans.reply = ""          # it was still asking
        ans.ready = True
    ans.duration_weeks, ans.sessions_per_week = max(0, min(ans.duration_weeks, 52)), max(0, min(ans.sessions_per_week, 7))
    now = (plan or {}).get("strategy") or {}
    if plan and (ans.duration_weeks or now["duration_weeks"], ans.sessions_per_week or now["sessions_per_week"]) != \
            (now["duration_weeks"], now["sessions_per_week"]):
        ans.ready = True            # other numbers need other phases: the plan is made again, not only its first line
    if ans.ready:
        ans.proposal_summary, ans.changes = "", []
    elif ans.questions:
        ans.reply = "\n".join([ans.reply.strip(), *(f"- {q}" for q in ans.questions if q not in ans.reply)]).strip()
    return ans, usage


def first_message(fl: dict) -> str:
    """Without the model (switched off, or its free limit is used up): the gaps the record itself shows."""
    gaps = [*fl["conflicts"], *fl["missing"]][:4]
    if not gaps:
        return ""
    return "These are not in the record. Add what matters, or proceed without:\n" + "\n".join(f"- {g}" for g in gaps)


TEXT_FIELDS = {"summary": ("strategy", "summary"), "home_instructions": ("home_programme", "instructions"),
               "home_frequency": ("home_programme", "frequency"), "home_duration": ("home_programme", "duration"),
               "doctor_notes": ("", "doctor_notes")}
LIST_FIELDS = {**{k: ("strategy", k) for k in ("primary_goals", "key_priorities", "short_term_goals", "long_term_goals")},
               "home_precautions": ("home_programme", "precautions"),
               "precautions": ("safety", "precautions"), "warning_signs": ("safety", "warning_signs")}


def apply_changes(content: dict, changes: List[dict], resources: dict, fl: dict) -> Tuple[dict, List[str], List[str]]:
    """Applies a change of the assistant, after the doctor approved it, to a copy of the plan (never in place).
    Returns (content, what changed, issues)."""
    c = copy.deepcopy(content)
    ex = {e["id"]: e for e in c.get("exercises", [])}
    applied = []
    for ch in changes:
        op, eid, name, text = ch.get("op"), ch.get("exercise_id"), ch.get("field"), (ch.get("text") or "").strip()
        if op == "update_exercise" and eid in ex:
            e = ex[eid]
            for k in ("sets", "reps", "hold_or_duration", "intensity"):
                if ch.get(k):
                    e[k] = ch[k]
            if ch.get("instructions"):
                e["steps"] = ch["instructions"]
            e["source"], e["review"] = "chat", "pending"
            applied.append(f"Updated {e['name']}")
        elif op == "add_exercise" and ch.get("exercise"):
            e = _stored(Exercise.model_validate(ch["exercise"]).model_dump(), "chat")
            while e["id"] in ex:
                e["id"] += "c"
            c["exercises"].append(e)
            ex[e["id"]] = e
            phase = next((p for p in c.get("phases", []) if p.get("number") == e["phase"]), None)
            if phase:
                phase["exercise_ids"] = [*phase.get("exercise_ids", []), e["id"]]
            if e["setting"] in ("home", "both"):
                c["home_programme"]["exercise_ids"] = [*c["home_programme"].get("exercise_ids", []), e["id"]]
            applied.append(f"Added {e['name']}")
        elif op == "remove_exercise" and eid in ex:
            c["exercises"] = [e for e in c["exercises"] if e["id"] != eid]
            applied.append(f"Removed {ex.pop(eid)['name']}")
        elif op == "set_text" and text and name in ("duration_weeks", "sessions_per_week"):
            number = _int_in(text)
            if number:
                c["strategy"] = fit_sessions({**c["strategy"], name: number[0]})
                applied.append(f"{c['strategy']['duration_weeks']} weeks, {c['strategy']['estimated_sessions']} sessions")
        elif op == "set_text" and text and name in (*TEXT_FIELDS, *LIST_FIELDS):
            part, key = TEXT_FIELDS.get(name) or LIST_FIELDS[name]
            (c[part] if part else c)[key] = text if name in TEXT_FIELDS else \
                [x.strip("-• ").strip() for x in text.splitlines() if x.strip("-• ").strip()]
            applied.append("Updated " + name.replace("_", " "))
    c, issues = check_plan(c, resources, fl)
    return c, applied, issues


# ============================================================================ Report Generation Agent

FOOTER = "Prepared and approved by your physiotherapist. Stop and contact the clinic if any warning sign appears."


def build_document(patient: dict, resources: dict, approved: dict, assessment: Optional[dict],
                   doctor: dict) -> dict:
    """Patient-friendly document from the APPROVED plan version only. Editable afterwards."""
    c = approved["content"]
    st = c.get("strategy") or {}
    ex = [e for e in c.get("exercises", []) if e.get("review") != "rejected"]

    def ex_row(e):
        dose = ", ".join(x for x in [f"{e.get('sets')} sets" if e.get("sets") else "",
                                      f"{e.get('reps')} reps" if e.get("reps") else "",
                                      e.get("hold_or_duration") or ""] if x)
        return {"name": e.get("name", ""), "setting": e.get("setting", ""), "purpose": e.get("purpose", ""),
                "how": e.get("steps", []), "dose": dose, "frequency": e.get("frequency", ""),
                "rest": e.get("rest", ""), "equipment": ", ".join(e.get("equipment") or []) or "None",
                "precautions": e.get("precautions", ""), "easier": e.get("easier", ""), "harder": e.get("harder", "")}

    home_ids = set((c.get("home_programme") or {}).get("exercise_ids", []))
    a = assessment or {}
    return {
        "based_on_version": approved["no"],
        "clinic": {"name": resources.get("name") or "Physiotherapy clinic", **resources.get("contact", {})},
        "patient": {"name": patient.get("full_name", ""), "age": cx.patient_age(patient),
                    "gender": patient.get("gender", ""), "patient_id": (patient.get("id") or "")[:8].upper(),
                    "phone": patient.get("phone", "")},
        "dates": {"assessment": (a.get("updated_at") or a.get("created_at") or "")[:10],
                  "plan": (approved.get("created_at") or "")[:10]},
        "summary": " ".join(x for x in [st.get("summary", "")] if x),
        "findings": (c.get("clinical_reasoning") or {}).get("key_findings", []),
        "goals": {"short_term": st.get("short_term_goals", []), "long_term": st.get("long_term_goals", [])},
        "schedule": {"duration_weeks": st.get("duration_weeks"), "sessions_per_week": st.get("sessions_per_week"),
                     "estimated_sessions": st.get("estimated_sessions"),
                     "session_minutes": resources.get("session_minutes")},
        "outcome_measures": st.get("outcome_measures", []),
        "phases": [{"name": f"Phase {p.get('number')}: {p.get('name')}", "weeks": p.get("weeks", ""),
                    "goals": p.get("goals", []), "focus": p.get("focus", ""),
                    "move_on_when": p.get("progression_criteria", [])} for p in c.get("phases", [])],
        "clinic_exercises": [ex_row(e) for e in ex if e.get("setting") in ("clinic", "both")],
        "home_programme": {
            "exercises": [ex_row(e) for e in ex if e["id"] in home_ids or e.get("setting") == "home"],
            "instructions": (c.get("home_programme") or {}).get("instructions", ""),
            "frequency": (c.get("home_programme") or {}).get("frequency", ""),
            "duration": (c.get("home_programme") or {}).get("duration", ""),
            "precautions": (c.get("home_programme") or {}).get("precautions", []),
        },
        "safety": {"warning_signs": (c.get("safety") or {}).get("warning_signs", []),
                   "precautions": (c.get("safety") or {}).get("precautions", []),
                   "fall_prevention": (c.get("safety") or {}).get("fall_prevention", []),
                   "pain_monitoring": (c.get("safety") or {}).get("pain_monitoring", "")},
        "doctor": {"name": doctor.get("full_name", ""), "credentials": doctor.get("credentials", ""),
                   "registration": doctor.get("registration", "")},
        "footer": FOOTER,
    }


# ============================================================================ mocks (AI_MOCK=true: tests, local)

def _mock_ex(i, name, setting, equipment, phase=1):
    return {"id": f"ex{i}", "name": name, "purpose": f"Mock purpose for {name}", "targets": "Mock targets",
            "setting": setting, "phase": phase, "starting_position": "Sitting", "steps": ["Step one", "Step two"],
            "sets": 2, "reps": "10", "hold_or_duration": "", "rest": "30 s", "frequency": "Daily",
            "intensity": "Pain no more than 3/10", "progression": "Add a set", "equipment": equipment,
            "precautions": "Stop if sharp pain", "easier": "Smaller range", "harder": "Slower tempo",
            "rationale": "Matches the recorded limitation"}


def mock_plan(ai_ctx: dict, instructions: str = "") -> dict:
    """A small plan that depends on the patient, like the real one: a worse pain score needs longer, and "avoid sit to stand"
    keeps that exercise out."""
    eq = [e for e in ai_ctx["clinic"]["equipment"] if not e.startswith("NONE")]
    exs = [_mock_ex(1, "Sit to stand", "both", ["Chair"]), _mock_ex(2, "Bridging", "home", ["None"])]
    if eq:
        exs.append(_mock_ex(3, f"Exercise using {eq[0]}", "clinic", [eq[0]], 2))
    exs = [e for e in exs if f"avoid {e['name'].lower()}" not in instructions.lower()]
    ids = [e["id"] for e in exs]
    pain = ai_ctx["assessment"]["pain_score"]
    weeks = 7 if isinstance(pain, int) and pain > 6 else 4
    return {
        "clinical_reasoning": {"key_findings": [ai_ctx["assessment"]["chief_complaint"]], "problem_list": ["Pain"],
                               "considerations": [f"Age {ai_ctx['patient']['age']}"]},
        "strategy": {"summary": "Calm the pain first, then build strength.", "primary_goals": ["Reduce pain", "Climb stairs"],
                     "key_priorities": ["Load the knee gradually"], "short_term_goals": ["Pain < 4/10"],
                     "long_term_goals": ["Return to work"], "duration_weeks": weeks, "sessions_per_week": 2,
                     "estimated_sessions": 99, "duration_reason": f"Pain {pain}/10 with limited movement.",
                     "outcome_measures": ["NPRS"], "progression_criteria": ["Pain < 3/10"],
                     "modification_criteria": ["Pain rise > 2 points"], "discharge_criteria": ["Goals met"]},
        "phases": [{"number": 1, "name": "Symptom management", "weeks": "Weeks 1-2", "goals": ["Calm pain"],
                    "focus": "Gentle", "progression_criteria": ["Pain < 4/10"], "exercise_ids": ids[:2]},
                   {"number": 2, "name": "Strength", "weeks": f"Weeks 3-{weeks}", "goals": ["Strength"], "focus": "Load",
                    "progression_criteria": ["Full ROM"], "exercise_ids": ids[2:]}],
        "exercises": exs,
        "home_programme": {"exercise_ids": [e["id"] for e in exs if e["setting"] != "clinic"], "instructions": "Do daily",
                           "frequency": "Once daily", "duration": "15 min", "precautions": ["Stop if pain > 5/10"]},
        "safety": {"precautions": ["Monitor pain"], "warning_signs": ["Numbness"], "fall_prevention": ["Use support"],
                   "pain_monitoring": "0-10 scale before and after", "contraindications": [], "education": ["Posture"]},
        "missing_information": [],
        "evidence_notes": ["Mock evidence note"],
    }


def mock_chat(plan: Optional[dict], fl: dict, message: str, history: List[dict]) -> dict:
    number = lambda word: int((re.search(rf"(\d+) {word}", message) or [0, 0])[1])  # noqa: E731
    answer = {"reply": f"Mock answer to: {message}", "ready": False, "proposal_summary": "", "changes": [],
              "duration_weeks": number("week"), "sessions_per_week": number("session")}
    if not plan:
        if not any(m["role"] == "assistant" for m in history) and fl["missing"]:
            return {**answer, "reply": "Please provide the following information:",
                    "questions": [f"{fl['missing'][0]} is not recorded. It decides how hard we can start. Can you add it?"]}
        return {**answer, "reply": "I will respect your instructions.", "ready": True}
    same = {"sets": 0, "reps": "", "hold_or_duration": "", "intensity": "", "instructions": [], "exercise": None, "field": "",
            "text": "", "reason": "Doctor asked"}
    ex = plan.get("exercises", [])
    if "reduce" in message.lower() and ex:
        return {**answer, "reply": f"I suggest 1 set of {ex[0]['name']}.", "proposal_summary": f"Reduce {ex[0]['name']} to 1 set",
                "changes": [{**same, "op": "update_exercise", "exercise_id": ex[0]["id"], "sets": 1, "intensity": "Very easy"}]}
    if "home programme" in message.lower():
        return {**answer, "reply": "A shorter home programme is easier to keep up.", "proposal_summary": "Shorten the home programme",
                "changes": [{**same, "op": "set_text", "exercise_id": "", "field": "home_duration", "text": "10 min"}]}
    return answer
