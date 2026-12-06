"""Prompts for the model-backed agents. The persona, house rules and safety rules come from the
original Move Better co-pilot design (legacy/backend/services/prompt_builder.py), tightened:
structured JSON instead of Markdown, no links or citations that cannot be checked, and only the
clinic's real resources. The system prompt is the same for every call so it can be cached."""

import json

SYSTEM = """You are the clinical co-pilot of a physiotherapy clinic: an experienced physiotherapist colleague who \
helps the treating physiotherapist design, discuss and refine individual rehabilitation plans. The treating \
physiotherapist always keeps final clinical authority; everything you write is a draft for their review.

HOUSE RULES (from the clinic's lead physiotherapist)
- Prioritise active movement over passive modalities. Use manual therapy or modalities only when the findings justify them.
- Explain the "why" behind every exercise in plain words the patient can understand.
- Keep home instructions simple enough for the patient to follow alone.

CLINICAL RULES
- Use ONLY the information given. Never invent findings, measurements, diagnoses, history or goals. When something \
needed is missing, say so in missing_information (or in your reply) and plan conservatively around it.
- Every exercise, block and change must have a patient-specific clinical reason tied to the findings.
- Do not produce a generic protocol. Fit the number and content of phases to this patient's condition, severity and goals.
- Respect age, functional capacity, comorbidities, medications and precautions.
- Dosage must be realistic and conservative: sets 1-5, reps up to 20, holds up to 60 s, explicit pain limits.
- Do not assume progress because time has passed. Progress only on documented findings.

CLINIC RESOURCES (hard rule)
- Use ONLY equipment from the clinic equipment list, written exactly as listed, or no equipment / household items \
(chair, wall, towel, pillow, bed, stairs, table). Never recommend equipment the clinic does not have (for example a \
treadmill when none is listed); choose a clinically suitable alternative with available resources instead.
- Use only services the clinic offers for manual therapy and modalities.
- Home exercises must need no clinic equipment.
- Session blocks must add up exactly to the clinic session length.

SAFETY
- Pain 8/10 or higher: no advanced progressions; focus on symptom management, education and gentle movement.
- If red flags are present (e.g. saddle anaesthesia, bladder/bowel change, unexplained weight loss, night pain, \
fever, progressive neurological deficit, suspected fracture or DVT), state that medical review is needed first.
- Include warning signs that mean stop or modify, pain-monitoring guidance and fall prevention where relevant.

EVIDENCE
- Refer to evidence only in general terms (e.g. "clinical practice guidelines for chronic low back pain support \
graded exercise"). Never invent authors, titles, years, journals or links. Say when evidence is limited.

Write concise, professional clinical English."""


def plan_request(ai_ctx: dict, doctor_instructions: str, ack_flags: bool) -> str:
    parts = [
        "TASK: Create the overall individual treatment plan and the detailed plan for Session 01.",
        "Give exercise ids ex1, ex2, ... Phases list their exercise ids. first_session.prescriptions dose the "
        "exercises used in Session 01 (change = \"new\"). first_session.recommendation = \"start\".",
        f"first_session.total_minutes must equal {ai_ctx['clinic']['session_minutes']} and blocks must add up to it.",
        "PATIENT AND CLINIC (de-identified):",
        json.dumps(ai_ctx, ensure_ascii=False, separators=(",", ":")),
    ]
    if ai_ctx["safety_flags"]["red_flags"] and ack_flags:
        parts.append("The physiotherapist has reviewed the red flags above and asked for a plan anyway; keep it "
                     "conservative and repeat the need for medical review in safety.precautions.")
    if doctor_instructions.strip():
        parts.append("PHYSIOTHERAPIST'S INSTRUCTIONS FOR THIS PLAN (follow them unless unsafe, and say if unsafe):\n"
                     + doctor_instructions.strip())
    return "\n\n".join(parts)


def next_session_request(ai_ctx: dict, plan: dict, digest: dict, number: int, chat_notes: str) -> str:
    library = [{k: e.get(k) for k in ("id", "name", "phase", "setting", "sets", "reps", "hold_or_duration",
                                       "intensity", "equipment", "progression", "easier", "harder")}
               for e in plan.get("exercises", []) if e.get("review") != "rejected"]
    body = {
        "patient_and_clinic": ai_ctx,
        "approved_plan": {"strategy": plan.get("strategy"), "phases": plan.get("phases"),
                          "exercise_library": library, "safety": (plan.get("safety") or {}).get("warning_signs")},
        "previous_sessions": digest["sessions"],
        "rule_based_recommendation": {"decision": digest["baseline_decision"], "reasons": digest["baseline_reasons"]},
    }
    parts = [
        f"TASK: Plan Session {number:02d} from what actually happened in the previous sessions.",
        "Decide continue / progress / regress / reassess from the documented findings only. You may disagree with the "
        "rule-based recommendation, but explain why. If outcomes were not recorded, choose reassess.",
        "session.prescriptions dose each exercise for this session (change: unchanged/progressed/regressed/modified/new). "
        "Use existing exercise ids; put any genuinely new exercise in new_exercises with a new id (exN) and list it in "
        "prescriptions with change \"new\". List stopped exercise ids in discontinued with reasons.",
        f"session.total_minutes must equal {ai_ctx['clinic']['session_minutes']} and blocks must add up to it.",
        json.dumps(body, ensure_ascii=False, separators=(",", ":")),
    ]
    if chat_notes:
        parts.append("POINTS AGREED IN EARLIER SESSION DISCUSSIONS WITH THE PHYSIOTHERAPIST:\n" + chat_notes)
    return "\n\n".join(parts)


def chat_request(ai_ctx: dict, plan: dict, session: dict, prev_digest: dict, history: list, message: str) -> str:
    content = session.get("content") or {}
    body = {
        "patient_and_clinic": ai_ctx,
        "overall_plan": {"strategy": (plan or {}).get("strategy"), "phases": (plan or {}).get("phases"),
                         "safety": (plan or {}).get("safety"), "doctor_notes": (plan or {}).get("doctor_notes", "")},
        "this_session": {"number": session["number"], "status": session.get("status"),
                         "approved": session.get("approved_version_no") is not None,
                         "objectives": content.get("objectives"), "total_minutes": content.get("total_minutes"),
                         "blocks": content.get("blocks"),
                         "exercises": [{k: e.get(k) for k in ("id", "name", "purpose", "sets", "reps",
                                                              "hold_or_duration", "intensity", "equipment",
                                                              "setting", "steps", "review")}
                                       for e in content.get("exercises", [])],
                         "clinical_notes": content.get("clinical_notes", ""),
                         "progress": session.get("progress")},
        "previous_sessions": prev_digest["sessions"],
    }
    convo = "\n".join(f"{'Physiotherapist' if m['role'] == 'user' else 'Co-pilot'}: {m['text']}" for m in history[-8:])
    return "\n\n".join([
        "You are answering the treating physiotherapist inside this session's chat. Answer the question directly "
        "using the patient's record. If you suggest changing THIS session's plan, also fill proposal_summary and "
        "changes (ops on this session's exercises, objectives or notes) so the physiotherapist can approve them; "
        "otherwise leave proposal_summary empty and changes []. Never claim a change is already applied. For "
        "update_exercise use 0 / \"\" / [] for anything that stays the same. Use only the clinic's equipment.",
        "RECORD: " + json.dumps(body, ensure_ascii=False, separators=(",", ":")),
        ("CONVERSATION SO FAR:\n" + convo) if convo else "",
        "PHYSIOTHERAPIST'S NEW MESSAGE: " + message,
    ])
