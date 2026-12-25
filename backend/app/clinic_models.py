"""Clinic profile models: what the five-step onboarding collects and the Profile page shows.

A draft can be saved with any fields missing (onboarding is resumable after a refresh or logout).
`missing_required()` lists what still has to be filled before the profile can be completed.
"""

import re
from datetime import date
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
Day = Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
PHONE_RE = re.compile(r"^\+?[0-9][0-9 \-]{6,18}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

def _clean_list(values: List[str], max_len: int = 80) -> List[str]:
    """Trim, drop blanks and case-insensitive duplicates, keep order."""
    seen, out = set(), []
    for v in values or []:
        s = str(v).strip()[:max_len]
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
    return out


class _Base(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


class ClinicInfo(_Base):
    name: str = Field(default="", max_length=150)
    type: str = Field(default="", max_length=60)
    address: str = Field(default="", max_length=300)
    city: str = Field(default="", max_length=80)
    state: str = Field(default="", max_length=80)
    pincode: str = Field(default="", max_length=12)
    phone: str = Field(default="", max_length=20)
    email: str = Field(default="", max_length=120)
    website: str = Field(default="", max_length=200)
    working_days: List[Day] = []
    opening_time: str = Field(default="", max_length=5)
    closing_time: str = Field(default="", max_length=5)
    break_start: str = Field(default="", max_length=5)
    break_end: str = Field(default="", max_length=5)
    holidays: List[str] = Field(default=[], max_length=100, description="Dates the clinic is closed, YYYY-MM-DD")

    @field_validator("holidays")
    @classmethod
    def _holidays(cls, v):
        try:
            return sorted({date.fromisoformat(d).isoformat() for d in v})
        except ValueError:
            raise ValueError("Use dates like 2027-01-26.") from None

    @field_validator("working_days")
    @classmethod
    def _days(cls, v):
        return [d for d in DAYS if d in set(v)]

    @field_validator("opening_time", "closing_time", "break_start", "break_end")
    @classmethod
    def _time(cls, v):
        if v and not TIME_RE.match(v):
            raise ValueError("Use a 24-hour time like 09:30.")
        return v

    @field_validator("phone")
    @classmethod
    def _phone(cls, v):
        if v and not PHONE_RE.match(v):
            raise ValueError("Enter a valid phone number (digits, optional +, spaces or dashes).")
        return v

    @field_validator("email")
    @classmethod
    def _email(cls, v):
        if v and not EMAIL_RE.match(v):
            raise ValueError("Enter a valid email, like clinic@example.com.")
        return v.lower()


class Services(_Base):
    selected: List[str] = Field(default=[], max_length=60)
    custom: List[str] = Field(default=[], max_length=40)

    @field_validator("selected", "custom")
    @classmethod
    def _clean(cls, v):
        return _clean_list(v)


class Infrastructure(_Base):
    treatment_rooms: int = Field(default=0, ge=0, le=500)
    consultation_rooms: int = Field(default=0, ge=0, le=500)
    area_sq_ft: int = Field(default=0, ge=0, le=1_000_000)
    amenities: List[str] = Field(default=[], max_length=60)
    custom_amenities: List[str] = Field(default=[], max_length=40)

    @field_validator("amenities", "custom_amenities")
    @classmethod
    def _clean(cls, v):
        return _clean_list(v)


class EquipmentItem(_Base):
    name: str = Field(min_length=1, max_length=80)
    category: str = Field(default="", max_length=40)
    quantity: int = Field(default=1, ge=0, le=9999)
    custom: bool = False


class StaffCounts(_Base):
    physiotherapists: int = Field(default=0, ge=0, le=999)
    doctors: int = Field(default=0, ge=0, le=999)
    rehab_assistants: int = Field(default=0, ge=0, le=999)
    support_staff: int = Field(default=0, ge=0, le=999)
    receptionists: int = Field(default=0, ge=0, le=999)
    admin_staff: int = Field(default=0, ge=0, le=999)


class StaffMember(_Base):
    name: str = Field(min_length=1, max_length=100)
    role: str = Field(min_length=1, max_length=60)
    qualification: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=20)
    email: str = Field(default="", max_length=120)
    experience_years: int = Field(default=0, ge=0, le=70)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v):
        if v and not PHONE_RE.match(v):
            raise ValueError("Enter a valid phone number.")
        return v

    @field_validator("email")
    @classmethod
    def _email(cls, v):
        if v and not EMAIL_RE.match(v):
            raise ValueError("Enter a valid email.")
        return v.lower()


class Credentials(_Base):
    registration_number: str = Field(default="", max_length=80)
    registration_authority: str = Field(default="", max_length=120)
    owner_qualification: str = Field(default="", max_length=120)
    council_registration: str = Field(default="", max_length=80)
    established_year: int = Field(default=0, ge=0, le=2100)
    gst_number: str = Field(default="", max_length=20)


class Emergency(_Base):
    first_aid_kit: bool = False
    fire_extinguisher: bool = False
    oxygen_cylinder: bool = False
    aed: bool = False
    cpr_trained_staff: bool = False
    emergency_contact: str = Field(default="", max_length=20)
    nearest_hospital: str = Field(default="", max_length=150)


class HomeVisit(_Base):
    available: bool = False
    radius_km: int = Field(default=0, ge=0, le=500)
    fee: int = Field(default=0, ge=0, le=1_000_000)


class Capacity(_Base):
    patients_per_day: int = Field(default=0, ge=0, le=5000)
    session_duration_mins: int = Field(default=0, ge=0, le=600)
    concurrent_patients: int = Field(default=0, ge=0, le=500)


class ClinicProfileIn(_Base):
    clinic: ClinicInfo = ClinicInfo()
    services: Services = Services()
    infrastructure: Infrastructure = Infrastructure()
    equipment: List[EquipmentItem] = Field(default=[], max_length=150)
    staff_counts: StaffCounts = StaffCounts()
    staff: List[StaffMember] = Field(default=[], max_length=200)
    credentials: Credentials = Credentials()
    emergency: Emergency = Emergency()
    home_visit: HomeVisit = HomeVisit()
    capacity: Capacity = Capacity()
    trash_days: Literal[7, 15, 30, 60, 90, 180] = Field(
        default=60, description="Days a cancelled appointment stays in the trash before it is deleted for good")
    # The version you loaded; a save over someone else's newer save gets 409 stale_version
    version: Optional[int] = Field(default=None, ge=0)

    @field_validator("equipment")
    @classmethod
    def _equipment(cls, v: List[EquipmentItem]):
        merged: dict = {}
        for item in v:  # same name twice -> one row, last quantity wins
            merged[item.name.lower()] = item
        return list(merged.values())


class ClinicDraftIn(ClinicProfileIn):
    onboarding_step: int = Field(default=1, ge=1, le=5)


class ClinicProfile(ClinicProfileIn):
    id: str
    owner_id: str
    status: Literal["draft", "completed"]
    onboarding_step: int = 1
    my_role: str = "owner"
    created_at: str
    updated_at: str
    completed_at: Optional[str] = None
    version: int = 0


def missing_required(p: ClinicProfileIn) -> List[dict]:
    """Mandatory fields still empty, with the onboarding step they live on."""
    c = p.clinic
    missing = []

    def need(ok: bool, step: int, field: str, label: str):
        if not ok:
            missing.append({"step": step, "field": field, "message": label})

    need(bool(c.name), 1, "clinic.name", "Clinic name is required.")
    need(bool(c.type), 1, "clinic.type", "Choose a clinic type.")
    need(bool(c.address), 1, "clinic.address", "Address is required.")
    need(bool(c.city), 1, "clinic.city", "City is required.")
    need(bool(c.phone), 1, "clinic.phone", "Contact number is required.")
    need(bool(c.working_days), 1, "clinic.working_days", "Pick at least one working day.")
    need(bool(c.opening_time), 1, "clinic.opening_time", "Opening time is required.")
    need(bool(c.closing_time), 1, "clinic.closing_time", "Closing time is required.")
    if c.opening_time and c.closing_time:
        need(c.closing_time > c.opening_time, 1, "clinic.closing_time", "Closing time must be after opening time.")
    if bool(c.break_start) != bool(c.break_end):
        need(False, 1, "clinic.break_end", "Give both break start and end, or neither.")
    elif c.break_start and c.break_end:
        need(c.break_end > c.break_start, 1, "clinic.break_end", "Break end must be after break start.")
    need(bool(p.services.selected or p.services.custom), 2, "services", "Pick at least one clinical service.")
    need(p.infrastructure.treatment_rooms >= 1, 3, "infrastructure.treatment_rooms",
         "Enter at least one treatment room.")
    need(p.staff_counts.physiotherapists >= 1, 5, "staff_counts.physiotherapists",
         "Enter at least one physiotherapist.")
    return missing
