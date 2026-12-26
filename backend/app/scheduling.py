"""Who can take appointments and when the clinic is open. Used by the scheduler, the treatment plan and the dashboard.

The people are the clinic's team (Clinic Profile > Team): members with an account, people who were added and still have to sign
in, and names from before the team had accounts (`staff` in the clinic profile). Someone in two of them is listed once. An id is
made from the email (or the name, without one). It stays the same when a person signs in for the first time; who was known by name
only keeps that id as `staff_id` when they get an email, so their patients and appointments stay theirs.
"""

import hashlib
import re
from datetime import date, timedelta
from typing import Dict, List, NamedTuple, Optional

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


class Roster(NamedTuple):
    """The clinic's team: memberships, invitations, and names of the old list that are neither."""
    active: List[dict]
    waiting: List[dict]
    listed: List[dict]


def id_of(person: dict) -> str:
    """The id of a member or an invited person."""
    return person.get("staff_id") or _id(person.get("email") or "", person.get("full_name") or "")


def listed_id(entry: dict) -> str:
    return _id(entry.get("email") or "", entry.get("name") or "")


def roster(repo, profile: Optional[dict] = None) -> Roster:
    profile = profile or repo.get_clinic_profile() or {}
    left = [{**t, "id": listed_id(t), "email": (t.get("email") or "").lower()} for t in profile.get("staff") or [] if t.get("name")]
    staff, invites = repo.list_staff(), repo.list_invites()
    claimed = {p["staff_id"] for p in staff + invites if p.get("staff_id")}

    def find(p: dict) -> Optional[dict]:
        if p.get("staff_id"):
            return next((t for t in left if t["id"] == p["staff_id"]), None)
        email, name = (p.get("email") or "").lower(), _plain(p.get("full_name") or "")
        return next((t for t in left if (t["email"] == email if t["email"] else
                                         t["id"] not in claimed and _plain(t["name"]) == name)), None)

    def known(p: dict) -> dict:
        """The old list fills in what the membership does not say."""
        entry = find(p)
        if entry is None:
            return p
        left.remove(entry)
        return {**{k: entry[k] for k in ("qualification", "experience_years") if entry.get(k)}, **p, "listed_role": entry.get("role") or ""}

    active = [known(m) for m in staff if m.get("status", "active") == "active"]
    waiting = [known(i) for i in invites]
    for m in staff:                     # whoever was removed from the team is not on the old list either
        if m.get("status", "active") != "active":
            known(m)
    return Roster(active, waiting, left)


def members(repo) -> List[dict]:
    """Everyone in the clinic's team, doctors first. Someone who left is not in it."""
    profile = repo.get_clinic_profile() or {}
    team = roster(repo, profile)
    owner_qualification = (profile.get("credentials") or {}).get("owner_qualification") or ""
    out: List[dict] = []
    for m in team.active + team.waiting:
        title = permissions.title_of(m)
        out.append({"id": id_of(m), "user_id": m.get("user_id", ""), "role": m["role"],
                    "name": m.get("full_name") or (m.get("email") or "").split("@")[0],
                    "designation": title if m.get("designation") else m.get("listed_role") or title,
                    "qualification": m.get("qualification") or (owner_qualification if m["role"] == "owner" else "")})
    for t in team.listed:
        out.append({"id": t["id"], "user_id": "", "name": t["name"], "role": "",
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
