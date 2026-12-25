"""The clinic's standard fees and the yearly family plan.

The three standard fees (assessment, session, yearly family plan) are ordinary price-list items with fixed ids, so they are
changed under Billing -> Prices and carry a GST choice like any other price. Until the owner saves one, Move Better starts
with its own fees; other clinics start without any.

A family plan is sold as one line of an invoice. Issuing that invoice starts it, and cancelling the invoice ends it. It lasts
12 months, and the visits of everyone on it are billed with a full discount.
"""

from datetime import date, timedelta
from typing import List, Optional

from .. import letterhead
from ..repository import StaleVersion, now_iso
from . import calc
from .calc import BillingError
from .store import BillingStore, ConditionFailed, Contention

ASSESSMENT, SESSION, YEAR = "fee-assessment", "fee-session", "fee-family-year"
_BLANK = {"category": "", "description": "", "kind": "service", "sac": "", "tax_treatment": "not_set", "tax_rate_bp": 0,
          "covers": "", "version": 0}
FEES = ({**_BLANK, "id": ASSESSMENT, "name": "Assessment", "rate_paise": 200_00},
        {**_BLANK, "id": SESSION, "name": "Physiotherapy session", "rate_paise": 1_000_00},
        {**_BLANK, "id": YEAR, "name": "Yearly family plan", "rate_paise": 12_000_00, "kind": "charge", "covers": "assessment"})
FEE_IDS = tuple(f["id"] for f in FEES)
MAX_MEMBERS = 15


def prices(st: BillingStore, clinic_name: Optional[str]) -> List[dict]:
    """The standard fees first, then the rest of the price list."""
    saved, own = {s["id"]: s for s in st.services()}, letterhead.is_move_better(clinic_name)
    fees = [saved.pop(f["id"], None) or {**f, "rate_paise": f["rate_paise"] if own else 0, "active": own} for f in FEES]
    return [*fees, *saved.values()]


# ---------- the plan ----------

def _a_year_on(start: date) -> date:
    """The last day of 12 months that begin on `start`."""
    try:
        return start.replace(year=start.year + 1) - timedelta(days=1)
    except ValueError:  # 29 February
        return date(start.year + 1, 2, 28)


def line_problem(lines: List[dict]) -> str:
    years = [ln for ln in lines if ln.get("service_id") == YEAR]
    if sum(ln["quantity"] for ln in years) > 1:
        return "Bill one yearly family plan at a time."
    return ""


def running(plan: dict) -> bool:
    return plan["status"] == "active" and plan["ends_on"] >= calc.today_ist().isoformat()


def covers(plan: dict, day: str, assessment: bool) -> bool:
    return (plan["status"] == "active" and plan["starts_on"] <= day <= plan["ends_on"]
            and (assessment or plan["covers"] == "all"))


def start_ops(st: BillingStore, head: dict, lines: List[dict]) -> list:
    """What issuing `head` adds when it sells a plan. A renewal follows on the old plan and keeps its family; a corrected
    invoice carries on the plan of the invoice it replaces."""
    if not any(ln.get("service_id") == YEAR for ln in lines):
        return []
    plans = st.family_plans()
    old = next((p for p in plans if p["id"] == head["replaces_id"]), None)
    if old:
        start, members, what = date.fromisoformat(old["starts_on"]), old["members"], old["covers"]
    else:
        start, members = date.fromisoformat(head["invoice_date"]), [head["patient_id"]]
        fee = next((s for s in st.services() if s["id"] == YEAR), {})
        what = fee.get("covers") or "assessment"
        last = max((p for p in plans if p["holder_id"] == head["patient_id"] and running(p)), key=lambda p: p["ends_on"], default=None)
        if last:
            start, members = date.fromisoformat(last["ends_on"]) + timedelta(days=1), last["members"]
    plan = {"id": head["id"], "invoice_id": head["id"], "invoice_number": head["number"], "holder_id": head["patient_id"],
            "holder_name": head["patient_name"], "members": members, "covers": what, "status": "active",
            "starts_on": start.isoformat(), "ends_on": _a_year_on(start).isoformat(), "created_at": now_iso(), "version": 1}
    return [("family", st.op_put(st.family_item(plan), "attribute_not_exists(PK)"))]


def cancel_ops(st: BillingStore, invoice_id: str) -> list:
    plan = st.family_plan(invoice_id)
    if plan is None or plan["status"] != "active":
        return []
    changed = {**plan, "status": "cancelled", "version": plan["version"] + 1}
    return [("family", st.op_put(st.family_item(changed), "version = :v", {":v": plan["version"]}))]


def set_members(st: BillingStore, plan_id: str, members: List[str], expected: int) -> dict:
    plan = st.family_plan(plan_id)
    if plan is None or plan["status"] != "active":
        raise BillingError("not_found", "Family plan not found", 404)
    if plan["version"] != expected:
        raise StaleVersion()
    members = list(dict.fromkeys([plan["holder_id"], *members]))
    if len(members) > MAX_MEMBERS:
        raise BillingError("too_many", f"A family plan can have up to {MAX_MEMBERS} people.")
    for patient_id in members:
        if patient_id not in plan["members"] and st.r.get_patient(patient_id) is None:
            raise BillingError("not_found", "Patient not found", 404)
    changed = {**plan, "members": members, "version": plan["version"] + 1}
    try:
        st.transact([("family", st.op_put(st.family_item(changed), "version = :v", {":v": expected}))])
    except (ConditionFailed, Contention):
        raise StaleVersion() from None
    return changed


def with_names(st: BillingStore, plan: dict) -> dict:
    """Names are read from the patient records, so a corrected name shows and a deleted patient leaves nothing behind."""
    found = [st.r.get_patient(i) for i in plan["members"]]
    return {**plan, "running": running(plan),
            "members": [{"id": p["id"], "full_name": p["full_name"], "phone": p.get("phone") or ""} for p in found if p]}


def of_patient(st: BillingStore, patient_id: str) -> List[dict]:
    """The patient's plans, own or a relative's, the longest-lasting first."""
    mine = [p for p in st.family_plans() if patient_id in p["members"] and p["status"] == "active"]
    return sorted(mine, key=lambda p: p["ends_on"], reverse=True)
