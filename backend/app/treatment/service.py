"""Orchestration of the treatment-planning agents, and the deterministic checks every plan must pass.

Agents (see context.py for the deterministic ones):
  Patient Context, Clinic Resource, Session Progress -> context.py (code, no model)
  Clinical Reasoning + Treatment Planning              -> one model call (PlanAI / NextSessionAI)
  Clinical Safety                                     -> context.flags() before, check_* here after (code)
  Session chat                                        -> model call (ChatAI); proposals applied only on approval
  Report Generation                                   -> build_document() here (code, from the approved version)
"""

import copy
from typing import List, Optional, Tuple

from . import context as cx
from . import llm, prompts
from .models import ChatAI, Exercise, NextSessionAI, PlanAI, PlanContent, SessionContent, SessionPlanAI, StoredExercise

MAX = {"sets": 6, "reps": 30, "hold": 120}


# ============================================================================ Clinical Safety Agent (after)

def _int_in(text: str) -> List[int]:
    import re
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
    """Flags each exercise in place and returns (content, blocking issues)."""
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


def fix_session_time(content: dict, minutes: int) -> List[str]:
    """Blocks must add up to the appointment length. Fix small gaps on the longest main block, flag the rest."""
    notes = []
    blocks = content.get("blocks") or []
    content["total_minutes"] = minutes
    total = sum(int(b.get("minutes") or 0) for b in blocks)
    if blocks and total != minutes:
        diff = minutes - total
        main = max(blocks, key=lambda b: (b.get("kind") == "therapeutic_exercise", b.get("minutes") or 0))
        if abs(diff) <= 10 and (main.get("minutes") or 0) + diff >= 3:
            main["minutes"] = (main.get("minutes") or 0) + diff
            notes.append(f"Adjusted '{main.get('title')}' by {diff:+d} min so the session totals {minutes} min")
        else:
            notes.append(f"Session blocks add up to {total} min, not the {minutes} min appointment")
    return notes


def check_session(content: dict, resources: dict, fl: dict) -> List[str]:
    issues = []
    for e in content.get("exercises", []):
        e["flags"] = check_exercise(e, resources, fl.get("high_pain", False))
        if e["flags"] and e.get("review") != "rejected":
            issues.append(f"{e.get('name')}: " + "; ".join(e["flags"]))
    for b in content.get("blocks", []):
        for item in b.get("equipment") or []:
            if not cx.equipment_available(item, resources, "clinic"):
                issues.append(f"Block '{b.get('title')}': equipment not available at this clinic: {item}")
    total = sum(int(b.get("minutes") or 0) for b in content.get("blocks") or [])
    if content.get("blocks") and total != int(content.get("total_minutes") or 0):
        issues.append(f"Session blocks add up to {total} min, not {content.get('total_minutes')} min")
    return issues


# ============================================================================ shaping model output

def _stored(e: dict, source="ai") -> dict:
    return StoredExercise.model_validate({**e, "review": "pending", "source": source, "flags": []}).model_dump()


def materialize_session(s: SessionPlanAI, library: List[dict], extra: Optional[List[dict]] = None,
                        drop: Optional[List[str]] = None) -> dict:
    lib = {e["id"]: e for e in library + (extra or [])}
    exercises = []
    for p in s.prescriptions:
        base = lib.get(p.exercise_id)
        if not base or p.exercise_id in (drop or []):
            continue
        e = copy.deepcopy(base)
        e.update({"sets": p.sets or e.get("sets"), "reps": p.reps or e.get("reps"),
                  "hold_or_duration": p.hold_or_duration or e.get("hold_or_duration"),
                  "intensity": p.intensity or e.get("intensity"), "review": "pending", "flags": []})
        e["session_change"] = p.change
        e["session_note"] = p.note
        exercises.append(e)
    c = SessionContent(objectives=s.objectives, total_minutes=s.total_minutes, blocks=s.blocks,
                       education=s.education, home_programme_notes=s.home_programme_notes,
                       expected_outcome=s.expected_outcome, recommendation=s.recommendation,
                       recommendation_reason=s.recommendation_reason).model_dump()
    c["exercises"] = exercises
    return c


def plan_content_from_ai(ai: PlanAI) -> dict:
    return PlanContent(clinical_reasoning=ai.clinical_reasoning, strategy=ai.strategy, phases=ai.phases,
                       exercises=[_stored(e.model_dump()) for e in ai.exercises], home_programme=ai.home_programme,
                       safety=ai.safety, missing_information=ai.missing_information,
                       evidence_notes=ai.evidence_notes).model_dump()


# ============================================================================ model-backed agents

def generate_plan(clinic_id: str, ctx: dict, resources: dict, fl: dict, instructions: str, ack: bool):
    ai_ctx = cx.for_ai(ctx, resources, fl)
    from ..config import get_settings
    parsed, usage = llm.call("gen", clinic_id, prompts.SYSTEM, prompts.plan_request(ai_ctx, instructions, ack),
                             PlanAI, get_settings().AI_MAX_TOKENS_PLAN, mock=lambda: mock_plan(ai_ctx))
    content = plan_content_from_ai(parsed)
    # Doctor-entered gaps the model may have missed are always listed too
    for m in fl["missing"]:
        if m not in content["missing_information"]:
            content["missing_information"].append(m)
    content, issues = check_plan(content, resources, fl)
    session = materialize_session(parsed.first_session, content["exercises"])
    notes = fix_session_time(session, resources["session_minutes"])
    issues += check_session(session, resources, fl)
    return content, session, issues + notes, usage


def generate_next_session(clinic_id: str, ctx: dict, resources: dict, fl: dict, plan_content: dict,
                          digest: dict, number: int, chat_notes: str):
    ai_ctx = cx.for_ai(ctx, resources, fl)
    from ..config import get_settings
    parsed, usage = llm.call(
        "gen", clinic_id, prompts.SYSTEM,
        prompts.next_session_request(ai_ctx, plan_content, digest, number, chat_notes),
        NextSessionAI, get_settings().AI_MAX_TOKENS_SESSION, mock=lambda: mock_next(plan_content, digest, ai_ctx))
    library = [e for e in plan_content.get("exercises", []) if e.get("review") != "rejected"]
    known = {e["id"] for e in library}
    extra = []
    for e in parsed.new_exercises:
        d = _stored(e.model_dump())
        while d["id"] in known:
            d["id"] += "n"
        known.add(d["id"])
        extra.append(d)
    session = materialize_session(parsed.session, library, extra, parsed.discontinued)
    session["progress_summary"] = parsed.progress_summary
    if parsed.discontinued:
        session["clinical_notes"] = "Discontinued: " + "; ".join(
            f"{i} ({r})" for i, r in zip(parsed.discontinued, parsed.discontinue_reasons + [""] * 9, strict=False))
    notes = fix_session_time(session, resources["session_minutes"])
    issues = check_session(session, resources, fl)
    return session, issues + notes, usage


def chat(clinic_id: str, ctx: dict, resources: dict, fl: dict, plan_content: Optional[dict], session: dict,
         digest: dict, history: List[dict], message: str):
    ai_ctx = cx.for_ai(ctx, resources, fl)
    from ..config import get_settings
    parsed, usage = llm.call("chat", clinic_id, prompts.SYSTEM,
                             prompts.chat_request(ai_ctx, plan_content, session, digest, history, message),
                             ChatAI, get_settings().AI_MAX_TOKENS_CHAT, mock=lambda: mock_chat(session, message))
    return parsed, usage


def apply_changes(content: dict, changes: List[dict], resources: dict, fl: dict) -> Tuple[dict, List[str]]:
    """Apply an approved chat proposal to a copy of the session content (never in place)."""
    c = copy.deepcopy(content)
    ex = {e["id"]: e for e in c.get("exercises", [])}
    applied = []
    for ch in changes:
        op, eid = ch.get("op"), ch.get("exercise_id")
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
            applied.append(f"Added {e['name']}")
        elif op == "remove_exercise" and eid in ex:
            c["exercises"] = [e for e in c["exercises"] if e["id"] != eid]
            applied.append(f"Removed {ex.pop(eid)['name']}")
        elif op == "set_objectives" and ch.get("text"):
            c["objectives"] = [x.strip("-• ").strip() for x in ch["text"].splitlines() if x.strip()]
            applied.append("Updated objectives")
        elif op == "set_note" and ch.get("text"):
            c["clinical_notes"] = (c.get("clinical_notes", "") + "\n" + ch["text"]).strip()
            applied.append("Added a clinical note")
    issues = check_session(c, resources, fl)
    return c, applied + issues


# ============================================================================ Report Generation Agent

def build_document(patient: dict, resources: dict, plan: dict, approved: dict, sessions: List[dict],
                   assessment: Optional[dict], doctor: dict) -> dict:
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
    approved_sessions = [s for s in sessions if s.get("approved_version_no")]
    a = assessment or {}
    return {
        "based_on_version": approved["no"],
        "clinic": {"name": resources.get("name") or "Physiotherapy clinic", **resources.get("contact", {})},
        "patient": {"name": patient.get("full_name", ""), "age": cx._age(patient.get("date_of_birth")),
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
        "sessions": [{"title": f"Session {s['number']:02d}" + (f" ({s.get('date')})" if s.get("date") else ""),
                      "objectives": (s.get("content") or {}).get("objectives", []),
                      "blocks": [{"title": b.get("title", ""), "minutes": b.get("minutes", 0), "details": b.get("details", "")}
                                 for b in (s.get("content") or {}).get("blocks", [])],
                      "total_minutes": (s.get("content") or {}).get("total_minutes", 0)} for s in approved_sessions],
        "safety": {"warning_signs": (c.get("safety") or {}).get("warning_signs", []),
                   "precautions": (c.get("safety") or {}).get("precautions", []),
                   "fall_prevention": (c.get("safety") or {}).get("fall_prevention", []),
                   "pain_monitoring": (c.get("safety") or {}).get("pain_monitoring", "")},
        "doctor": {"name": doctor.get("full_name", ""), "credentials": doctor.get("credentials", ""),
                   "registration": doctor.get("registration", "")},
        "footer": "This plan was prepared with AI assistance and reviewed and approved by your physiotherapist. "
                  "Stop and contact the clinic if any warning sign appears.",
    }


# ============================================================================ mocks (AI_MOCK=true: tests, local)

def _mock_ex(i, name, setting, equipment, phase=1):
    return {"id": f"ex{i}", "name": name, "purpose": f"Mock purpose for {name}", "targets": "Mock targets",
            "setting": setting, "phase": phase, "starting_position": "Sitting", "steps": ["Step one", "Step two"],
            "sets": 2, "reps": "10", "hold_or_duration": "", "rest": "30 s", "frequency": "Daily",
            "intensity": "Pain no more than 3/10", "progression": "Add a set", "equipment": equipment,
            "precautions": "Stop if sharp pain", "easier": "Smaller range", "harder": "Slower tempo",
            "rationale": "Matches the recorded limitation"}


def mock_plan(ai_ctx: dict) -> dict:
    eq = [e for e in ai_ctx["clinic"]["equipment"] if not e.startswith("NONE")]
    mins = ai_ctx["clinic"]["session_minutes"]
    exs = [_mock_ex(1, "Sit to stand", "both", ["Chair"]), _mock_ex(2, "Bridging", "home", ["None"])]
    if eq:
        exs.append(_mock_ex(3, f"Exercise using {eq[0]}", "clinic", [eq[0]], 2))
    ids = [e["id"] for e in exs]
    return {
        "clinical_reasoning": {"key_findings": [ai_ctx["assessment"]["chief_complaint"]], "problem_list": ["Pain"],
                               "considerations": [f"Age {ai_ctx['patient']['age']}"]},
        "strategy": {"summary": "Mock strategy", "primary_goals": ["Reduce pain"], "short_term_goals": ["Pain < 4/10"],
                     "long_term_goals": ["Return to work"], "duration_weeks": 6, "sessions_per_week": 2,
                     "estimated_sessions": 12, "outcome_measures": ["NPRS"], "progression_criteria": ["Pain < 3/10"],
                     "modification_criteria": ["Pain rise > 2 points"], "discharge_criteria": ["Goals met"]},
        "phases": [{"number": 1, "name": "Symptom management", "weeks": "Weeks 1-2", "goals": ["Calm pain"],
                    "focus": "Gentle", "progression_criteria": ["Pain < 4/10"], "exercise_ids": ids[:2]},
                   {"number": 2, "name": "Strength", "weeks": "Weeks 3-6", "goals": ["Strength"], "focus": "Load",
                    "progression_criteria": ["Full ROM"], "exercise_ids": ids[2:]}],
        "exercises": exs,
        "first_session": {
            "objectives": ["Baseline", "Teach home programme"], "total_minutes": mins,
            "blocks": [{"kind": "warm_up", "title": "Warm-up", "minutes": 10, "details": "Walking", "exercise_ids": [],
                        "equipment": []},
                       {"kind": "therapeutic_exercise", "title": "Exercises", "minutes": mins - 20,
                        "details": "Main", "exercise_ids": ids, "equipment": []},
                       {"kind": "education", "title": "Education", "minutes": 10, "details": "Home programme",
                        "exercise_ids": [], "equipment": []}],
            "prescriptions": [{"exercise_id": i, "sets": 2, "reps": "8", "hold_or_duration": "", "intensity": "Easy",
                               "change": "new", "note": ""} for i in ids],
            "education": ["Pacing"], "home_programme_notes": "Daily", "expected_outcome": "Understands programme",
            "recommendation": "start", "recommendation_reason": "First session"},
        "home_programme": {"exercise_ids": ids[:2], "instructions": "Do daily", "frequency": "Once daily",
                           "duration": "15 min", "precautions": ["Stop if pain > 5/10"]},
        "safety": {"precautions": ["Monitor pain"], "warning_signs": ["Numbness"], "fall_prevention": ["Use support"],
                   "pain_monitoring": "0-10 scale before and after", "contraindications": [], "education": ["Posture"]},
        "missing_information": [],
        "evidence_notes": ["Mock evidence note"],
    }


def mock_next(plan: dict, digest: dict, ai_ctx: dict) -> dict:
    lib = [e for e in plan.get("exercises", []) if e.get("review") != "rejected"]
    mins = ai_ctx["clinic"]["session_minutes"]
    decision = digest["baseline_decision"] if digest["baseline_decision"] != "start" else "continue"
    return {
        "progress_summary": f"Mock summary of {len(digest['sessions'])} previous session(s)",
        "session": {"objectives": ["Continue"], "total_minutes": mins,
                    "blocks": [{"kind": "therapeutic_exercise", "title": "Exercises", "minutes": mins,
                                "details": "Main", "exercise_ids": [e["id"] for e in lib], "equipment": []}],
                    "prescriptions": [{"exercise_id": e["id"], "sets": 3 if decision == "progress" else 2,
                                       "reps": "10", "hold_or_duration": "", "intensity": "Moderate",
                                       "change": "progressed" if decision == "progress" else "unchanged",
                                       "note": ""} for e in lib],
                    "education": [], "home_programme_notes": "", "expected_outcome": "Mock",
                    "recommendation": decision, "recommendation_reason": "; ".join(digest["baseline_reasons"])},
        "new_exercises": [], "discontinued": [], "discontinue_reasons": [],
    }


def mock_chat(session: dict, message: str) -> dict:
    ex = (session.get("content") or {}).get("exercises", [])
    if "reduce" in message.lower() and ex:
        return {"reply": f"Mock: reduce {ex[0]['name']} to 1 set.", "proposal_summary": f"Reduce {ex[0]['name']}",
                "changes": [{"op": "update_exercise", "exercise_id": ex[0]["id"], "sets": 1, "reps": "", "hold_or_duration": "",
                             "intensity": "Very easy", "instructions": [], "exercise": None, "text": "",
                             "reason": "Doctor asked"}]}
    return {"reply": f"Mock answer to: {message}", "proposal_summary": "", "changes": []}
