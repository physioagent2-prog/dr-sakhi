"""Request and response models. These also drive the OpenAPI document at /api/docs."""

from datetime import date as Date
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

AppointmentStatus = Literal["Pending", "Confirmed", "Completed", "Cancelled"]
TIME_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"


# ---------- auth ----------

class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(default="", max_length=30)

    @field_validator("password")
    @classmethod
    def _strong_enough(cls, v: str) -> str:
        if not any(c.isdigit() for c in v) or not any(c.isalpha() for c in v):
            raise ValueError("Password needs at least one letter and one number")
        return v


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class User(BaseModel):
    id: str
    email: EmailStr
    full_name: str
    phone: str = ""
    role: str
    created_at: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: User


class UpdateProfileRequest(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=30)


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


# ---------- patients ----------

class PatientIn(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)
    date_of_birth: Optional[Date] = None
    gender: Literal["Male", "Female", "Other", ""] = ""
    phone: str = Field(default="", max_length=30)
    email: Optional[EmailStr] = None
    address: str = Field(default="", max_length=300)
    occupation: str = Field(default="", max_length=120)
    medical_history: str = Field(default="", max_length=5000)


class PatientUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    date_of_birth: Optional[Date] = None
    gender: Optional[Literal["Male", "Female", "Other", ""]] = None
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[EmailStr] = None
    address: Optional[str] = Field(default=None, max_length=300)
    occupation: Optional[str] = Field(default=None, max_length=120)
    medical_history: Optional[str] = Field(default=None, max_length=5000)


class Patient(PatientIn):
    model_config = ConfigDict(extra="ignore")
    id: str
    created_by: str
    created_at: str
    updated_at: str


# ---------- appointments ----------

class AppointmentIn(BaseModel):
    patient_id: str
    date: Date
    time: str = Field(pattern=TIME_PATTERN, description="24h time, HH:MM")
    session_type: str = Field(default="Initial Assessment", max_length=80)
    session_number: int = Field(default=1, ge=1, le=999)
    status: Literal["Pending", "Confirmed"] = "Pending"
    notes: str = Field(default="", max_length=2000)


class AppointmentUpdate(BaseModel):
    date: Optional[Date] = None
    time: Optional[str] = Field(default=None, pattern=TIME_PATTERN)
    session_type: Optional[str] = Field(default=None, max_length=80)
    session_number: Optional[int] = Field(default=None, ge=1, le=999)
    status: Optional[AppointmentStatus] = None
    notes: Optional[str] = Field(default=None, max_length=2000)


class Appointment(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    patient_id: str
    patient_name: str
    date: str
    time: str
    session_type: str
    session_number: int
    status: AppointmentStatus
    notes: str = ""
    created_at: str
    updated_at: str
    cancelled_at: Optional[str] = None


class PatientProfile(BaseModel):
    patient: Patient
    appointments: List[Appointment]


# ---------- clinical records ----------

class AssessmentIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    chief_complaint: str = Field(default="", max_length=2000)
    pain_score: int = Field(default=0, ge=0, le=10)
    onset: str = Field(default="", max_length=500)
    pain_types: List[str] = []
    symptoms: str = Field(default="", max_length=2000)
    posture_observation: str = Field(default="", max_length=2000)
    range_of_motion: str = Field(default="", max_length=2000)
    special_tests: str = Field(default="", max_length=2000)
    functional_limitations: str = Field(default="", max_length=2000)
    transcript: str = Field(default="", max_length=20000)
    extra: Optional[dict] = None


class SessionPlanIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    short_term_goals: str = Field(default="", max_length=2000)
    long_term_goals: str = Field(default="", max_length=2000)
    frequency: str = Field(default="", max_length=120)
    duration_weeks: Optional[int] = Field(default=None, ge=1, le=104)
    modalities: List[str] = []
    therapist_notes: str = Field(default="", max_length=5000)
    status: Literal["Active", "Completed", "Draft"] = "Active"


class TreatmentPlanIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    appointment_id: Optional[str] = None
    content: str = Field(default="", max_length=20000)
    exercises: List[dict] = []
    status: Literal["Active", "Completed", "Draft"] = "Active"


class ClinicalRecord(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    patient_id: str
    session_number: int
    created_at: str
    updated_at: str


# ---------- dashboard ----------

class DashboardStats(BaseModel):
    total_patients: int
    active_patients: int
    today_appointments: int
    pending_appointments: int
    sessions_this_week: int
    today_schedule: List[Appointment]
    pending: List[Appointment]


# ---------- AI ----------

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    patient_id: Optional[str] = None


class ChatResponse(BaseModel):
    reply: str


class Health(BaseModel):
    status: str
    version: str
    environment: str
    database: str
    ai_enabled: bool
