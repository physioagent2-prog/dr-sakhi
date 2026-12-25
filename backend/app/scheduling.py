"""Who can take appointments and when the clinic is open. Used by the scheduler, the treatment plan and the dashboard.

The people come from two places the clinic already keeps: accounts (More > Staff access) and the team in the clinic
profile. Someone in both is listed once. An id is made from the email (or the name, without one), so it stays the same
when a person from the profile gets an account later.
"""

import hashlib
import re
from datetime import date, timedelta
from typing import Dict, List, Optional

from . import permissions
from .billing.calc import now_ist, today_ist
from .clinic_models import DAYS
from .repository import DEFAULT_SESSION_MINUTES, minute_of


def _plain(name: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"^\s*dr\.?\s+", "", name or "", flags=re.I)).strip().lower()


def _id(email: str, name: str) -> str:
    return "m" + hashlib.sha256((email.strip().lower() or _plain(name)).encode()).hexdigest()[:15]


def staff_id_of(email: str) -> str:
    """The id of someone who has an account."""
    return _id(email, "")


def members(repo) -> List[dict]:
    """Everyone active in the clinic, doctors first. Someone who left the clinic or the profile is not in it."""
    profile = repo.get_clinic_profile() or {}
    team = [{**t, "email": (t.get("email") or "").lower()} for t in profile.get("staff") or [] if t.get("name")]
    owner_qualification = (profile.get("credentials") or {}).get("owner_qualification") or ""
    out: List[dict] = []
    used = set()
    for m in repo.list_staff():
        if m.get("status", "active") != "active":
            continue
        email, name = (m.get("email") or "").lower(), m.get("full_name") or (m.get("email") or "").split("@")[0]
        listed = next((i for i, t in enumerate(team) if i not in used and (
            t["email"] == email if t["email"] else _plain(t["name"]) == _plain(name))), None)
        entry = team[listed] if listed is not None else {}
        used.add(listed)
        out.append({"id": _id(email, name), "user_id": m["user_id"], "name": name, "role": m["role"],
                    "designation": permissions.title_of(m) if m.get("designation") else entry.get("role") or permissions.title_of(m),
                    "qualification": entry.get("qualification") or (owner_qualification if m["role"] == "owner" else "")})
    for i, t in enumerate(team):
        if i not in used:
            out.append({"id": _id(t["email"], t["name"]), "user_id": "", "name": t["name"], "role": "",
                        "designation": t.get("role") or "", "qualification": t.get("qualification") or ""})
    rank = {"owner": 0, "doctor": 1, "admin": 3, "staff": 4}
    out.sort(key=lambda m: (rank.get(m["role"], 2), m["name"].lower()))
    return list({m["id"]: m for m in out}.values())


def member(repo, member_id: str) -> Optional[dict]:
    return next((m for m in members(repo) if m["id"] == member_id), None)


def hours(repo) -> dict:
    profile = repo.get_clinic_profile() or {}
    c = profile.get("clinic") or {}
    return {**{k: c.get(k) or "" for k in ("opening_time", "closing_time", "break_start", "break_end")},
            "working_days": c.get("working_days") or [], "holidays": c.get("holidays") or [],
            "session_minutes": int((profile.get("capacity") or {}).get("session_duration_mins") or 0)
            or DEFAULT_SESSION_MINUTES}


def clock(time_: str) -> str:
    """"16:30" -> "4:30 PM" """
    h, m = int(time_[:2]), time_[3:5]
    return f"{h % 12 or 12}:{m} {'PM' if h >= 12 else 'AM'}"


def long_day(day: str) -> str:
    d = date.fromisoformat(day)
    return f"{d.day} {d.strftime('%B %Y')}"


def closed_reason(h: Dict, day: str, time_: str, minutes: int) -> str:
    """Why the clinic can't take this appointment, in words for the doctor. "" when it can."""
    d = date.fromisoformat(day)
    if d < today_ist() or (d == today_ist() and time_ < now_ist().strftime("%H:%M")):
        return "This time has already passed."
    if day in h["holidays"]:
        return f"The clinic is closed on {long_day(day)}."
    if h["working_days"] and DAYS[d.weekday()] not in h["working_days"]:
        return f"The clinic is closed on {d.strftime('%A')}s."
    start = minute_of(time_)
    end = start + minutes
    if h["opening_time"] and h["closing_time"] and (
            start < minute_of(h["opening_time"]) or end > minute_of(h["closing_time"])):
        return f"The clinic is open from {clock(h['opening_time'])} to {clock(h['closing_time'])}."
    if h["break_start"] and h["break_end"] and start < minute_of(h["break_end"]) and minute_of(h["break_start"]) < end:
        return f"This is in the break from {clock(h['break_start'])} to {clock(h['break_end'])}."
    return ""


def options(repo) -> dict:
    """What the scheduler needs beside the appointments themselves."""
    today = today_ist()
    week = repo.list_appointments(date_from=today.isoformat(), date_to=(today + timedelta(days=6)).isoformat())
    busy: Dict[str, int] = {}
    for a in week:
        if a.get("staff_id") and a["status"] in ("Pending", "Confirmed"):
            busy[a["staff_id"]] = busy.get(a["staff_id"], 0) + 1
    return {"hours": hours(repo), "members": [{**m, "booked_this_week": busy.get(m["id"], 0)} for m in members(repo)]}


def is_waiting(a: dict, today: str) -> bool:
    """Still to be given a time (the dashboard's New patients list). A pending appointment with a coming date and time,
    or one of a treatment plan, is on the appointments board instead."""
    return a["status"] == "Pending" and not (a["date"] and a["time"] and (a.get("plan_id") or a["date"] >= today))
