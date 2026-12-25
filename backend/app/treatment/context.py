"""Deterministic agents: they read only the caller's own clinic (ClinicRepo) and never call a model.

* Patient Context Agent  - registration, history, assessments, goals, earlier plans
* Clinic Resource Agent  - services, equipment, facilities, staff, session length
* Clinical Safety Agent  - red flags, missing and conflicting information (before), plan checks (after)
* Session Progress Agent - what earlier sessions planned, what was done and how the patient responded

`for_ai()` builds the minimum, de-identified context sent to the model: no name, phone, email,
address or date of birth (age only), no clinic contact details.
"""

import json
import re
from datetime import date
from typing import Dict, List, Optional, Tuple

DEFAULT_SESSION_MINUTES = 45


def _pieces(value) -> List[str]:
    """Split pasted text such as "a. \t•\tb" or "Other: x \t•\t y" into clean separate entries."""
    out: List[str] = []
    for item in (value if isinstance(value, list) else [value]):
        if isinstance(item, (dict, list)):
            item = json.dumps(item, ensure_ascii=False)
        for part in re.split(r"[\n\t]*[•●▪◦][\t ]*|\n+", str(item or "")):
            part = re.sub(r"\s+", " ", part).strip(" ;,\t")
            if part:
                out.append(part)
    return out


def parse_history(raw) -> Tuple[List[Dict], str, str]:
    """Medical history is saved by the registration form as a JSON object of question -> answer(s).
    Returns (sections [{label, items}], plain text, current medications) so it reads as text, not code."""
    data = raw
    if isinstance(raw, str) and raw.strip().startswith("{"):
        try:
            data = json.loads(raw)
        except ValueError:
            data = raw
    if not isinstance(data, dict):
        text = " ".join(_pieces(raw)) if raw else ""
        return ([{"label": "", "items": _pieces(raw)}] if raw else []), text, ""
    sections, meds = [], ""
    for label, value in data.items():
        items = _pieces(value)
        if not items:
            continue
        label = re.sub(r"\s*\(.*?\)\s*$", "", str(label)).strip()  # "(check all that apply)"
        sections.append({"label": label, "items": items})
        if "medication" in label.lower() and not meds:
            meds = "; ".join(i.rstrip(". ") for i in items)
    text = "\n".join(f"{x['label']}: {'; '.join(i.rstrip('. ') for i in x['items'])}" for x in sections)
    return sections, text, meds

# Words that, in the complaint, symptoms or history, need a clinician's review before exercise is planned.
RED_FLAGS: List[Tuple[str, str]] = [
    (r"saddle\s*(an(a)?esthesia|numb)", "Saddle anaesthesia (possible cauda equina)"),
    (r"cauda\s*equina", "Possible cauda equina syndrome"),
    (r"(bladder|bowel)\s*(dysfunction|incontinence|retention|control)|incontinen", "New bladder or bowel dysfunction"),
    (r"unexplained\s*weight\s*loss", "Unexplained weight loss"),
    (r"night\s*pain|pain\s*at\s*night|night\s*sweats", "Night pain or night sweats"),
    (r"\bfever\b|\bfebrile\b", "Fever"),
    (r"chest\s*pain", "Chest pain"),
    (r"short(ness)?\s*of\s*breath|breathless", "Shortness of breath"),
    (r"\bcancer\b|malignan|tumou?r|metasta", "History of cancer or suspected malignancy"),
    (r"progressive\s*(weakness|numbness|neuro)", "Progressive neurological deficit"),
    (r"\bdvt\b|deep\s*vein|calf\s*swelling", "Possible deep vein thrombosis"),
    (r"recent\s*(fracture|trauma|fall)|suspected\s*fracture", "Recent trauma or suspected fracture"),
    (r"bilateral\s*(numbness|tingling|weakness)", "Bilateral neurological symptoms"),
]

# Answers of the assessment form that have no field of their own in the API (they are in `extra`), as the model reads them.
# The referring doctor's name stays out: it is not needed for a plan.
FORM_ANSWERS = ("diagnosis", "body_part", "affected_side", "blood_pressure", "duration", "pain_worst",
                "aggravating_factors", "relieving_factors", "adl_affected", "gait", "observations", "sensations",
                "reflexes", "findings", "problem_list", "reports", "doctor_notes")

HOME_ITEMS = {"none", "bodyweight", "body weight", "no equipment", "chair", "wall", "towel", "pillow", "bed",
              "stairs", "step at home", "table", "kitchen counter", "water bottle", "floor", "sofa", "door frame"}
UNIVERSAL_CLINIC = {"none", "bodyweight", "body weight", "no equipment", "chair", "wall", "towel", "pillow",
                    "floor", "table"}


def _age(dob: Optional[str]) -> Optional[int]:
    if not dob:
        return None
    try:
        d = date.fromisoformat(str(dob)[:10])
    except ValueError:
        return None
    t = date.today()
    return t.year - d.year - ((t.month, t.day) < (d.month, d.day))


def _patient_age(patient: dict) -> Optional[int]:
    """From the date of birth, or the age typed at registration plus the years since then."""
    extra = patient.get("extra") if isinstance(patient.get("extra"), dict) else {}
    age = _age(patient.get("date_of_birth"))
    if age is None and str(extra.get("age", "")).isdigit():
        age = int(extra["age"]) + max(0, _age(extra.get("age_on")) or 0)
    return age


def _done(a: dict) -> bool:
    return (a.get("status") or "completed") == "completed"


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower()).strip()


# ----------------------------------------------------------------------------- Clinic Resource Agent

def clinic_resources(repo) -> dict:
    p = repo.get_clinic_profile() or {}
    services = list((p.get("services") or {}).get("selected") or []) + list((p.get("services") or {}).get("custom") or [])
    equipment = [{"name": e.get("name", ""), "quantity": e.get("quantity", 1), "category": e.get("category", "")}
                 for e in (p.get("equipment") or []) if e.get("name") and int(e.get("quantity") or 0) > 0]
    infra = p.get("infrastructure") or {}
    cap = p.get("capacity") or {}
    staff = p.get("staff_counts") or {}
    clinic = p.get("clinic") or {}
    minutes = int(cap.get("session_duration_mins") or 0)
    return {
        "configured": bool(p) and p.get("status") == "completed",
        "name": clinic.get("name") or "",
        "contact": {k: clinic.get(k, "") for k in ("address", "city", "state", "pincode", "phone", "email", "website")},
        "services": services,
        "equipment": equipment,
        "facilities": list(infra.get("amenities") or []) + list(infra.get("custom_amenities") or []),
        "treatment_rooms": int(infra.get("treatment_rooms") or 0),
        "staff_counts": {k: int(v or 0) for k, v in staff.items()},
        "session_minutes": minutes or DEFAULT_SESSION_MINUTES,
        "session_minutes_from_profile": bool(minutes),
        "concurrent_patients": int(cap.get("concurrent_patients") or 0),
        "home_visit": bool((p.get("home_visit") or {}).get("available")),
        "credentials": {"owner_qualification": (p.get("credentials") or {}).get("owner_qualification", ""),
                        "registration_number": (p.get("credentials") or {}).get("registration_number", "")},
    }


def equipment_available(name: str, resources: dict, setting: str = "clinic") -> bool:
    n = _norm(name)
    if not n:
        return True
    allowed = HOME_ITEMS if setting == "home" else UNIVERSAL_CLINIC
    if n in allowed or any(n == _norm(a) for a in allowed):
        return True
    if setting == "home":
        # Home exercises may only use household items; anything else must be clinic equipment the patient
        # would not have, so flag it unless the clinic lists it (it may lend or sell it).
        pass
    for e in resources["equipment"]:
        en = _norm(e["name"])
        if not en:
            continue
        if n == en or n in en or en in n:
            return True
        # token overlap for plurals and word order ("resistance band" vs "Resistance bands (set)")
        nt = {t.rstrip("s") for t in n.split() if len(t) > 2}
        et = {t.rstrip("s") for t in en.split() if len(t) > 2}
        if nt and nt <= et:
            return True
    return False


# ----------------------------------------------------------------------------- notes from a recording or a scan

# The form's keys that the API keeps in a field of its own. Everything else is only in `extra`.
OWN_FIELD = {"chief_complaint": "chief_complaint", "onset": "onset", "associated_symptoms": "symptoms",
             "posture_observation": "posture_observation", "rom": "range_of_motion", "special_tests": "special_tests",
             "functional_limitations": "functional_limitations"}
HISTORY_ROWS = {"conditions": "Known conditions", "allergies": "Allergies", "medications": "Current medications",
                "previous_injuries": "Previous injuries or surgeries"}
# Kept with the assessment, but not sent for a plan: who the patient is (only age, gender and occupation are used, see
# noted_person), and the plan a paper already had
NOT_FOR_PLAN = ("referred_by", "personal_details", "paper_plan")


def _note_rows(a: dict) -> Dict[str, str]:
    note = _assessment_extra(a).get("note")
    rows = note.get("rows") if isinstance(note, dict) else None
    out = {k: v.strip() for k, v in rows.items() if isinstance(v, str) and v.strip()} if isinstance(rows, dict) else {}
    if not out and a.get("entry_mode") == "voice" and (a.get("transcript") or "").strip():
        return {"doctor_notes": a["transcript"].strip()}     # could not be sorted when it was saved: the words themselves
    return out


def noted_person(text: str) -> dict:
    """Age, gender and occupation out of the personal details of a recording or a sheet: all of them that a plan needs."""
    out: Dict = {}
    text = text or ""
    m = re.search(r"\bage\b[^\d\n]{0,20}(\d{1,3})(?![\d/.-]*\d)", text, re.I)
    if m and 0 < int(m.group(1)) <= 120:
        out["age"] = int(m.group(1))
    m = (re.search(r"\b(?:sex|gender)\b[^\S\n]*[:.-]*[^\S\n]*(female|male|other|f|m)\b", text, re.I)
         or re.search(r"\bage\s*/\s*(?:sex|gender)\b[^\n]*?\d\s*(?:y(?:ea)?rs?|y)?\s*[/,\s]\s*(female|male|f|m)\b", text, re.I))
    if m:
        out["gender"] = {"f": "Female", "m": "Male"}.get(m.group(1).lower(), m.group(1).capitalize())
    m = re.search(r"\boccupation\b[^\S\n]*[:.-]*[^\S\n]*([^\n\t]+?)"
                  r"(?=\s{2,}|[,;]?\s*\b(?:phone|mobile|contact|address|name|age|sex|gender|dob|date|email)\b|\t|\n|$)",
                  text, re.I)
    if m and re.search(r"[^\W\d_]{2}", m.group(1)):
        out["occupation"] = m.group(1).strip(" .,;")
    return out


def with_note(a: dict) -> dict:
    """The assessment with its notes (frontend/js/assessment-note.js) read as answers of the form, next to what was
    typed in the form itself. Only for reading: nothing here is saved."""
    rows = _note_rows(a)
    if not rows:
        return a
    ex = dict(_assessment_extra(a))
    out = {**a, "extra": ex}

    def both(typed, noted: str) -> str:
        typed = ", ".join(map(str, typed)) if isinstance(typed, list) else str(typed or "").strip()
        return typed if noted in typed else "\n".join(x for x in (typed, noted) if x)

    rest = []
    for key, text in rows.items():
        if key in HISTORY_ROWS or key in NOT_FOR_PLAN:
            continue          # the history is added to the patient's
        if key in ("pain_intensity", "pain_worst"):
            m = re.fullmatch(r"(\d{1,2})(?:\s*/\s*10)?", text)
            typed = a.get("pain_score") if key == "pain_intensity" else ex.get(key)
            if typed not in (None, ""):
                continue
            if m and int(m.group(1)) <= 10:
                ex[key] = int(m.group(1))
                if key == "pain_intensity":
                    out["pain_score"] = ex[key]
            else:
                rest.append(f"{'Pain now' if key == 'pain_intensity' else 'Pain at its worst'}: {text}")
        elif key == "pain_types":
            ex[key] = out[key] = [*(a.get(key) or []), *(x for x in re.split(r"\s*[,\n]\s*", text) if x not in (a.get(key) or []))]
        elif key in OWN_FIELD:
            own = OWN_FIELD[key]
            ex[key] = out[own] = both(a.get(own), text)
        elif key == "mmt" and ex.get("mmt"):
            rest.append(f"Muscle strength: {text}")
        elif key == "rom_normal":
            ex["rom"] = out["range_of_motion"] = both(out.get("range_of_motion"), text)
        elif key == "mmt_normal":
            ex[key] = True
        elif key in FORM_ANSWERS or key == "mmt":
            ex[key] = both(ex.get(key), text)
        else:
            rest.append(text)             # the note of one section
    if rest:
        ex["doctor_notes"] = both(ex.get("doctor_notes"), "\n".join(rest))
    return out


# ----------------------------------------------------------------------------- Patient Context Agent

def patient_context(repo, patient_id: str, assessment_session: Optional[int] = None) -> dict:
    patient = repo.get_patient(patient_id) or {}
    assessments = sorted(map(with_note, repo.list_clinical("assessment", patient_id)), key=lambda a: a["session_number"])
    goals = sorted(repo.list_clinical("session_plan", patient_id), key=lambda a: a["session_number"])
    chosen = None
    if assessment_session is not None:
        chosen = next((a for a in assessments if a["session_number"] == assessment_session), None)
    else:
        done = [a for a in assessments if _done(a)]
        chosen = done[-1] if done else None
    extra = patient.get("extra") or {}
    history_sections, history_text, history_meds = parse_history(patient.get("medical_history", ""))
    meds = extra.get("medications", "") if isinstance(extra, dict) else ""
    rows = _note_rows(chosen or {})
    noted = [f"{label}: {rows[k]}" for k, label in HISTORY_ROWS.items() if rows.get(k)]
    if noted:
        history_text = "\n".join(x for x in (history_text, *noted) if x)
        history_sections = [*history_sections, {"label": "From the assessment notes", "items": noted}]
        history_meds = "\n".join(x for x in (history_meds, rows.get("medications")) if x)
    person = noted_person(rows.get("personal_details", ""))        # only for what the registration does not have
    age = _patient_age(patient)
    return {
        "patient": {
            "id": patient.get("id"),
            "full_name": patient.get("full_name", ""),
            "age": age if age is not None else person.get("age"),
            "date_of_birth": patient.get("date_of_birth"),
            "gender": patient.get("gender") or person.get("gender", ""),
            "phone": patient.get("phone", ""),
            "occupation": patient.get("occupation") or anonymous(person.get("occupation", ""), patient.get("full_name", "")),
            "medical_history": history_text,
            "medical_history_sections": history_sections,
            "medications": meds or history_meds,
            "registered_at": patient.get("created_at", ""),
        },
        "assessment": chosen,
        "other_assessments": [a for a in assessments if chosen is None or a["session_number"] != chosen["session_number"]],
        "goals": goals[-1] if goals else None,
        "assessment_sessions": [{"session_number": a["session_number"], "status": a.get("status") or "completed",
                                 "date": (a.get("updated_at") or "")[:10]} for a in assessments],
    }


def _assessment_extra(a: dict) -> dict:
    ex = a.get("extra") or {}
    return ex if isinstance(ex, dict) else {}


def flags(ctx: dict, resources: dict) -> dict:
    """Clinical Safety Agent, before planning: red flags, missing and conflicting information."""
    p, a = ctx["patient"], ctx["assessment"] or {}
    ae = _assessment_extra(a)
    text = " ".join(str(x) for x in [p.get("medical_history"), a.get("chief_complaint"), a.get("symptoms"),
                                     a.get("special_tests"), a.get("transcript"), a.get("onset"),
                                     *(ae.get(k) for k in FORM_ANSWERS)] if x).lower()
    red = sorted({label for pat, label in RED_FLAGS if re.search(pat, text)})
    missing, conflicts = [], []

    def need(ok, label):
        if not ok:
            missing.append(label)

    need(bool(a), "No completed assessment for this plan")
    need(p.get("age") is not None, "Date of birth (age)")
    need(bool(p.get("medical_history")), "Medical history")
    need(bool(p.get("medications")) or "medication" in text, "Current medications")
    if a:
        need(bool(a.get("chief_complaint")), "Chief complaint")
        need(bool(a.get("range_of_motion")), "Range of motion findings")
        need(bool(a.get("functional_limitations")), "Functional limitations")
        need(bool(a.get("special_tests")), "Special tests")
        need(bool(a.get("onset") or ae.get("duration")), "Onset / duration of symptoms")
        need(a.get("pain_score") is not None, "Pain score")
    g = ctx.get("goals") or {}
    need(bool(g.get("short_term_goals") or g.get("long_term_goals") or ae.get("goals")),
         "Patient goals and expected outcomes")
    if not resources["configured"]:
        missing.append("Clinic profile not completed (equipment and services may be incomplete)")
    if not resources["equipment"]:
        missing.append("Clinic equipment list is empty: only body-weight and household-item exercises can be planned")
    if not resources["session_minutes_from_profile"]:
        missing.append(f"Clinic session length not set: {DEFAULT_SESSION_MINUTES} minutes assumed")

    if a:
        pain = a.get("pain_score")
        complaint = f"{a.get('chief_complaint', '')} {a.get('symptoms', '')}".lower()
        if pain == 0 and re.search(r"severe|unbearable|intense|excruciating", complaint):
            conflicts.append("Pain score is 0/10 but the complaint describes severe pain")
        if isinstance(pain, int) and pain >= 8 and re.search(r"\bmild\b|slight", complaint):
            conflicts.append(f"Pain score is {pain}/10 but the complaint describes mild pain")
        if a.get("status") == "draft":
            conflicts.append("The assessment is still a draft (not marked completed)")
    unverified = []
    if a and a.get("entry_mode") == "voice":
        unverified.append("The assessment was made from a voice recording: check the values")
    if a and a.get("entry_mode") == "scan":
        unverified.append("The assessment was made from a scanned sheet: check the values against the page")
    return {"red_flags": red, "missing": missing, "conflicts": conflicts, "unverified": unverified,
            "high_pain": bool(a) and int(a.get("pain_score") or 0) >= 8}


# ----------------------------------------------------------------------------- Session Progress Agent

def progress_digest(sessions: List[dict], upto: int) -> dict:
    """Deterministic summary of sessions before `upto`, and a baseline recommendation.
    It never assumes progress: no documented outcome -> reassess/record first."""
    prev = [s for s in sorted(sessions, key=lambda s: s["number"]) if s["number"] < upto]
    rows, decision, reasons = [], "continue", []
    for s in prev:
        c, pr = s.get("content") or {}, s.get("progress") or {}
        planned = [e.get("name") for e in c.get("exercises", []) if e.get("review") != "rejected"]
        done_ids = set(pr.get("completed_exercise_ids") or [])
        rows.append({
            "session": s["number"],
            "status": s.get("status"),
            "objectives": c.get("objectives", []),
            "planned_exercises": [
                {"id": e.get("id"), "name": e.get("name"), "sets": e.get("sets"), "reps": e.get("reps"),
                 "hold_or_duration": e.get("hold_or_duration"), "intensity": e.get("intensity"),
                 "completed": e.get("id") in done_ids}
                for e in c.get("exercises", []) if e.get("review") != "rejected"],
            "planned_count": len(planned),
            "attended": pr.get("attended", s.get("status") == "completed"),
            "pain_before": pr.get("pain_before"), "pain_after": pr.get("pain_after"),
            "objectives_met": pr.get("objectives_met", ""),
            "patient_feedback": pr.get("patient_feedback", ""),
            "findings": pr.get("findings", ""),
            "improvements": pr.get("improvements", ""),
            "modified": pr.get("modified", ""), "discontinued": pr.get("discontinued", ""),
            "adverse_events": pr.get("adverse_events", ""),
            "doctor_notes": c.get("clinical_notes", ""),
        })
    last = rows[-1] if rows else None
    if last is None:
        decision, reasons = "start", ["First session"]
    elif last["status"] != "completed":
        decision = "reassess"
        reasons.append(f"Session {last['session']:02d} has no recorded outcome yet: record it before progressing")
    else:
        pb, pa = last["pain_before"], last["pain_after"]
        if last["adverse_events"]:
            decision = "reassess"
            reasons.append("An adverse event was recorded in the last session")
        elif pb is not None and pa is not None and pa - pb >= 2:
            decision = "regress"
            reasons.append(f"Pain rose from {pb}/10 to {pa}/10 during the last session")
        elif last["objectives_met"] == "yes" and (pa is None or pa <= 3):
            decision = "progress"
            reasons.append("Last session's objectives were met with acceptable pain")
        elif last["objectives_met"] in ("partly", "no"):
            decision = "continue"
            reasons.append(f"Last session's objectives were met: {last['objectives_met']}")
        else:
            decision = "continue"
            reasons.append("Outcome recorded without clear evidence of progress")
        firsts = [r["pain_before"] for r in rows if r["pain_before"] is not None]
        if len(firsts) >= 2 and firsts[-1] - firsts[0] >= 2:
            decision = "reassess"
            reasons.append(f"Resting pain trend worsened from {firsts[0]}/10 to {firsts[-1]}/10 across sessions")
    return {"sessions": rows, "baseline_decision": decision, "baseline_reasons": reasons}


# ----------------------------------------------------------------------------- minimum context for the model

def _clip(s, n=1200):
    s = str(s or "").strip()
    return s if len(s) <= n else s[:n] + "…"


def _strength(extra: dict) -> str:
    if isinstance(extra.get("mmt"), str):
        return _clip(extra["mmt"], 1000)
    rows = [r for r in (extra.get("mmt") if isinstance(extra.get("mmt"), list) else []) if isinstance(r, dict)]
    lines = [f"{r.get('muscle') or 'Muscle'}: " + ", ".join(f"{k} {r[k]}" for k in ("left", "right", "grade") if r.get(k))
             for r in rows if any(r.get(k) for k in ("left", "right", "grade"))]
    if extra.get("mmt_normal") is True:
        lines.insert(0, "All tested muscles within normal limits")
    return _clip("; ".join(lines), 1000)


def for_ai(ctx: dict, resources: dict, fl: dict) -> dict:
    p, a = ctx["patient"], ctx["assessment"] or {}
    g = ctx.get("goals") or {}
    ae = _assessment_extra(a)
    out = {
        "patient": {"age": p.get("age"), "gender": p.get("gender") or "not recorded",
                    "occupation": _clip(p.get("occupation"), 120) or "not recorded",
                    "medical_history": _clip(p.get("medical_history")) or "not recorded",
                    "medications": _clip(p.get("medications"), 400) or "not recorded"},
        "assessment": {k: _clip(a.get(k)) or "not recorded" for k in (
            "chief_complaint", "onset", "symptoms", "posture_observation", "range_of_motion",
            "special_tests", "functional_limitations")},
        "goals": {"short_term": _clip(g.get("short_term_goals") or ae.get("goals")) or "not recorded",
                  "long_term": _clip(g.get("long_term_goals")) or "not recorded"},
        "clinic": {
            "equipment": [e["name"] for e in resources["equipment"]] or ["NONE - body weight and household items only"],
            "services": resources["services"] or ["not recorded"],
            "facilities": resources["facilities"],
            "treatment_rooms": resources["treatment_rooms"],
            "physiotherapists": resources["staff_counts"].get("physiotherapists", 0),
            "rehab_assistants": resources["staff_counts"].get("rehab_assistants", 0),
            "session_minutes": resources["session_minutes"],
            "home_visits": resources["home_visit"],
        },
        "safety_flags": {"red_flags": fl["red_flags"], "missing": fl["missing"], "conflicts": fl["conflicts"]},
    }
    out["assessment"]["pain_score"] = a["pain_score"] if a.get("pain_score") is not None else "not recorded"
    out["assessment"]["pain_types"] = a.get("pain_types") or []
    if ae:
        for k in FORM_ANSWERS:
            if ae.get(k) not in (None, "", []):
                # What a recording or a sheet says beside the form's boxes is all in the extra details
                out["assessment"][k] = _clip(ae[k], 6000 if k == "doctor_notes" and _note_rows(a) else 600)
        strength = _strength(ae)
        if strength:
            out["assessment"]["muscle_strength"] = strength
        for k in ("rom_rows", "functional_rows", "outcome_measures"):
            if ae.get(k):
                out["assessment"][k] = ae[k] if len(str(ae[k])) < 1500 else str(ae[k])[:1500]
    if _note_rows(a):
        out["assessment"] = anonymous(out["assessment"], p.get("full_name", ""))
    return out


def anonymous(value, name: str):
    """A recording or a sheet can hold the patient's name or phone number. The model never needs them."""
    if isinstance(value, dict):
        return {k: anonymous(v, name) for k, v in value.items()}
    if isinstance(value, list):
        return [anonymous(v, name) for v in value]
    if not isinstance(value, str):
        return value
    for word in re.findall(r"\w{3,}", name or ""):
        value = re.sub(rf"\b{re.escape(word)}\b", "the patient", value, flags=re.I)
    value = re.sub(r"[\w.+-]+@[\w-]+\.[\w.]+", "[email]", value)
    return re.sub(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)", "[phone]", value)


def strip_ids(d: Dict) -> Dict:
    return {k: v for k, v in d.items() if k not in ("id", "patient_id", "clinic_id")}
