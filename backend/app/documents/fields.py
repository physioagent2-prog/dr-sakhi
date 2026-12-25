"""The placeholders of the documents: {{patient_name}} becomes the patient's name. The values come from the same records as the
document itself; one without a value is printed as nothing."""

import re
from typing import Dict, List

from ..billing.calc import rupees

# group, placeholder, what it is, the documents that have it (t = treatment, a = appointment, i = invoice, r = receipt)
FIELDS = (
    ("Clinic", "clinic_name", "Clinic name", "tair"),
    ("Clinic", "clinic_address", "Clinic address", "tair"),
    ("Clinic", "clinic_phone", "Clinic phone", "tair"),
    ("Clinic", "clinic_email", "Clinic email", "tair"),
    ("Clinic", "clinic_website", "Clinic website", "tair"),
    ("Clinic", "clinic_tagline", "Clinic tagline", "tair"),
    ("Clinic", "today", "Today's date", "tair"),
    ("Patient", "patient_name", "Patient's name", "tair"),
    ("Patient", "patient_age", "Patient's age", "ta"),
    ("Patient", "patient_gender", "Patient's gender", "ta"),
    ("Patient", "patient_phone", "Patient's phone", "tair"),
    ("Patient", "patient_id", "Patient ID", "tir"),
    ("Doctor and staff", "doctor_name", "Doctor's name", "ta"),
    ("Doctor and staff", "doctor_qualification", "Doctor's qualification", "ta"),
    ("Doctor and staff", "staff_name", "Treating staff", "ta"),
    ("Treatment", "treatment_duration", "Length of the treatment", "ta"),
    ("Treatment", "total_sessions", "Total sessions", "ta"),
    ("Treatment", "sessions_per_week", "Sessions per week", "ta"),
    ("Treatment", "session_length", "Length of a session", "ta"),
    ("Treatment", "assessment_date", "Assessment date", "t"),
    ("Treatment", "plan_date", "Plan date", "t"),
    ("Appointments", "appointment_date", "Date of the next appointment", "a"),
    ("Appointments", "appointment_time", "Time of the next appointment", "a"),
    ("Appointments", "last_appointment_date", "Date of the last appointment", "a"),
    ("Bill", "invoice_number", "Invoice number", "ir"),
    ("Bill", "invoice_date", "Invoice date", "ir"),
    ("Bill", "due_date", "Due date", "i"),
    ("Bill", "total_amount", "Invoice total", "ir"),
    ("Bill", "amount_paid", "Amount paid", "ir"),
    ("Bill", "outstanding_balance", "Balance still to pay", "ir"),
    ("Payment", "receipt_number", "Receipt number", "r"),
    ("Payment", "payment_date", "Payment date", "r"),
    ("Payment", "payment_method", "Payment method", "r"),
    ("Payment", "transaction_id", "Transaction reference", "r"),
)

LETTER = {"treatment": "t", "appointment": "a", "invoice": "i", "receipt": "r"}
NAMES: Dict[str, List[str]] = {kind: [name for _, name, _, where in FIELDS if letter in where] for kind, letter in LETTER.items()}
_ONE = re.compile(r"\{\{([^{}]*)\}\}")


def clean(name: str) -> str:
    return re.sub(r"[\s-]+", "_", name.strip().lower())


def fill(text: str, values: Dict[str, str]) -> str:
    """Once over the text, so a patient's name with {{ }} in it stays what it is."""
    return _ONE.sub(lambda m: values.get(clean(m[1]), ""), text)


def library(kind: str) -> List[dict]:
    return [{"group": group, "id": name, "label": label} for group, name, label, where in FIELDS if LETTER[kind] in where]


def values(kind: str, d: dict, pad: dict, design: dict) -> Dict[str, str]:
    from ..billing.calc import today_ist
    from . import words
    from .catalog import KINDS

    language, dates = design["language"], design["dates"] or KINDS[kind].dates

    def day(value) -> str:
        return words.day(value, dates, language) if value else ""

    def count(value, one: str, many: str) -> str:
        return f"{value} {words.say(one if str(value) == '1' else many, language)}" if value else ""

    p = d.get("patient") or {}
    out = {
        "clinic_name": pad.get("clinic"),
        "clinic_address": pad.get("address"),
        "clinic_phone": pad.get("phone"),
        "clinic_email": pad.get("email"),
        "clinic_website": pad.get("website"),
        "clinic_tagline": pad.get("tagline"),
        "today": day(today_ist().isoformat()),
        "patient_name": p.get("name"),
        "patient_phone": p.get("phone"),
    }
    if kind in ("treatment", "appointment"):
        care, plan = d.get("care") or {}, d.get("schedule") or {}
        doctor = d.get("doctor") or {}
        out.update(
            {
                "patient_age": count(p.get("age"), "year", "years"),
                "patient_gender": words.say(p.get("gender") or "", language),
                "patient_id": p.get("patient_id"),
                "doctor_name": care.get("doctor_name") or doctor.get("name"),
                "staff_name": care.get("staff_name") or (d.get("staff") or {}).get("name"),
                "doctor_qualification": care.get("doctor_designation") or doctor.get("credentials"),
                "treatment_duration": count(care.get("duration_weeks") or plan.get("duration_weeks"), "week", "weeks"),
                "total_sessions": care.get("total_sessions") or plan.get("estimated_sessions"),
                "sessions_per_week": care.get("sessions_per_week") or plan.get("sessions_per_week"),
                "session_length": count(d.get("minutes") or plan.get("session_minutes"), "minute", "minutes"),
            }
        )
        if kind == "treatment":
            out.update(
                {"assessment_date": day((d.get("dates") or {}).get("assessment")), "plan_date": day((d.get("dates") or {}).get("plan"))}
            )
        else:
            booked = sorted((a["date"], a.get("time") or "") for a in d.get("appointments") or [] if a.get("date"))
            coming = [a for a in booked if a[0] >= today_ist().isoformat()] or booked[-1:]
            if coming:
                out.update(
                    {
                        "appointment_date": day(coming[0][0]),
                        "last_appointment_date": day(booked[-1][0]),
                        "appointment_time": words.clock(coming[0][1], design["times"]) if coming[0][1] else "",
                    }
                )
    else:
        head, paid = d["head"], d.get("payment") or {}
        out.update(
            {
                "patient_id": p["id"][:8].upper(),
                "invoice_number": head["number"],
                "invoice_date": day(head["invoice_date"]),
                "due_date": day(head["due_date"]),
                "total_amount": rupees(head["total_paise"]),
                "amount_paid": rupees(head["paid_paise"]),
                "outstanding_balance": rupees(head["balance_paise"]),
            }
        )
        if paid:
            from ..billing.service import PAYMENT_METHODS

            out.update(
                {
                    "receipt_number": paid["receipt_number"],
                    "payment_date": day(paid["paid_on"]),
                    "transaction_id": paid["reference"],
                    "payment_method": words.say(PAYMENT_METHODS[paid["method"]], language),
                    "amount_paid": rupees(paid["amount_paise"]),
                    "outstanding_balance": rupees(paid["balance_after_paise"]),
                }
            )
    return {k: str(v) for k, v in out.items() if v not in (None, "")}
