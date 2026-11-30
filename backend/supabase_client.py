"""Supabase client helper for PhysioApp.

Provides a thin wrapper around the supabase-py client.
Column names match the actual Supabase schema:

  patients:     id, full_name, dob, gender, phone, address, occupation,
                medical_history, session_number, clinical_snapshot,
                created_by, created_at
  appointments: id, patient_id, date, time, session_type, session_number,
                status, notes, clinical_snapshot, created_by, created_at, updated_at
  sessions:     id, patient_id, therapist_id, start_time, end_time, notes,
                created_by, created_at
  treatments:   id, session_id, description, performed_at, created_by, created_at
"""

from typing import Any, Dict, List, Optional

from supabase import create_client, Client
from backend.config import settings

SUPABASE_URL = settings.SUPABASE_URL
SUPABASE_KEY = settings.SUPABASE_KEY

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)


def get_supabase() -> Client:
    """Return the singleton Supabase client instance."""
    return supabase


# ---------------------------------------------------------------------------
# Patients
# ---------------------------------------------------------------------------

def create_patient(full_name: str, created_by: str, **kwargs) -> Dict[str, Any]:
    """Insert a new patient row.

    Extra keyword args are passed through (dob, gender, phone, address,
    occupation, medical_history, session_number, clinical_snapshot).
    Returns the inserted record as a dict.
    """
    payload = {"full_name": full_name, "created_by": created_by, **kwargs}
    resp = supabase.table("patients").insert(payload).execute()
    if not resp.data:
        raise Exception("Failed to create patient")
    return resp.data[0]


def get_patients(created_by: str) -> List[Dict[str, Any]]:
    """Return all patients belonging to the given user."""
    resp = supabase.table("patients").select("*").eq("created_by", created_by).execute()
    return resp.data or []


# ---------------------------------------------------------------------------
# Appointments
# ---------------------------------------------------------------------------

def create_appointment(
    patient_id: str,
    created_by: str,
    date: Optional[str] = None,
    time: Optional[str] = None,
    status: str = "Pending",
    **kwargs,
) -> Dict[str, Any]:
    """Insert a new appointment row.

    Extra kwargs: session_type, session_number, notes, clinical_snapshot.
    """
    payload = {
        "patient_id": patient_id,
        "created_by": created_by,
        "status": status,
        **kwargs,
    }
    if date:
        payload["date"] = date
    if time:
        payload["time"] = time
    resp = supabase.table("appointments").insert(payload).execute()
    if not resp.data:
        raise Exception("Failed to create appointment")
    return resp.data[0]


def get_appointments(created_by: str) -> List[Dict[str, Any]]:
    """Return all appointments belonging to the given user."""
    resp = (
        supabase.table("appointments")
        .select("*, patients(full_name)")
        .eq("created_by", created_by)
        .execute()
    )
    return resp.data or []


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------

def create_session(
    patient_id: str,
    therapist_id: str,
    start_time: str,
    created_by: str,
    end_time: Optional[str] = None,
    notes: Optional[str] = None,
) -> Dict[str, Any]:
    payload = {
        "patient_id": patient_id,
        "therapist_id": therapist_id,
        "start_time": start_time,
        "created_by": created_by,
    }
    if end_time:
        payload["end_time"] = end_time
    if notes:
        payload["notes"] = notes
    resp = supabase.table("sessions").insert(payload).execute()
    if not resp.data:
        raise Exception("Failed to create session")
    return resp.data[0]


# ---------------------------------------------------------------------------
# Treatments
# ---------------------------------------------------------------------------

def create_treatment(
    session_id: str,
    description: str,
    created_by: str,
    performed_at: Optional[str] = None,
) -> Dict[str, Any]:
    payload = {
        "session_id": session_id,
        "description": description,
        "created_by": created_by,
    }
    if performed_at:
        payload["performed_at"] = performed_at
    resp = supabase.table("treatments").insert(payload).execute()
    if not resp.data:
        raise Exception("Failed to create treatment")
    return resp.data[0]
