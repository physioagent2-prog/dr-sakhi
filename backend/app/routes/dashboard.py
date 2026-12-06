from datetime import date, timedelta

from fastapi import APIRouter, Depends

from .. import repository
from ..schemas import DashboardStats
from ..security import get_current_user

router = APIRouter(dependencies=[Depends(get_current_user)])


@router.get("/stats", response_model=DashboardStats)
def stats():
    today = date.today()
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    today_s, ws, we = today.isoformat(), week_start.isoformat(), week_end.isoformat()

    appts = repository.list_appointments()
    today_schedule = sorted(
        [a for a in appts if a["date"] == today_s and a["status"] in ("Confirmed", "Completed")],
        key=lambda a: a["time"],
    )
    pending = sorted([a for a in appts if a["status"] == "Pending"], key=lambda a: (a["date"], a["time"]))
    upcoming_or_open = {a["patient_id"] for a in appts if a["status"] in ("Pending", "Confirmed")}

    return {
        "total_patients": len(repository.list_patients()),
        "active_patients": len(upcoming_or_open),
        "today_appointments": len([a for a in today_schedule if a["status"] == "Confirmed"]),
        "pending_appointments": len(pending),
        "sessions_this_week": len(
            [a for a in appts if ws <= a["date"] <= we and a["status"] in ("Confirmed", "Completed")]
        ),
        "today_schedule": today_schedule,
        "pending": pending[:20],
    }
