"""Treatment plan structure.

The same Pydantic models are the JSON schema the AI must answer in (structured outputs) and the shape
the backend validates and stores, so an AI draft and a doctor's edit are checked the same way.
Every field is required in the AI schema; empty strings and lists mean "nothing to say".
"""

from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

Setting = Literal["clinic", "home", "both"]
BlockKind = Literal[
    "warm_up", "therapeutic_exercise", "manual_therapy", "modality",
    "functional_training", "cool_down", "education", "home_programme_review",
]
Decision = Literal["start", "continue", "progress", "regress", "reassess"]
Review = Literal["pending", "approved", "rejected"]


class _M(BaseModel):
    model_config = ConfigDict(extra="ignore")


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


class Strategy(_M):
    summary: str
    primary_goals: List[str]
    short_term_goals: List[str]
    long_term_goals: List[str]
    duration_weeks: int
    sessions_per_week: int
    estimated_sessions: int
    outcome_measures: List[str] = Field(description="Measurable functional outcome indicators with baseline if known")
    progression_criteria: List[str]
    modification_criteria: List[str]
    discharge_criteria: List[str]


class Reasoning(_M):
    key_findings: List[str]
    problem_list: List[str]
    considerations: List[str] = Field(description="Age, comorbidities, precautions, resource limits that shaped the plan")


class Block(_M):
    kind: BlockKind
    title: str
    minutes: int
    details: str
    exercise_ids: List[str]
    equipment: List[str]

    @model_validator(mode="before")
    @classmethod
    def _fill_small_gaps(cls, v):
        """Smaller models sometimes drop a block's title or details; a missing title is named from its kind
        (nothing clinical is invented). "None" placeholders in lists are removed."""
        if isinstance(v, dict):
            v = dict(v)
            if not v.get("title") and v.get("kind"):
                v["title"] = str(v["kind"]).replace("_", " ").capitalize()
            v.setdefault("details", "")
            for key in ("exercise_ids", "equipment"):
                items = v.get(key)
                if items is None:
                    v[key] = []
                elif isinstance(items, list):
                    v[key] = [x for x in items if not (isinstance(x, str) and x.strip().lower() in ("none", "", "n/a"))]
        return v


class Prescription(_M):
    """One exercise as dosed for one session."""
    exercise_id: str
    sets: int
    reps: str
    hold_or_duration: str
    intensity: str
    change: Literal["new", "unchanged", "progressed", "regressed", "modified"]
    note: str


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


class SessionPlanAI(_M):
    objectives: List[str]
    total_minutes: int
    blocks: List[Block]
    prescriptions: List[Prescription]
    education: List[str]
    home_programme_notes: str
    expected_outcome: str
    recommendation: Decision
    recommendation_reason: str


class PlanAI(_M):
    """What the Treatment Planning Agent returns for a new plan (overall plan + Session 01)."""
    clinical_reasoning: Reasoning
    strategy: Strategy
    phases: List[Phase]
    exercises: List[Exercise]
    first_session: SessionPlanAI
    home_programme: HomeProgramme
    safety: Safety
    missing_information: List[str]
    evidence_notes: List[str] = Field(description="Guideline or evidence basis in general terms. Never invent citations.")


class NextSessionAI(_M):
    """What the Session Progress + Planning agents return for Session N (N > 1)."""
    progress_summary: str
    session: SessionPlanAI
    new_exercises: List[Exercise]
    discontinued: List[str] = Field(description="Exercise ids to stop, each explained in a prescription note or reason")
    discontinue_reasons: List[str]


class ChangeOp(_M):
    op: Literal["update_exercise", "add_exercise", "remove_exercise", "set_objectives", "set_note"]
    exercise_id: str
    sets: int = Field(description="0 = leave unchanged")
    reps: str = Field(description='"" = leave unchanged')
    hold_or_duration: str
    intensity: str
    instructions: List[str] = Field(description="New steps, empty = leave unchanged")
    exercise: Optional[Exercise] = Field(description="Only for add_exercise, else null")
    text: str = Field(description="Objectives (one per line) or note text, else empty")
    reason: str


class ChatAI(_M):
    reply: str
    proposal_summary: str = Field(description='"" when no change to the session is proposed')
    changes: List[ChangeOp]


# ---------- stored shapes (doctor-editable) ----------

class StoredExercise(Exercise):
    review: Review = "pending"
    source: Literal["ai", "doctor", "chat"] = "ai"
    flags: List[str] = []
    session_change: str = ""
    session_note: str = ""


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


class SessionContent(_M):
    objectives: List[str] = []
    total_minutes: int = 0
    blocks: List[Block] = []
    exercises: List[StoredExercise] = Field(default=[], description="This session's own prescription")
    education: List[str] = []
    home_programme_notes: str = ""
    expected_outcome: str = ""
    recommendation: Decision = "start"
    recommendation_reason: str = ""
    progress_summary: str = ""
    clinical_notes: str = ""


class Progress(_M):
    attended: bool = True
    completed_exercise_ids: List[str] = []
    modified: str = Field(default="", max_length=2000)
    discontinued: str = Field(default="", max_length=2000)
    pain_before: Optional[int] = Field(default=None, ge=0, le=10)
    pain_after: Optional[int] = Field(default=None, ge=0, le=10)
    patient_feedback: str = Field(default="", max_length=3000)
    findings: str = Field(default="", max_length=4000)
    improvements: str = Field(default="", max_length=2000)
    objectives_met: Literal["", "yes", "partly", "no"] = ""
    adverse_events: str = Field(default="", max_length=2000)


# ---------- request bodies ----------

class CreatePlanIn(_M):
    assessment_session: int = Field(ge=1, le=999)


class GenerateIn(_M):
    acknowledge_flags: bool = False
    doctor_instructions: str = Field(default="", max_length=2000)
    force: bool = False


class SavePlanIn(_M):
    version: int
    content: PlanContent
    snapshot: bool = False
    note: str = Field(default="", max_length=500)


class ApproveIn(_M):
    version: int
    note: str = Field(default="", max_length=500)


class SaveSessionIn(_M):
    version: int
    content: SessionContent
    snapshot: bool = False
    note: str = Field(default="", max_length=500)


class ProgressIn(_M):
    version: int
    progress: Progress
    completed: bool = True


class NewSessionIn(_M):
    appointment_id: str = Field(default="", max_length=64)
    date: str = Field(default="", max_length=10)


class ChatIn(_M):
    message: str = Field(min_length=1, max_length=2000)


class ProposalDecisionIn(_M):
    decision: Literal["approve", "reject"]


class DocumentIn(_M):
    version: int
    document: dict
