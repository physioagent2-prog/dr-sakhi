"""Request and response models. These also drive the OpenAPI document at /api/docs."""

from datetime import date as Date
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

PASSWORD_RULES = (
    "at least 8 characters, an uppercase letter, a lowercase letter, a number and a special character (@ # $ ! % * ? & …)"
)


def check_password_strength(v: str) -> str:
    """Same rules as the Cognito password policy and the live checklist on the sign-up screen."""
    if any(c.isspace() for c in v):
        raise ValueError("Password cannot contain spaces.")
    ok = (
        len(v) >= 8
        and any(c.isupper() for c in v)
        and any(c.islower() for c in v)
        and any(c.isdigit() for c in v)
        and any(not c.isalnum() and not c.isspace() for c in v)
    )
    if not ok:
        raise ValueError("Password needs " + PASSWORD_RULES)
    return v


AppointmentStatus = Literal["Pending", "Confirmed", "Completed", "Missed", "Cancelled"]
TIME_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"


# ---------- auth ----------

class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(default="", max_length=120, description="Not asked with `joining`: the clinic wrote it already")
    phone: str = Field(default="", max_length=30)
    clinic_name: str = Field(default="", max_length=200)
    joining: bool = Field(default=False, description="'My clinic added me': they never get a clinic of their own by signing in")

    @field_validator("password")
    @classmethod
    def _strong_enough(cls, v: str) -> str:
        return check_password_strength(v)

    @model_validator(mode="after")
    def _named(self):
        self.full_name = self.full_name.strip()
        if not self.full_name and not self.joining:
            raise ValueError("Enter your full name")
        return self


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class User(BaseModel):
    id: str
    email: EmailStr
    full_name: str
    phone: str = ""
    clinic_name: str = ""
    role: str
    created_at: str
    # The clinic this sign-in works in and the user's role there (owner, admin, doctor, staff)
    clinic_id: str = ""
    clinic_role: str = ""
    # What they may do there: {designation, title, permissions, version}, see app/permissions.py
    access: dict = {}
    # The in-app guided tour's state for this user (status, last step, help tips seen). Empty = never started.
    onboarding: dict = {}
    # Without a clinic: "team" = their clinic has to add their email first, "ask" = first Google sign-in, they say it themselves
    start: str = ""


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: User
    session_id: str = ""
    # Only for the Android app (header X-Client: android). Browsers get it as an HttpOnly cookie instead.
    refresh_token: Optional[str] = None
    choose_clinic: bool = Field(default=False, description="No clinic is open yet. GET /api/auth/clinics: several = choose one with "
                                "POST /api/auth/clinics/choose. None = no clinic added them yet (user.start), or they start their "
                                "own with POST /api/auth/clinics/own. Nothing else is open until then.")


class ClinicCard(BaseModel):
    """One of the clinics a person may open."""
    clinic_id: str
    name: str
    owner_name: str = ""
    designation: str = Field(default="", description="What this person is in that clinic, as people read it")
    logo: str = Field(default="", description="data: URL; empty = no logo")
    own_mark: bool = False
    invited: bool = Field(default=False, description="The clinic added their email; they join it by opening it")
    current: bool = False


class ClinicPick(BaseModel):
    clinic_id: str = Field(min_length=1, max_length=64)


class OwnClinic(BaseModel):
    clinic_name: str = Field(min_length=2, max_length=200)
    full_name: str = Field(default="", max_length=120, description="For somebody whose account has no name yet")

    @field_validator("clinic_name")
    @classmethod
    def _written(cls, v: str) -> str:
        if len(v.strip()) < 2:
            raise ValueError("Enter your clinic name")
        return v.strip()


class ClinicSwitched(BaseModel):
    """The device is signed out. The next sign-in of this person opens the clinic they picked."""
    clinic_id: str
    name: str
    email: str


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = Field(default=None, description="Android only; browsers send the cookie")


class PasswordCheck(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class LogoutAllRequest(BaseModel):
    keep_current: bool = False


class SessionInfo(BaseModel):
    id: str
    device: str
    client: str
    ip: str = ""
    created_at: str
    last_active_at: str
    current: bool


class Me(User):
    pending_invites: List[dict] = []


class VerificationPending(BaseModel):
    """Sign up worked, but the email must be verified first. A link was emailed.
    Poll POST /api/auth/verification-status with `pending_token` to know when the link was clicked."""
    next_step: Literal["verify-email"] = "verify-email"
    email: EmailStr
    message: str
    pending_token: str


class EmailRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10, max_length=2000, description="The `t` value from the reset link")
    code: str = Field(min_length=1, max_length=20)
    new_password: str = Field(min_length=8, max_length=128)

    _strong = field_validator("new_password")(classmethod(lambda cls, v: check_password_strength(v)))


class ResetLinkCheck(BaseModel):
    token: str = Field(min_length=10, max_length=2000)


class ResetLinkInfo(BaseModel):
    email_hint: str


class PendingToken(BaseModel):
    pending_token: str = Field(min_length=10, max_length=2000)


class VerificationStatus(BaseModel):
    verified: bool


class EmailCheck(BaseModel):
    ok: bool
    message: str = ""


class MessageResponse(BaseModel):
    message: str


class OnboardingState(BaseModel):
    """Where this user is in the in-app guided tour. UI state only, never patient data."""
    status: Literal["not_started", "in_progress", "skipped", "completed"] = "not_started"
    step: int = Field(default=0, ge=0, le=50)
    tour: str = Field(default="", max_length=20, description="Which tour `step` belongs to: they differ per kind of user")
    # Screens whose one-time help tip the user has already dismissed, e.g. "assessment"
    tips_seen: List[str] = Field(default=[], max_length=30)
    updated_at: str = Field(default="", max_length=40)

    @field_validator("tips_seen")
    @classmethod
    def _tips(cls, v: List[str]) -> List[str]:
        out = []
        for t in v:
            t = str(t)[:40]
            if t and t not in out:
                out.append(t)
        return out


class UpdateProfileRequest(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=30)
    onboarding: Optional[OnboardingState] = None


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)

    _strong = field_validator("new_password")(classmethod(lambda cls, v: check_password_strength(v)))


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
    extra: Optional[dict] = Field(default=None, description="Free-form data kept for the client, e.g. the Android app's clinical snapshot")


class PatientUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    date_of_birth: Optional[Date] = None
    gender: Optional[Literal["Male", "Female", "Other", ""]] = None
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[EmailStr] = None
    address: Optional[str] = Field(default=None, max_length=300)
    occupation: Optional[str] = Field(default=None, max_length=120)
    medical_history: Optional[str] = Field(default=None, max_length=5000)
    extra: Optional[dict] = None
    version: Optional[int] = Field(default=None, description="The version you loaded; 409 stale_version if it changed")


class Patient(PatientIn):
    model_config = ConfigDict(extra="ignore")
    id: str
    created_by: str
    created_at: str
    updated_at: str
    updated_by: str = ""
    version: int = 0


# ---------- appointments ----------

class AppointmentIn(BaseModel):
    patient_id: str
    date: Optional[Date] = Field(default=None, description="Leave out, with time, for a request not scheduled yet")
    time: Optional[str] = Field(default=None, pattern=TIME_PATTERN, description="24h time, HH:MM")
    session_type: str = Field(default="Initial Assessment", max_length=80)
    session_number: int = Field(default=1, ge=1, le=999)
    status: Literal["Pending", "Confirmed"] = "Pending"
    notes: str = Field(default="", max_length=2000)
    extra: Optional[dict] = None
    staff_id: str = Field(default="", max_length=64, description="Who takes it: an id from /appointments/options")

    @model_validator(mode="after")
    def _schedule_rules(self):
        if (self.date is None) != (self.time is None):
            raise ValueError("Give both date and time, or neither")
        if self.date is None and self.status == "Confirmed":
            raise ValueError("A confirmed appointment needs a date and time")
        return self


class AppointmentUpdate(BaseModel):
    date: Optional[Date] = None
    time: Optional[str] = Field(default=None, pattern=TIME_PATTERN)
    session_type: Optional[str] = Field(default=None, max_length=80)
    session_number: Optional[int] = Field(default=None, ge=1, le=999)
    status: Optional[AppointmentStatus] = None
    notes: Optional[str] = Field(default=None, max_length=2000)
    extra: Optional[dict] = None
    staff_id: Optional[str] = Field(default=None, max_length=64, description='"" = nobody chosen')
    version: Optional[int] = None


class AppointmentRestore(BaseModel):
    """Optional body for restoring from the trash. Empty = back to its old date and time.
    It is scheduled again, or waits for a time if it never had one.
    date + time = restore into a new slot (when the old one is taken or past).
    unschedule = restore without a date and time, so the patient waits for one."""

    date: Optional[Date] = None
    time: Optional[str] = Field(default=None, pattern=TIME_PATTERN)
    status: Literal["Pending", "Confirmed"] = "Confirmed"
    unschedule: bool = False


class Appointment(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    patient_id: str
    patient_name: str
    date: str = Field(default="", description="Empty for a request not scheduled yet")
    time: str = ""
    session_type: str
    session_number: int
    status: AppointmentStatus
    notes: str = ""
    created_at: str
    updated_at: str
    cancelled_at: Optional[str] = None
    # Unix time when a cancelled appointment is deleted for good (the clinic's trash_days after cancelling)
    expires_at: Optional[int] = None
    extra: Optional[dict] = None
    staff_id: str = ""
    staff_name: str = ""
    duration_minutes: int = Field(default=0, description="0 = made before staff could be chosen")
    plan_id: str = Field(default="", description="The treatment plan it belongs to")
    version: int = 0


class ClinicHours(BaseModel):
    opening_time: str = ""
    closing_time: str = ""
    break_start: str = ""
    break_end: str = ""
    working_days: List[str] = []
    holidays: List[str] = []
    session_minutes: int


class Member(BaseModel):
    id: str
    user_id: str = ""
    name: str
    role: str = ""
    designation: str = ""
    qualification: str = ""
    booked_this_week: int = Field(default=0, description="Appointments in the next 7 days")


class SchedulingOptions(BaseModel):
    hours: ClinicHours
    members: List[Member]


class CancelPreview(BaseModel):
    patient_goes_too: bool = Field(description="The patient has nothing else, so their details go to the trash as well")
    expires_at: int = Field(description="Unix time when it would be deleted for good if cancelled now")


class PatientProfile(BaseModel):
    patient: Patient
    appointments: List[Appointment]


# ---------- clinical records ----------

class AssessmentIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    version: Optional[int] = Field(default=None, description="The version you loaded; 409 stale_version if it changed")
    chief_complaint: str = Field(default="", max_length=2000)
    pain_score: Optional[int] = Field(default=None, ge=0, le=10, description="null = not recorded")
    onset: str = Field(default="", max_length=500)
    pain_types: List[str] = []
    symptoms: str = Field(default="", max_length=2000)
    posture_observation: str = Field(default="", max_length=2000)
    range_of_motion: str = Field(default="", max_length=2000)
    special_tests: str = Field(default="", max_length=2000)
    functional_limitations: str = Field(default="", max_length=2000)
    transcript: str = Field(default="", max_length=60000)
    # draft = saved part-way to finish later; completed = done. Old records without it count as completed.
    status: Literal["draft", "completed"] = "completed"
    # How it was filled: manual form, voice (audio script) or a scanned paper sheet
    entry_mode: Literal["manual", "voice", "scan"] = "manual"
    extra: Optional[dict] = None


class SessionPlanIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    version: Optional[int] = Field(default=None, description="The version you loaded; 409 stale_version if it changed")
    short_term_goals: str = Field(default="", max_length=2000)
    long_term_goals: str = Field(default="", max_length=2000)
    frequency: str = Field(default="", max_length=120)
    duration_weeks: Optional[int] = Field(default=None, ge=1, le=104)
    modalities: List[str] = []
    therapist_notes: str = Field(default="", max_length=5000)
    status: Literal["Active", "Completed", "Draft"] = "Active"
    extra: Optional[dict] = None


class TreatmentPlanIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    version: Optional[int] = Field(default=None, description="The version you loaded; 409 stale_version if it changed")
    appointment_id: Optional[str] = None
    content: str = Field(default="", max_length=20000)
    exercises: List[dict] = []
    status: Literal["Active", "Completed", "Draft"] = "Active"
    extra: Optional[dict] = None


class ClinicalRecord(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    patient_id: str
    session_number: int
    created_at: str
    updated_at: str
    version: int = 0


# ---------- dashboard ----------

class DashboardStats(BaseModel):
    total_patients: int
    active_patients: int
    today_appointments: int
    pending_appointments: int
    sessions_this_week: int
    today_schedule: List[Appointment]
    pending: List[Appointment]
    trash_days: int = Field(description="Days a cancelled appointment stays in the trash")


class PlanOnDashboard(BaseModel):
    """An approved treatment plan with its appointments. No clinical notes: the front desk sees the dashboard too."""
    patient_id: str
    patient_name: str
    age: Optional[int] = None
    plan_id: str
    approved_at: str = ""
    doctor_name: str = ""
    staff_name: str = ""
    duration_weeks: int = 0
    sessions_per_week: int = 0
    total_sessions: int = 0
    status: Literal["Not scheduled", "Scheduled", "In progress", "Completed"]
    upcoming: int = 0
    pending: int = 0
    completed: int = 0
    missed: int = 0
    cancelled: int = 0
    next: Optional[Appointment] = None


# ---------- AI ----------

class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    patient_id: Optional[str] = None


class ChatResponse(BaseModel):
    reply: str


class VoiceNote(BaseModel):
    id: str
    patient_id: str
    session_number: int
    transcript: str
    clinical_notes: str = ""
    fields: dict = Field(default={}, description="Answers for the assessment form, only right after recording")
    file_name: str = ""
    content_type: str = ""
    size_bytes: int = 0
    created_at: str
    created_by: str = ""


class SpokenText(BaseModel):
    text: str = Field(min_length=1, max_length=60000)
    source: Literal["voice", "scan"] = "voice"


class OrganisedText(BaseModel):
    fields: dict = Field(description="Everything in the text under the assessment form's keys; empty if it could not be sorted now")


# ---------- scanned assessment sheets ----------

class ScanPageText(BaseModel):
    text: str = Field(default="", max_length=8000)
    confidence: float = Field(default=0, ge=0, le=1)


class ScanIn(BaseModel):
    session_number: int = Field(default=1, ge=1, le=999)
    # One entry per page, in page order: what was read on the device. The pictures are sent one by one afterwards.
    pages: List[ScanPageText] = Field(min_length=1)


class Scan(BaseModel):
    id: str
    patient_id: str
    session_number: int
    pages: List[ScanPageText]
    # Pages whose picture has arrived, e.g. [1, 2]
    saved_pages: List[int] = []
    created_at: str
    created_by: str = ""


class Health(BaseModel):
    status: str
    version: str
    environment: str
    database: str
    ai_enabled: bool
    voice_enabled: bool = False
    treatment_ai_enabled: bool = False
