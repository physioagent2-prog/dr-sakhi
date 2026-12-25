from datetime import date, timedelta

from fastapi import APIRouter, Depends

from ..schemas import DashboardStats
from ..security import Context, get_context

router = APIRouter()


@router.get("/stats", response_model=DashboardStats)
def stats(ctx: Context = Depends(get_context)):
    """Counts for the signed-in user's clinic only."""
    today = date.today()
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    today_s, ws, we = today.isoformat(), week_start.isoformat(), week_end.isoformat()

    appts = ctx.repo.list_appointments()
    today_schedule = sorted(
        [a for a in appts if a["date"] == today_s and a["status"] in ("Confirmed", "Completed")],
        key=lambda a: a["time"],
    )
    pending = sorted([a for a in appts if a["status"] == "Pending"], key=lambda a: (a["date"], a["time"]))
    upcoming_or_open = {a["patient_id"] for a in appts if a["status"] in ("Pending", "Confirmed")}

    return {
        "total_patients": len(ctx.repo.list_patients()),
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
