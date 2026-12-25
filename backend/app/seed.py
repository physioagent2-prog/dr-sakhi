"""Demo data for local development: a login and a few patients and appointments."""

import logging
from datetime import timedelta

from . import repository
from .billing.calc import today_ist
from .security import hash_password

logger = logging.getLogger(__name__)

DEMO_EMAIL = "demo@example.com"
DEMO_PASSWORD = "Demo1234"


def seed_demo_data() -> None:
    if repository.get_user_by_email(DEMO_EMAIL):
        return
    user = repository.create_user(DEMO_EMAIL, hash_password(DEMO_PASSWORD), "Demo Therapist", "", "Admin")
    member = repository.resolve_clinic(user)
    repo = repository.ClinicRepo(member["clinic_id"], user["id"])
    today = today_ist()
    patients = [
        {"full_name": "Asha Mehta", "gender": "Female", "phone": "+91 98250 11111", "date_of_birth": "1988-04-12",
         "occupation": "Teacher", "medical_history": "Lower back pain for 3 months"},
        {"full_name": "Rohan Shah", "gender": "Male", "phone": "+91 98250 22222", "date_of_birth": "1975-09-30",
         "occupation": "Driver", "medical_history": "Right knee replacement, 6 weeks post-op"},
        {"full_name": "Meera Iyer", "gender": "Female", "phone": "+91 98250 33333", "date_of_birth": "1996-01-05",
         "occupation": "Software engineer", "medical_history": "Neck stiffness from desk work"},
    ]
    created = [repo.create_patient({"email": None, "address": "", **p}, user["id"]) for p in patients]
    bookings = [
        (created[0], today, "09:30", "Confirmed", "Initial Assessment", 1),
        (created[1], today, "11:00", "Confirmed", "Follow-up", 4),
        (created[2], today + timedelta(days=1), "16:00", "Pending", "Initial Assessment", 1),
    ]
    for patient, day, time, status, session_type, number in bookings:
        repo.create_appointment(
            {"patient_id": patient["id"], "date": day.isoformat(), "time": time, "status": status,
             "session_type": session_type, "session_number": number, "notes": ""},
            patient_name=patient["full_name"],
        )
    logger.info("[seed] Demo login: %s / %s", DEMO_EMAIL, DEMO_PASSWORD)
