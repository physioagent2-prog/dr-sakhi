"""Made-up records for the preview and the sample PDF, printed with SAMPLE in the corner. Never saved, never sent to anyone."""

from datetime import timedelta
from typing import Optional

from ..billing import calc
from ..billing.calc import today_ist
from . import bills, plans
from .engine import Page

PATIENT = "Sample Patient"
SAFE = {
    "warning_signs": ["Severe or sudden pain, swelling or redness", "Numbness, or a knee that gives way"],
    "precautions": ["Warm up for 5 minutes before the exercises"],
    "fall_prevention": ["Keep a chair or a wall within reach"],
    "pain_monitoring": "Pain up to 3 out of 10 is fine. Do less the next day when it is more.",
}


def _exercise(name: str, setting: str, dose: str, how: list, care: str) -> dict:
    return {
        "name": name,
        "setting": setting,
        "purpose": "Makes the front of the thigh stronger, so that stairs get easier.",
        "how": how,
        "dose": dose,
        "frequency": "Once a day",
        "rest": "30 seconds",
        "equipment": "Resistance band",
        "precautions": care,
        "easier": "Fewer repetitions",
        "harder": "A stronger band",
    }


def treatment(pad: dict) -> dict:
    today = today_ist()
    visits = [
        {
            "session_number": n + 1,
            "date": (today + timedelta(days=3 * n + 1)).isoformat(),
            "time": "16:30",
            "status": "Confirmed",
            "staff_name": "Sample Staff",
        }
        for n in range(3)
    ]
    doctor = {
        "name": pad.get("doctor") or "Dr. Sample",
        "credentials": pad.get("qualification") or "Physiotherapist",
        "registration": "REG 0000",
    }
    return {
        "patient": {"name": PATIENT, "age": 52, "gender": "Female", "phone": "+91 90000 00000", "patient_id": "A1B2C3D4"},
        "dates": {"assessment": (today - timedelta(days=2)).isoformat(), "plan": today.isoformat()},
        "staff": {"name": "Sample Staff", "designation": "Physiotherapist"},
        "summary": "Pain in the right knee on stairs for three months, with weak thigh muscles and a slightly stiff knee.",
        "findings": ["Knee bends to 110 degrees", "Thigh strength 4 out of 5 on the right"],
        "goals": {"short_term": ["Climb one floor with pain below 3 out of 10"], "long_term": ["Walk 5 km without pain"]},
        "schedule": {"duration_weeks": 6, "sessions_per_week": 2, "estimated_sessions": 12, "session_minutes": 60},
        "outcome_measures": ["Pain on stairs, 0 to 10", "How often you can stand up from a chair in 30 seconds"],
        "phases": [
            {
                "name": "Phase 1: Less pain",
                "weeks": "Week 1-2",
                "focus": "Calm the knee",
                "goals": ["Less pain and swelling"],
                "move_on_when": ["Pain at rest is gone"],
            },
            {
                "name": "Phase 2: Strength",
                "weeks": "Week 3-6",
                "focus": "Build up the thigh",
                "goals": ["Stronger thigh", "Better balance"],
                "move_on_when": ["10 good squats"],
            },
        ],
        "clinic_exercises": [
            _exercise(
                "Mini squat",
                "clinic",
                "3 sets, 10 reps",
                ["Stand with your feet apart.", "Bend your knees a little and come up slowly."],
                "Stop if the knee gives way.",
            )
        ],
        "home_programme": {
            "instructions": "Do these on the days without a session.",
            "frequency": "Once a day",
            "duration": "6 weeks",
            "precautions": ["Never hold your breath"],
            "exercises": [
                _exercise(
                    "Straight leg raise",
                    "home",
                    "3 sets, 12 reps",
                    ["Lie on your back with one knee bent.", "Lift the straight leg and hold for 5 seconds."],
                    "Keep your back flat.",
                ),
                _exercise(
                    "Heel slide",
                    "home",
                    "2 sets, 15 reps",
                    ["Lie on your back.", "Slide your heel towards you and back."],
                    "Move without force.",
                ),
            ],
        },
        "safety": SAFE,
        "appointments": visits,
        "notes": "Bring comfortable shoes to every session.",
        "doctor": doctor,
        "footer": "This plan is for the patient named above.",
    }


def appointment(pad: dict) -> dict:
    today, plan = today_ist(), treatment(pad)
    return {
        "patient": plan["patient"],
        "minutes": 60,
        "goal": "Climb stairs without pain",
        "instructions": ["Please come 10 minutes before your time and wear comfortable clothes.", *SAFE["precautions"]],
        "care": {
            "doctor_name": plan["doctor"]["name"],
            "doctor_designation": plan["doctor"]["credentials"],
            "staff_id": "s1",
            "staff_name": "Sample Staff",
            "staff_designation": "Physiotherapist",
            "duration_weeks": 4,
            "sessions_per_week": 2,
            "total_sessions": 8,
            "fee_paise": 100000,
        },
        "appointments": [
            {
                "session_number": n + 1,
                "date": (today + timedelta(days=1 + n // 2 * 7 + n % 2 * 3)).isoformat() if n < 7 else "",
                "time": "16:30" if n < 7 else "",
                "staff_id": "s1",
                "staff_name": "Sample Staff",
                "status": "Confirmed" if n < 7 else "Pending",
            }
            for n in range(8)
        ],
    }


def bill(pad: dict, settings: dict) -> dict:
    """Worked out by the billing system like a real invoice, with the clinic's own billing settings."""
    from ..billing import service

    today = today_ist()
    taxed = settings.get("gst_mode") == "registered"

    def line(what: str, days: int, rupees: int, off: int = 0) -> dict:
        return {
            "description": what,
            "category": "Physiotherapy",
            "date": (today - timedelta(days=days)).isoformat(),
            "quantity": 1,
            "rate_paise": rupees * 100,
            "sac": "999312" if taxed else "",
            "session_ref": "",
            "service_id": "",
            "discount_paise": off * 100,
            "tax_treatment": "taxable" if taxed else "not_set",
            "tax_rate_bp": 1800 if taxed else 0,
        }

    lines = [line("Assessment", 9, 200), line("Treatment session", 6, 1000), line("Treatment session", 2, 1000, 100)]
    data = {
        "lines": lines,
        "discount": None,
        "place_of_supply": settings.get("state_code", ""),
        "billing_name": PATIENT,
        "billing_address": "12 Sample Road, Sample City",
        "buyer_gstin": "",
        "notes": "Please bring this invoice to your next visit.",
    }
    worked = service.work_out(settings, data)
    profile = {
        "clinic": {
            k: pad.get(v) or ""
            for k, v in (("name", "clinic"), ("address", "address"), ("phone", "phone"), ("email", "email"), ("website", "website"))
        },
        "credentials": {"registration_number": pad.get("registration") or ""},
    }
    body = service.with_parties(
        settings,
        profile,
        {"id": "a1b2c3d4", "full_name": PATIENT, "phone": "+91 90000 00000", "email": "patient@example.com"},
        data,
        worked,
    )
    total, paid = worked["totals"]["total_paise"], 100000
    year, number = calc.financial_year(today), settings.get("invoice_prefix") or "INV"
    payment = {
        "id": "p1",
        "status": "received",
        "receipt_number": f"{settings.get('receipt_prefix') or 'RCT'}/{year}/0001",
        "receipt_date": today.isoformat(),
        "paid_on": today.isoformat(),
        "method": "upi",
        "reference": "000011112222",
        "amount_paise": paid,
        "balance_after_paise": total - paid,
        "note": "",
        "created_by": pad.get("me") or "",
    }
    head = {
        "id": "sample",
        "status": "issued",
        "number": f"{number}/{year}/0001",
        "title": worked["title"],
        "invoice_date": today.isoformat(),
        "due_date": (today + timedelta(days=7)).isoformat(),
        "total_paise": total,
        "paid_paise": paid,
        "balance_paise": total - paid,
        "payment_status": "partially_paid",
        "replaces_number": "",
        "cancel_reason": "",
    }
    return {
        **body,
        "head": head,
        "payments": [payment],
        "credit_note": None,
        "other_dues": [],
        "other_dues_paise": 0,
        "payable_paise": total - paid,
    }


def page(kind: str, pad: dict, settings: Optional[dict] = None) -> Page:
    if kind == "treatment":
        return plans.treatment_plan(treatment(pad), today_ist().isoformat(), pad, sample=True)
    if kind == "appointment":
        return plans.appointment_plan(appointment(pad), pad, sample=True)
    d = bill(pad, settings or {})
    return bills.invoice(d, pad, sample=True) if kind == "invoice" else bills.receipt(d, d["payments"][0], pad, sample=True)
