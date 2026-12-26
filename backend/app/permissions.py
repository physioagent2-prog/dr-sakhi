"""What each person in a clinic may open and do.

Two layers, both checked on the server for every request (`security.require`, `Context.can`):

1. Every designation has suggested defaults (`DESIGNATIONS`).
2. The clinic owner can switch any single permission on or off for one person (`overrides` on their membership). Two people
   with the same designation never share their changes.

The owner always has everything. A permission works only while the ones it needs (`requires`) are on too, so "Edit
assessments" without "Open assessments" gives nothing. The app hides what is not allowed, but that is only for comfort: the
routes decide. To add a permission: add it here, use it in the route, and in the app with `data-can="<key>"` or `can(key)`.
"""

from dataclasses import dataclass
from typing import Dict, FrozenSet, Iterable, List, Optional, Tuple


@dataclass(frozen=True)
class Permission:
    key: str
    label: str
    help: str = ""
    requires: Tuple[str, ...] = ()
    sensitive: bool = False     # the app asks once more before it is switched on


@dataclass(frozen=True)
class Group:
    key: str
    title: str
    icon: str
    items: Tuple[Permission, ...]


def P(key: str, label: str, help: str = "", *requires: str, sensitive: bool = False) -> Permission:
    return Permission(key, label, help, requires, sensitive)


GROUPS: Tuple[Group, ...] = (
    Group("registration", "Patient registration", "user-plus", (
        P("patients.view", "Search patients and see basic details", "Name, age, gender, occupation and the problem"),
        P("patients.register", "Register new patients", "", "patients.view"),
        P("patients.contact", "See phone, email and address", "", "patients.view"),
        P("patients.edit", "Change personal details", "", "patients.view"),
    )),
    Group("records", "Patient records", "folder-open", (
        P("patients.all", "All patients of the clinic", "Off: only the patients who are assigned to them", "patients.view"),
        P("patients.history", "See medical history", "Conditions, medicines, allergies and earlier operations", "patients.view",
          sensitive=True),
        P("patients.history_edit", "Change medical history", "", "patients.history"),
    )),
    Group("appointments", "Appointments", "calendar-days", (
        P("appointments.view", "Open appointments"),
        P("appointments.all", "Appointments of all staff", "Off: only their own appointments", "appointments.view"),
        P("appointments.create", "Book appointments", "", "appointments.view"),
        P("appointments.reschedule", "Confirm and reschedule", "Change the date, the time or who takes it", "appointments.view"),
        P("appointments.status", "Mark as completed or missed", "", "appointments.view"),
        P("appointments.cancel", "Cancel and restore", "Move to the trash and bring back", "appointments.view"),
    )),
    Group("assessments", "Assessments", "clipboard-list", (
        P("assessments.view", "Open and read assessments", "Also the scanned papers", "patients.history", sensitive=True),
        P("assessments.create", "Make a new assessment", "", "assessments.view"),
        P("assessments.edit", "Change a saved assessment", "", "assessments.view"),
        P("assessments.finalize", "Finish an assessment", "Off: they can only save drafts", "assessments.view"),
        P("assessments.voice", "Use voice recording", "", "assessments.view"),
        P("assessments.scan", "Scan paper assessments", "", "assessments.view"),
    )),
    Group("plans", "Treatment plans", "notebook-pen", (
        P("plans.view", "Open and read treatment plans", "", "patients.history", sensitive=True),
        P("plans.generate", "Make plans with the AI", "Also a fresh draft and the instructions for it", "plans.view"),
        P("plans.edit", "Change a plan", "Strategy, exercises, home programme and safety", "plans.view"),
        P("plans.approve", "Approve a plan", "Approving also sets the fee and the doctor", "plans.view", sensitive=True),
        P("plans.history", "Plan history", "Earlier versions, and bring one back with \"Change a plan\"", "plans.view"),
        P("plans.schedule", "Choose the staff and book the sessions", "", "plans.view"),
    )),
    Group("assistant", "Treatment Assistant", "message-square-text", (
        P("assistant.chat", "Talk with the Treatment Assistant", "Questions about the patient, the assessment and the plan", "plans.view"),
        P("assistant.apply", "Use a change it suggests", "", "assistant.chat", "plans.edit"),
    )),
    Group("recovery", "Sessions and recovery", "activity", (
        P("recovery.view", "See recovery updates and the timeline", "", "patients.history"),
        P("recovery.submit", "Write recovery updates", "After a session of a patient they treat", "recovery.view"),
        P("recovery.correct", "Correct their own update", "The first text always stays in the history", "recovery.submit"),
        P("feedback.ask", "Ask patients for feedback", "Send the feedback link. They can't see or change the answers", "patients.view"),
    )),
    Group("billing", "Billing", "receipt-indian-rupee", (
        P("billing.view", "Open billing", "Invoices, payments and open amounts", "patients.view"),
        P("billing.create", "Make invoices", "", "billing.view"),
        P("billing.discount", "Give a discount", "", "billing.create"),
        P("billing.payments", "Record payments", "", "billing.view"),
        P("billing.refund", "Cancel invoices and take back payments", "", "billing.view", sensitive=True),
        P("billing.prices", "Prices and billing settings", "", "billing.view", sensitive=True),
    )),
    Group("documents", "PDF and email", "file-text", (
        P("documents.plans", "PDF of treatment and appointment plans", "", "plans.view"),
        P("documents.bills", "PDF of invoices and receipts", "", "billing.view"),
        P("documents.email", "Email documents to patients", "", "documents.bills"),
        P("documents.design", "PDF and Invoice Design", "How the documents of the whole clinic look", sensitive=True),
    )),
    Group("monitoring", "Staff and patient monitoring", "chart-no-axes-combined", (
        P("monitoring.view", "Open monitoring", "The overview of the whole clinic", "patients.all", "patients.history", sensitive=True),
        P("monitoring.staff", "Staff performance and activity", "", "monitoring.view", sensitive=True),
        P("monitoring.recovery", "Recovery reports and patients requiring attention", "", "monitoring.view", "recovery.view"),
        P("monitoring.review", "Write observations and mark as reviewed", "Also questions to staff", "monitoring.recovery"),
        P("monitoring.feedback", "Patient feedback", "", "monitoring.view", sensitive=True),
        P("monitoring.reports", "Make staff reports", "", "monitoring.staff"),
    )),
    Group("clinic", "Clinic profile", "building-2", (
        P("clinic.view", "Open the clinic profile", "Hours, services, equipment and rooms"),
        P("clinic.edit", "Change the clinic profile", "Also the logo, the name and the letterpad", "clinic.view", sensitive=True),
    )),
    Group("admin", "Staff and access", "shield-check", (
        P("staff.view", "See colleagues", "Their names, designations and photos"),
        P("staff.manage", "Add and remove staff", "Also their name and designation", "staff.view", sensitive=True),
        P("access.manage", "Give and take back access", "They can only give what they have themselves", "staff.view", sensitive=True),
        P("access.history", "History of access changes", "", "staff.view"),
        P("audit.view", "Activity log of the clinic", "Who opened or changed what", sensitive=True),
    )),
)

PERMISSIONS: Dict[str, Permission] = {p.key: p for g in GROUPS for p in g.items}
ALL: FrozenSet[str] = frozenset(PERMISSIONS)


def working(keys: Iterable[str]) -> FrozenSet[str]:
    """The permissions that really work: those whose needed ones are on too."""
    on = set(keys) & ALL
    while True:
        stuck = {k for k in on if any(r not in on for r in PERMISSIONS[k].requires)}
        if not stuck:
            return frozenset(on)
        on -= stuck


def with_needed(key: str) -> List[str]:
    """`key` and everything it needs."""
    out, todo = [], [key]
    while todo:
        k = todo.pop()
        if k not in out:
            out.append(k)
            todo.extend(PERMISSIONS[k].requires)
    return out


def _group(*names: str) -> set:
    return {p.key for g in GROUPS if g.key in names for p in g.items}


@dataclass(frozen=True)
class Designation:
    key: str
    label: str
    role: str                   # the plain role behind it: admin, doctor (treats patients) or staff
    defaults: FrozenSet[str]


_DESK = _group("registration", "appointments") | {"patients.all", "clinic.view", "staff.view", "feedback.ask"}
_TREATS = {"patients.view", "patients.contact", "patients.history", "patients.history_edit", "appointments.view", "appointments.reschedule",
           "appointments.status", "clinic.view", "staff.view", "recovery.view", "recovery.submit", "recovery.correct",
           "feedback.ask"}
_BILLS = {"billing.view", "billing.create", "billing.payments", "documents.bills", "documents.email"}
_CLINICAL = _group("registration", "records", "appointments", "assessments", "plans", "assistant", "recovery")


def _d(key: str, label: str, role: str, keys: Iterable[str]) -> Designation:
    keys = frozenset(keys)
    if working(keys) != keys:   # a mistake in this file: found by the first test that runs
        raise ValueError(f"{key}: {sorted(keys - working(keys))} need more")
    return Designation(key, label, role, keys)


DESIGNATIONS: Dict[str, Designation] = {d.key: d for d in (
    _d("doctor", "Doctor", "doctor",
       _CLINICAL | _BILLS | _group("monitoring") | {"billing.discount", "documents.plans", "clinic.view", "staff.view"}),
    _d("senior_physiotherapist", "Senior physiotherapist", "doctor", _CLINICAL | {"documents.plans", "clinic.view", "staff.view"}),
    _d("physiotherapist", "Physiotherapist", "doctor",
       _TREATS | _group("assessments") | {"plans.view", "plans.history", "documents.plans"}),
    _d("assessment_specialist", "Assessment specialist", "doctor",
       _TREATS | _group("assessments") | {"patients.all", "patients.register", "patients.edit", "appointments.all", "plans.view"}),
    _d("therapy_assistant", "Rehabilitation assistant", "staff",
       _TREATS - {"patients.history_edit", "appointments.reschedule"} | {"assessments.view", "plans.view"}),
    _d("front_desk", "Front desk", "staff", _DESK | _BILLS),
    _d("patient_coordinator", "Patient coordinator", "staff", _DESK),
    _d("billing_executive", "Billing executive", "staff",
       _BILLS | {"patients.view", "patients.contact", "patients.all", "appointments.view", "appointments.all", "clinic.view",
                 "staff.view"}),
    _d("clinic_admin", "Clinic administrator", "admin", ALL - {"access.manage"}),
    _d("other", "Other", "staff", {"patients.view", "appointments.view", "clinic.view"}),
)}

# People who joined before designations existed keep the plain role they had
OF_ROLE = {"admin": "clinic_admin", "doctor": "doctor", "staff": "front_desk"}


def designation_of(member: dict) -> Optional[Designation]:
    """None for the owner."""
    if member.get("role") == "owner":
        return None
    return DESIGNATIONS.get(member.get("designation") or "") or DESIGNATIONS[OF_ROLE.get(member.get("role", ""), "other")]


def title_of(member: dict) -> str:
    """The designation as people read it. "Other" can carry the clinic's own word for it."""
    d = designation_of(member)
    if d is None:
        return "Clinic owner"
    return (member.get("designation_title") or "").strip() if d.key == "other" and member.get("designation_title") else d.label


def switched_on(member: dict) -> FrozenSet[str]:
    """The switches as the owner sees them, before `working`."""
    d = designation_of(member)
    if d is None:
        return ALL
    changed = member.get("overrides") or {}
    return frozenset(k for k in ALL if changed.get(k, k in d.defaults))


def granted(member: dict) -> FrozenSet[str]:
    """What this person may do now."""
    return working(switched_on(member))


def overrides_for(designation: str, on: Iterable[str]) -> Dict[str, bool]:
    """What has to be kept so that exactly `on` is switched on for someone with this designation."""
    on, usual = set(on), DESIGNATIONS[designation].defaults
    return {k: k in on for k in sorted(ALL) if (k in on) != (k in usual)}


def shown(member: dict) -> dict:
    """What the signed-in person's own app gets, to show only what works."""
    d, on = designation_of(member), granted(member)
    return {"designation": d.key if d else "owner", "title": title_of(member), "permissions": sorted(on), "denied": sorted(ALL - on),
            "version": int(member.get("access_version") or 0)}
