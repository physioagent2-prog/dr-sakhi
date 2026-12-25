from datetime import date, timedelta
from typing import List

from fastapi import APIRouter, Depends

from ..billing.calc import now_ist
from ..scheduling import is_waiting
from ..schemas import DashboardStats, PlanOnDashboard
from ..security import Context, get_context
from ..treatment.context import patient_age
from ..treatment.store import TreatmentStore
from .appointments import shown, visible

router = APIRouter()


@router.get("/stats", response_model=DashboardStats)
def stats(ctx: Context = Depends(get_context)):
    """Counts for the signed-in user's clinic only, and of what they may see there."""
    today = date.today()
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    today_s, ws, we = today.isoformat(), week_start.isoformat(), week_end.isoformat()

    appts = visible(ctx, ctx.repo.list_appointments())
    today_schedule = sorted(
        [a for a in appts if a["date"] == today_s and a["status"] in ("Confirmed", "Completed")],
        key=lambda a: a["time"],
    )
    pending = sorted([a for a in appts if is_waiting(a, today_s)], key=lambda a: (a["date"], a["time"]))
    upcoming_or_open = {a["patient_id"] for a in appts if a["status"] in ("Pending", "Confirmed")}

    return {
        "total_patients": len([p for p in ctx.repo.list_patients() if ctx.sees(p)]) if ctx.can("patients.view") else 0,
        "active_patients": len(upcoming_or_open),
        "today_appointments": len([a for a in today_schedule if a["status"] == "Confirmed"]),
        "pending_appointments": len(pending),
        "sessions_this_week": len(
            [a for a in appts if ws <= a["date"] <= we and a["status"] in ("Confirmed", "Completed")]
        ),
        "today_schedule": today_schedule,
        "pending": pending[:20],
        "trash_days": ctx.repo.trash_days(),
    }


@router.get("/plans", response_model=List[PlanOnDashboard])
def plans(ctx: Context = Depends(get_context)):
    """Every approved treatment plan with how far its appointments are. Read from the same records as the Treatment Plan
    page and the scheduler, so a change made in one place shows here at once."""
    if not ctx.can("patients.view") or not (ctx.can("appointments.view") or ctx.can("plans.view")):
        return []
    mine = ctx.my_patients()
    care = {(c["patient_id"], c["plan_id"]): c for c in TreatmentStore(ctx.repo).list_care()
            if mine is None or c["patient_id"] in mine}
    if not care:
        return []
    names = {p["id"]: p for p in ctx.repo.list_patients(include_trashed=True)}
    appts = {}
    for a in ctx.repo.list_appointments(include_cancelled=True):
        if a.get("plan_id"):
            appts.setdefault((a["patient_id"], a["plan_id"]), []).append(a)
    now = now_ist().strftime("%Y-%m-%d %H:%M")
    out = []
    for key, c in care.items():
        patient = names.get(c["patient_id"])
        if patient is None or patient.get("expires_at"):
            continue
        mine = sorted(appts.get(key, []), key=lambda a: (a["date"], a["time"]))
        count = {s: sum(a["status"] == s for a in mine) for s in ("Confirmed", "Pending", "Completed", "Cancelled")}
        coming = [a for a in mine if a["status"] == "Confirmed" and f"{a['date']} {a['time']}" >= now]
        started = count["Completed"] or count["Confirmed"] > len(coming)
        done = count["Completed"] >= (c.get("total_sessions") or 1) and not coming and not count["Pending"]
        out.append({**c, "patient_name": patient["full_name"], "age": patient_age(patient),
                    "status": "Completed" if done else "In progress" if started
                    else "Scheduled" if coming or count["Pending"] else "Not scheduled",
                    "upcoming": len(coming), "pending": count["Pending"], "completed": count["Completed"],
                    "cancelled": count["Cancelled"], "next": shown(ctx, coming[0]) if coming else None})
    out.sort(key=lambda r: (r["status"] == "Completed", (r["next"] or {}).get("date") or "9999", r["patient_name"].lower()))
    return out
