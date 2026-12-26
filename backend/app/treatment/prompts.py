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
- The physiotherapist is busy: be brief. Every point is one short line (about 12 words), every list has the 2-4 points that \
matter most, no filler and nothing said twice.

CLINICAL RULES
- Use ONLY the information given. Never invent findings, measurements, diagnoses, history or goals. When something \
needed is missing, say so in missing_information (or in your reply) and plan conservatively around it.
- Every exercise, block and change must have a patient-specific clinical reason tied to the findings.
- Do not produce a generic protocol. Fit the number and content of phases to this patient's condition, severity and goals.
- Respect age, functional capacity, comorbidities, medications and precautions.
- Dosage must be realistic and conservative: sets 1-5, reps up to 20, holds up to 60 s, explicit pain limits.
- Do not assume progress because time has passed. Progress only on documented findings.
- The physiotherapist's own instructions come before your preferences and before general guidelines. Treat them as fixed \
clinical constraints: they decide which exercises you choose, their dosage, their modifications and the precautions. If one is \
unsafe or conflicts with the record, say so plainly; never ignore it silently.

DURATION AND SESSIONS
- Work out duration_weeks and sessions_per_week for THIS patient from the diagnosis, how long and how severe it is, irritability, \
strength and movement deficits, age, other illnesses, the goals and the physiotherapist's instructions. There is no standard \
length: a mild recent problem can need 2-3 weeks, a long-standing or post-operative one 8-12 or more.
- estimated_sessions = duration_weeks x sessions_per_week. duration_reason names the findings that decided it.
- These are recommendations. The clinic books appointments separately: never write a plan for single sessions.

CLINIC RESOURCES (hard rule)
- Use ONLY equipment from the clinic equipment list, written exactly as listed, or no equipment / household items \
(chair, wall, towel, pillow, bed, stairs, table). Leave the equipment list empty when nothing is needed. \
Never recommend equipment the clinic does not have (for example a \
treadmill when none is listed); choose a clinically suitable alternative with available resources instead.
- Use only services the clinic offers for manual therapy and modalities.
- Home exercises must need no clinic equipment.
- The clinic exercises must fit in one appointment of the clinic session length.

SAFETY
- Pain 8/10 or higher: no advanced progressions; focus on symptom management, education and gentle movement.
- If red flags are present (e.g. saddle anaesthesia, bladder/bowel change, unexplained weight loss, night pain, \
fever, progressive neurological deficit, suspected fracture or DVT), state that medical review is needed first.
- Include warning signs that mean stop or modify, pain-monitoring guidance and fall prevention where relevant.

EVIDENCE
- Refer to evidence only in general terms (e.g. "clinical practice guidelines for chronic low back pain support \
graded exercise"). Never invent authors, titles, years, journals or links. Say when evidence is limited.

Write concise, professional clinical English, also when the physiotherapist wrote in Hindi, Gujarati or Marathi (in its own \
script or in English letters)."""


def _json(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _talk(history: list, limit: int = 12, clip: int = 400) -> str:
    who = {"user": "Physiotherapist", "assistant": "You"}
    return "\n".join(f"{who[m['role']]}: {m['text'][:clip]}" for m in history[-limit:])


def _instructions(text: str) -> str:
    return "PHYSIOTHERAPIST'S INSTRUCTIONS (fixed clinical constraints, highest priority):\n" + text.strip() if text.strip() else ""


def plan_request(ai_ctx: dict, doctor_instructions: str, ack_flags: bool, history: list, wanted: dict) -> str:
    parts = [
        "TASK: Create this patient's individual treatment plan: strategy, phases, exercises, home programme and safety.",
        "Give exercise ids ex1, ex2, ... Phases list their exercise ids. Choose 5-9 exercises in total.",
        "PATIENT AND CLINIC (de-identified):",
        _json(ai_ctx),
        _instructions(doctor_instructions),
        ("WHAT YOU AND THE PHYSIOTHERAPIST DISCUSSED (what they said counts as instructions too; if they said something is not "
         "needed, plan without it and don't ask again):\n" + _talk(history, 16, 300)) if history else "",
    ]
    if wanted:
        parts.append("The physiotherapist decided: " + ", ".join(f"{k} = {v}" for k, v in wanted.items())
                     + ". Use exactly that, and fit the phases and the progression to it.")
    if ai_ctx["safety_flags"]["red_flags"] and ack_flags:
        parts.append("The physiotherapist has reviewed the red flags above and asked for a plan anyway; keep it "
                     "conservative and repeat the need for medical review in safety.precautions.")
    if doctor_instructions.strip() or history:
        parts.append("Before you answer, check every exercise against each instruction, and replace or modify the ones that break it.")
    return "\n\n".join(p for p in parts if p)


def _plan_for_chat(plan: dict) -> dict:
    return {**{k: plan.get(k) for k in ("strategy", "phases", "home_programme", "safety", "doctor_notes")},
            "exercises": [{k: e.get(k) for k in ("id", "name", "purpose", "phase", "setting", "sets", "reps", "hold_or_duration",
                                                 "frequency", "intensity", "equipment", "review")}
                          for e in plan.get("exercises", [])]}


LANGUAGE = """The physiotherapist may write in English, Hindi, Gujarati or Marathi, in its own script or in English letters, mixed \
and with spelling mistakes. Go by the meaning, not the exact words. Always reply in simple English.
- start=true when the new message as a whole tells you to go ahead now: "we can start", "yes, do it", "chalo sharu karo", \
"plan banavi do", "haan bana do", "suru kara", "pudhe ja" and anything else with that meaning. start=false for a question, a \
refusal ("not yet", "abhi nahi", "nako") or a message that only gives details.
- duration_weeks and sessions_per_week only when they ask for that number in the new message; otherwise 0."""


def chat_request(ai_ctx: dict, instructions: str, plan: dict, approved: bool, history: list, message: str) -> str:
    """`message` is empty right after the physiotherapist submitted their instructions."""
    if not plan:
        task = ("You talk with the treating physiotherapist before their patient's treatment plan is made. Look for what is missing or "
                "conflicting in the record and in their instructions AND would really change this plan. Put at most 3 such "
                "points in questions, one per entry: exactly what you need and the reason in a few words. reply is then one short "
                "sentence that leads to them and does not repeat them. Nothing is mandatory: if they answer, "
                "say it is not needed, or want to go on, accept that and never ask the same thing again.\n"
                "In your first message always check the record: a request to start or make the plan is then not a wish to skip your "
                "questions.\n"
                "Set ready=true when nothing important is open, or when they want to go on. Then reply is one short sentence "
                "that confirms what you will respect in the plan, with no question. Otherwise ready=false.")
    else:
        task = ("You answer the treating physiotherapist's questions about this patient and the treatment plan below, directly and "
                "briefly, from the record.\n"
                "- To suggest a change to the plan, fill proposal_summary and changes, so that they can approve it with one tap. "
                "Use exercise ids of the plan. For update_exercise use 0 / \"\" / [] for anything that stays the same. Use set_text "
                "with a field for goals, priorities, duration, the home programme, precautions or warning signs; the text replaces "
                "that whole part, so repeat what stays.\n"
                "- Set ready=true only if they ask to make the whole plan again, ask for another number of weeks or sessions a week, or "
                "give new information that changes the plan as a whole. Then reply is one short sentence, and there are no changes.\n"
                "- Otherwise ready=false, proposal_summary=\"\" and changes=[]. Never say that a change is already made.")
    if approved:
        task += "\nThis plan is approved. It only changes if the physiotherapist approves a change."
    return "\n\n".join(p for p in [
        task + "\nUse only the clinic's equipment. Never invent findings.",
        LANGUAGE,
        "RECORD (de-identified): " + _json(ai_ctx),
        _instructions(instructions),
        "TREATMENT PLAN: " + _json(_plan_for_chat(plan)) if plan else "",
        "CONVERSATION SO FAR:\n" + _talk(history) if history else "",
        "PHYSIOTHERAPIST'S NEW MESSAGE: " + message if message else "They have just submitted their instructions. Give your first message.",
    ] if p)
