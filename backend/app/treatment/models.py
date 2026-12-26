"""Treatment plan structure.

The same Pydantic models are the JSON schema the AI must answer in (structured outputs) and the shape
the backend validates and stores, so an AI draft and a doctor's edit are checked the same way.
Every field is required in the AI schema; empty strings and lists mean "nothing to say".
"""

import re
from datetime import date as Date
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..schemas import TIME_PATTERN

Setting = Literal["clinic", "home", "both"]
Review = Literal["pending", "approved", "rejected"]


class _M(BaseModel):
    model_config = ConfigDict(extra="ignore")


def _all_required(schema: dict) -> None:
    """The model must answer every field; the defaults are for plans stored before a field existed."""
    schema["required"] = list(schema["properties"])


class _Answer(_M):
    model_config = ConfigDict(json_schema_extra=_all_required)


class Exercise(_M):
    id: str = Field(description="Short stable id like ex1, ex2")
    name: str
    purpose: str = Field(description="Clinical purpose for THIS patient")
    targets: str = Field(description="Target muscles or functional areas")
    setting: Setting
    phase: int = Field(description="Phase number this exercise belongs to")
    starting_position: str
    steps: List[str] = Field(description="Step-by-step execution instructions")
    sets: int
    reps: str = Field(description='e.g. "10" or "8-12"; "" if time-based')
    hold_or_duration: str = Field(description='e.g. "5 s hold" or "2 min"; "" if not applicable')
    rest: str
    frequency: str = Field(description='e.g. "Once daily" or "3x per week"')
    intensity: str = Field(description="e.g. RPE 3-4/10, pain no more than 3/10")
    progression: str
    equipment: List[str] = Field(description="Exact names from the clinic equipment list, or 'None' / home items")
    precautions: str
    easier: str
    harder: str
    rationale: str = Field(description="Why this exercise suits this patient's findings")


class Phase(_M):
    number: int
    name: str
    weeks: str = Field(description='e.g. "Weeks 1-2"')
    goals: List[str]
    focus: str
    progression_criteria: List[str]
    exercise_ids: List[str]


class Strategy(_Answer):
    summary: str
    primary_goals: List[str]
    short_term_goals: List[str]
    long_term_goals: List[str]
    key_priorities: List[str] = Field(default=[], description="What matters most for THIS patient, 2-4 short points")
    duration_weeks: int = Field(description="For THIS patient's condition, severity and goals; never a standard number")
    sessions_per_week: int
    estimated_sessions: int = Field(description="duration_weeks x sessions_per_week")
    duration_reason: str = Field(default="", description="One short sentence: the findings that decided this duration")
    outcome_measures: List[str] = Field(description="Measurable functional outcome indicators with baseline if known")
    progression_criteria: List[str]
    modification_criteria: List[str]
    discharge_criteria: List[str]


class Reasoning(_M):
    key_findings: List[str]
    problem_list: List[str]
    considerations: List[str] = Field(description="Age, comorbidities, precautions, resource limits that shaped the plan")


class HomeProgramme(_M):
    exercise_ids: List[str]
    instructions: str
    frequency: str
    duration: str
    precautions: List[str]


class Safety(_M):
    precautions: List[str]
    warning_signs: List[str] = Field(description="Signs that require modifying or stopping exercise")
    fall_prevention: List[str]
    pain_monitoring: str
    contraindications: List[str]
    education: List[str]


class PlanAI(_M):
    """What the model returns for a treatment plan. Appointments are made separately, by the clinic."""
    clinical_reasoning: Reasoning
    strategy: Strategy
    phases: List[Phase]
    exercises: List[Exercise]
    home_programme: HomeProgramme
    safety: Safety
    missing_information: List[str]
    evidence_notes: List[str] = Field(description="Guideline or evidence basis in general terms. Never invent citations.")


PlanField = Literal[
    "", "summary", "primary_goals", "key_priorities", "short_term_goals", "long_term_goals", "duration_weeks",
    "sessions_per_week", "home_instructions", "home_frequency", "home_duration", "home_precautions", "precautions",
    "warning_signs", "doctor_notes",
]


class ChangeOp(_Answer):
    op: Literal["update_exercise", "add_exercise", "remove_exercise", "set_text"]
    exercise_id: str
    sets: int = Field(description="0 = leave unchanged")
    reps: str = Field(description='"" = leave unchanged')
    hold_or_duration: str
    intensity: str
    instructions: List[str] = Field(description="New steps, empty = leave unchanged")
    exercise: Optional[Exercise] = Field(description="Only for add_exercise, else null")
    field: PlanField = Field(default="", description='Only for set_text: the part of the plan to replace, else ""')
    text: str = Field(description="Only for set_text: the new text (lists: one per line), else empty")
    reason: str


# "Please provide the following information:" and nothing after it
_ONLY_INTRO = re.compile(r"[:：]\s*$|\bfollowing (information|details?|points?|questions?|items?|things?|data)\b[^\n:,]*$", re.I)


class ChatAI(_Answer):
    reply: str = Field(description="At most 60 words, complete on its own; it never announces a list")
    questions: List[str] = Field(default=[], description="Before the plan only: each missing or conflicting point you ask about, one "
                                 "per entry, naming exactly what you need and why in a few words. At most 3, [] when nothing is asked")
    ready: bool = Field(default=False, description="true = make the plan (again) now, false = still talking")
    start: bool = Field(default=False, description="true = their new message tells you to go ahead now, in any language")
    duration_weeks: int = Field(default=0, description="Weeks they ask for in their new message, 0 = not said")
    sessions_per_week: int = Field(default=0, description="Sessions a week they ask for in their new message, 0 = not said")
    proposal_summary: str = Field(description='"" when no change to the plan is proposed')
    changes: List[ChangeOp]

    @model_validator(mode="after")
    def _says_something(self):
        """An empty answer, or one that announces a list and stops, is not an answer: llm.call then asks once more."""
        self.questions = [q.strip(" -•\t\n") for q in self.questions if q.strip(" -•\t\n")][:3]
        if not (self.questions or self.changes) and (not self.reply.strip() or _ONLY_INTRO.search(self.reply.strip())):
            raise ValueError("the reply announces something and does not say it")
        return self


# ---------- stored shapes (doctor-editable) ----------

class StoredExercise(Exercise):
    review: Review = "pending"
    source: Literal["ai", "doctor", "chat"] = "ai"
    flags: List[str] = []


class PlanContent(_M):
    """The editable overall plan saved on the plan and in each version."""
    clinical_reasoning: Reasoning
    strategy: Strategy
    phases: List[Phase] = []
    exercises: List[StoredExercise] = []
    home_programme: HomeProgramme
    safety: Safety
    missing_information: List[str] = []
    evidence_notes: List[str] = []
    doctor_notes: str = ""


# ---------- request bodies ----------

class CreatePlanIn(_M):
    assessment_session: int = Field(ge=1, le=999)
    another: bool = Field(default=False, description="Start a new plan although this assessment has an approved one")


class GenerateIn(_M):
    acknowledge_flags: bool = False
    force: bool = Field(default=False, description="Make it again even if nothing changed")


class InstructionsIn(_M):
    instructions: str = Field(default="", max_length=6000)
    ask: bool = True        # false: only save them, the doctor is already talking with the assistant


class SavePlanIn(_M):
    version: int
    content: PlanContent
    snapshot: bool = False
    note: str = Field(default="", max_length=500)


class RestoreIn(_M):
    version: int


class ApproveIn(_M):
    version: int
    fee_paise: int = Field(default=0, ge=0, le=100_000_000, description="Fee for one session; an estimate, not a bill")
    doctor_id: str = Field(default="", max_length=64, description="Assigned doctor; empty = who approves")
    note: str = Field(default="", max_length=500)
    notes_seen: bool = Field(default=False, description="The doctor read the notes on the exercises and approves anyway")


class StaffIn(_M):
    staff_id: str = Field(min_length=1, max_length=64)
    move_appointments: bool = Field(default=True, description="Give the coming appointments to this person too")


class BookingIn(_M):
    session_number: int = Field(ge=1, le=999)
    date: Date
    time: str = Field(pattern=TIME_PATTERN, description="24h time, HH:MM")
    status: Literal["Pending", "Confirmed"] = "Confirmed"
    staff_id: str = Field(default="", max_length=64, description="Empty = the plan's staff member")


class BookAllIn(_M):
    items: List[BookingIn] = Field(min_length=1, max_length=45)


class ChatIn(_M):
    message: str = Field(min_length=1, max_length=2000)


class ProposalDecisionIn(_M):
    decision: Literal["approve", "reject"]


class DocumentIn(_M):
    version: int
    document: dict
