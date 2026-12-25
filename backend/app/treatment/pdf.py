"""The treatment plan and the appointment plan as PDFs; how they look is in documents/."""

from typing import List, Optional

from ..documents import plans


def build_pdf(d: dict, approved_on: str = "", pad: Optional[dict] = None) -> bytes:
    return bytes(plans.treatment_plan(d, approved_on, pad).output())


def appointment_plan_pdf(d: dict, pad: Optional[dict] = None) -> bytes:
    """Every date and time of the treatment, for the patient or the staff member. `d` comes from the saved records."""
    return bytes(plans.appointment_plan(d, pad).output())


def exercise_names(d: dict) -> List[str]:
    return [e.get("name") or "" for e in [*(d.get("clinic_exercises") or []), *((d.get("home_programme") or {}).get("exercises") or [])]]
