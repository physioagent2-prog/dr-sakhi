"""More > Staff & Patient Monitoring. Every number is counted from the clinic's own records at the moment it is asked for; nothing
is estimated, nobody is ranked, and nothing here changes a treatment plan.

One `Snapshot` reads what is needed once. A *case* is a patient with an approved treatment plan: the plan, its appointments, and the
recovery updates written after them. Workload, activity, documentation, patient feedback and clinical progress are kept apart,
because a full diary says nothing about how well somebody works.
"""

from datetime import date, datetime, timedelta
from typing import Dict, List, Optional

from . import feedback, people, recovery, scheduling
from .billing.calc import IST, now_ist, today_ist
from .treatment.context import patient_age
from .treatment.store import TreatmentStore

STALLED_DAYS = 10  # an active plan without a visit and without a next appointment
MISSED_TIMES, MISSED_DAYS = 2, 30
PAIN_STEP = 2
KEPT_DAYS = 400  # how far back updates and feedback are read

REASONS = {
    "worse": "Condition worsening",
    "review": "Doctor review asked for",
    "concern": "Concern written by the staff",
    "pain": "Pain is going up",
    "overdue": "Recovery update overdue",
    "missed": "Missed several appointments",
    "stalled": "Treatment has stopped",
    "reassess": "Time to assess again",
    "feedback": "Low patient feedback",
}
SERIOUS = ("worse", "review", "concern", "pain")


def plan_status(care: dict, appts: List[dict], now: Optional[datetime] = None) -> dict:
    """How far a plan is. The dashboard shows the same."""
    count = {s: sum(a["status"] == s for a in appts) for s in ("Confirmed", "Pending", "Completed", "Missed", "Cancelled")}
    at = (now or now_ist()).strftime("%Y-%m-%d %H:%M")
    coming = sorted(
        (a for a in appts if a["status"] == "Confirmed" and f"{a['date']} {a['time']}" >= at), key=lambda a: (a["date"], a["time"])
    )
    total = care.get("total_sessions") or 0
    started = count["Completed"] or count["Confirmed"] > len(coming)
    done = count["Completed"] >= (total or 1) and not coming and not count["Pending"]
    label = "Completed" if done else "In progress" if started else "Scheduled" if coming or count["Pending"] else "Not scheduled"
    return {"status": label, "coming": coming, "count": count, "remaining": max(0, total - count["Completed"])}


class Snapshot:
    def __init__(self, ctx, with_feedback: bool = True):
        repo = self.repo = ctx.repo
        self.now, self.today = now_ist(), today_ist().isoformat()
        self.settings = recovery.settings(repo)
        self.staff = people.cards(repo)
        self.patients = {p["id"]: p for p in repo.list_patients()}
        self.appts = [a for a in repo.list_appointments(include_cancelled=True) if a["patient_id"] in self.patients]
        self.care = [c for c in TreatmentStore(repo).list_care() if c["patient_id"] in self.patients]
        self.updates = [u for u in recovery.updates(repo).recent(KEPT_DAYS) if u["patient_id"] in self.patients]  # newest first
        self.feedback = [f for f in feedback.answers(repo).recent(KEPT_DAYS) if f["patient_id"] in self.patients] if with_feedback else []
        self.written = {u["appointment_id"] for u in self.updates}
        self.reviewed = {i["SK"]: i for i in repo.t.query_partition("PK", f"{repo.p}#ATTENTION")}

        by_patient: Dict[str, List[dict]] = {}
        for a in self.appts:
            by_patient.setdefault(a["patient_id"], []).append(a)
        self.by_patient = {k: sorted(v, key=lambda a: (a["date"], a["time"])) for k, v in by_patient.items()}
        self.updates_of: Dict[str, List[dict]] = {}
        for u in self.updates:
            self.updates_of.setdefault(u["patient_id"], []).append(u)
        self.cases = self._cases()

    # ---------- cases ----------
    def _cases(self) -> List[dict]:
        newest: Dict[str, str] = {}
        for c in self.care:
            newest[c["patient_id"]] = max(newest.get(c["patient_id"], ""), c.get("approved_at") or "")
        out = []
        for c in self.care:
            p, appts = (
                self.patients[c["patient_id"]],
                [a for a in self.by_patient.get(c["patient_id"], []) if a.get("plan_id") == c["plan_id"]],
            )
            st, ups = plan_status(c, appts, self.now), [u for u in self.updates_of.get(p["id"], []) if u.get("plan_id") == c["plan_id"]]
            held = [a for a in appts if recovery.happened(a, self.now)]
            nxt = st["coming"][0] if st["coming"] else None
            active = st["status"] != "Completed" and (c.get("approved_at") or "") == newest[p["id"]]
            out.append(
                {
                    "patient_id": p["id"],
                    "patient_name": p["full_name"],
                    "age": patient_age(p),
                    "gender": p.get("gender") or "",
                    "plan_id": c["plan_id"],
                    "doctor_id": c.get("doctor_id") or "",
                    "doctor_name": c.get("doctor_name") or "",
                    "staff_id": c.get("staff_id") or "",
                    "staff_name": c.get("staff_name") or "",
                    "start": (c.get("approved_at") or "")[:10],
                    "weeks": c.get("duration_weeks") or 0,
                    "per_week": c.get("sessions_per_week") or 0,
                    "total": c.get("total_sessions") or 0,
                    "status": st["status"],
                    "active": active,
                    "completed": st["count"]["Completed"],
                    "missed": st["count"]["Missed"],
                    "remaining": st["remaining"],
                    "upcoming": len(st["coming"]),
                    "waiting": st["count"]["Pending"],
                    "next": nxt
                    and {"id": nxt["id"], "date": nxt["date"], "time": nxt["time"], "session_number": nxt.get("session_number")},
                    "last": held[-1]["date"] if held else "",
                    "last_id": held[-1]["id"] if held else "",
                    "recovery": ups[0]["status"] if ups else "",
                    "recovery_at": ups[0]["created_at"] if ups else "",
                    "recovery_comment": (ups[0].get("comment") or ups[0].get("condition") or "") if ups else "",
                    "updates": len(ups),
                    "due": sum(self.wants(a) for a in appts),
                }
            )
        return sorted(out, key=lambda c: (not c["active"], c["patient_name"].lower(), c["plan_id"]))

    def wants(self, appt: dict) -> bool:
        return recovery.wants_update(appt, self.written, self.settings["since"], self.now)

    # ---------- attention ----------
    def attention(self) -> List[dict]:
        """One row per patient, with every reason. A reason that was marked as reviewed stays reviewed until something new happens:
        its key names the update, session or answer behind it."""
        rows = []
        active = {}
        for c in self.cases:
            active.setdefault(c["patient_id"], c)
        low = {}
        for f in self.feedback:
            if f["rating"] <= feedback.NEGATIVE and f["day"] >= self._ago(60):
                low.setdefault(f["patient_id"], []).append(f)
        for pid in self.patients:
            case, ups = active.get(pid), self.updates_of.get(pid, [])
            found = [*self._from_updates(ups), *self._from_visits(pid, case), *self._from_plan(case, ups)]
            found += [
                self._reason(
                    "feedback", f["id"], f["created_at"], f"{f['rating']} of 5 stars. {f.get('comments') or ''}".strip(), f.get("reviewed")
                )
                for f in low.get(pid, [])
            ]
            if found:
                found.sort(key=lambda r: (bool(r["reviewed"]), r["kind"] not in SERIOUS, _down(r["at"])))
                still = [r for r in found if not r["reviewed"]]
                visits = [a for a in self.by_patient.get(pid, []) if recovery.happened(a, self.now)]
                p = self.patients[pid]
                rows.append(
                    {
                        "patient_id": pid,
                        "patient_name": p["full_name"],
                        "age": patient_age(p),
                        "staff_id": (case or {}).get("staff_id", ""),
                        "staff_name": (case or {}).get("staff_name", ""),
                        "doctor_id": (case or {}).get("doctor_id", ""),
                        "plan_id": (case or {}).get("plan_id", ""),
                        "status": (case or {}).get("status", ""),
                        "recovery": ups[0]["status"] if ups else "",
                        "recovery_at": ups[0]["created_at"] if ups else "",
                        "recovery_comment": (ups[0].get("comment") or ups[0].get("condition") or "") if ups else "",
                        "last": visits[-1]["date"] if visits else "",
                        "flagged": max(r["at"] for r in (still or found)),
                        "serious": any(r["kind"] in SERIOUS for r in still),
                        "open": len(still),
                        "reasons": found,
                    }
                )
        return sorted(rows, key=lambda r: (not r["open"], not r["serious"], _down(r["flagged"])))

    def _ago(self, days: int) -> str:
        return (date.fromisoformat(self.today) - timedelta(days=days)).isoformat()

    def _reason(self, kind: str, ref: str, at: str, text: str, reviewed: Optional[dict] = None) -> dict:
        key = f"{kind}:{ref}"
        saved = reviewed or self.reviewed.get(key)
        return {
            "key": key,
            "kind": kind,
            "label": REASONS[kind],
            "text": text[:240],
            "at": _moment(at),
            "reviewed": {"by_name": saved.get("by_name", ""), "at": saved.get("at", "")} if saved else None,
        }

    def _from_updates(self, ups: List[dict]) -> List[dict]:
        out = []
        for n, u in enumerate(ups[:10]):
            words = u.get("concerns") or u.get("comment") or u.get("condition") or ""
            if u["status"] in recovery.URGENT and (n == 0 or not u.get("reviewed")):
                out.append(self._reason(u["status"], u["id"], u["created_at"], words, u.get("reviewed")))
            elif u.get("concerns") and not u.get("reviewed"):
                out.append(self._reason("concern", u["id"], u["created_at"], words))
        pain = [u for u in ups if u.get("pain") is not None][:2]
        if len(pain) == 2 and pain[0]["pain"] - pain[1]["pain"] >= PAIN_STEP:
            text = f"Pain went from {pain[1]['pain']} to {pain[0]['pain']} of 10"
            out.append(self._reason("pain", pain[0]["id"], pain[0]["created_at"], text, pain[0].get("reviewed")))
        return out

    def _from_visits(self, pid: str, case: Optional[dict]) -> List[dict]:
        appts, out = self.by_patient.get(pid, []), []
        late = [a for a in appts if self.wants(a) and recovery.is_late(a, self.now)]
        if late:
            text = f"{len(late)} session{'s' if len(late) > 1 else ''} without an update. The oldest is from {_day(late[0]['date'])}"
            out.append(self._reason("overdue", late[-1]["id"], f"{late[-1]['date']}T{late[-1]['time']}", text))
        missed = [a for a in appts if a["status"] == "Missed" and a["date"] >= self._ago(MISSED_DAYS)]
        if len(missed) >= MISSED_TIMES:
            text = f"{len(missed)} missed in the last {MISSED_DAYS} days"
            out.append(self._reason("missed", missed[-1]["id"], f"{missed[-1]['date']}T{missed[-1]['time']}", text))
        if (
            case
            and case["active"]
            and case["remaining"]
            and not case["next"]
            and not case["waiting"]
            and case["last"]
            and case["last"] <= self._ago(STALLED_DAYS)
        ):
            text = f"No visit since {_day(case['last'])} and no next appointment. {case['remaining']} sessions are left"
            out.append(self._reason("stalled", case["last_id"], case["last"], text))
        return out

    def _from_plan(self, case: Optional[dict], ups: List[dict]) -> List[dict]:
        if not case:
            return []
        key = f"{case['patient_id']}.{case['plan_id']}"
        same = [u for u in ups if u.get("plan_id") == case["plan_id"]][:3]
        if len(same) == 3 and all(u["status"] == "none" for u in same):
            return [self._reason("reassess", same[0]["id"], same[0]["created_at"], "No significant change in the last 3 updates")]
        if case["status"] == "Completed" and case["last"] and case["last"] >= self._ago(60) and not self._newer_plan(case):
            return [self._reason("reassess", f"{key}.end", case["last"], "All sessions of the plan are done")]
        if case["active"] and case["start"] and case["weeks"] and case["remaining"] and case["completed"]:
            end = date.fromisoformat(case["start"]) + timedelta(weeks=case["weeks"])
            if end.isoformat() < self.today:
                text = f"The plan was for {case['weeks']} weeks, until {_day(end.isoformat())}. {case['remaining']} sessions are left"
                return [self._reason("reassess", f"{key}.time", end.isoformat(), text)]
        return []

    def _newer_plan(self, case: dict) -> bool:
        return any(c["patient_id"] == case["patient_id"] and (c.get("approved_at") or "")[:10] > case["start"] for c in self.care)

    # ---------- one staff member ----------
    def is_theirs(self, case: dict, staff_id: str) -> bool:
        return case["staff_id"] == staff_id or (case["doctor_id"] == staff_id and not case["staff_id"])

    def performance(self, staff_id: str, since: str, until: str) -> dict:
        """What one person did from `since` to `until`, in five groups that are never added up into one mark."""
        theirs = [a for a in self.appts if a.get("staff_id") == staff_id and a["date"]]
        period = [a for a in theirs if since <= a["date"] <= until]
        completed, missed = ([a for a in period if a["status"] == s] for s in ("Completed", "Missed"))
        cases = [c for c in self.cases if self.is_theirs(c, staff_id)]
        wrote = [u for u in self.updates if u["staff_id"] == staff_id and since <= u["session_date"] <= until]
        due = [a for a in period if self.wants(a)]
        fb = [f for f in self.feedback if f["staff_id"] == staff_id and since <= f["day"] <= until]
        now = {
            k: sum(c["active"] and c["recovery"] in v for c in cases)
            for k, v in (("improving", recovery.IMPROVING), ("unchanged", ("none",)), ("worsening", recovery.URGENT))
        }
        came = len(completed) + len(missed)
        return {
            "workload": {
                "assigned": len(cases),
                "active": sum(c["active"] for c in cases),
                "handled": len({a["patient_id"] for a in completed}),
                "sessions": sum(a["status"] != "Cancelled" for a in period),
                "upcoming": sum(a["status"] == "Confirmed" and not recovery.over(a, self.now) for a in theirs),
            },
            "activity": {
                "completed": len(completed),
                "missed": len(missed),
                "cancelled": sum(a["status"] == "Cancelled" for a in period),
                "unmarked": sum(a["status"] == "Confirmed" and recovery.over(a, self.now) for a in period),
                "attendance": round(100 * len(completed) / came) if came else None,
            },
            "documentation": {
                "written": len(wrote),
                "pending": len(due),
                "completion": round(100 * len(wrote) / (len(wrote) + len(due))) if wrote or due else None,
            },
            "feedback": {"count": len(fb), "average": feedback.average([f["rating"] for f in fb])},
            "progress": {**now, "unknown": sum(c["active"] and not c["recovery"] for c in cases)},
        }

    def person(self, staff_id: str) -> dict:
        m = self.staff.get(staff_id) or {}
        name = m.get("name") or next((a["staff_name"] for a in self.appts if a.get("staff_id") == staff_id), "")
        return {
            "id": staff_id,
            "name": name,
            "designation": m.get("designation", ""),
            "qualification": m.get("qualification", ""),
            "photo": m.get("photo", ""),
            "user_id": m.get("user_id", ""),
            "active": bool(m),
        }

    def staff_ids(self) -> List[str]:
        """Everyone active who treats, or has had a patient or a session. The desk without either is left out."""
        busy = {a.get("staff_id") for a in self.appts} | {c["staff_id"] for c in self.cases} | {c["doctor_id"] for c in self.cases}
        treats = {i for i, m in self.staff.items() if m["role"] in ("owner", "doctor", "") or i in busy}
        return sorted(treats, key=lambda i: self.staff[i]["name"].lower())

    def session_rows(self, staff_id: str, since: str, until: str) -> List[dict]:
        by_appt = {u["appointment_id"]: u for u in self.updates}
        out = []
        for a in self.appts:
            if a.get("staff_id") != staff_id or not (a["date"] and since <= a["date"] <= until):
                continue
            u, over = by_appt.get(a["id"]), recovery.over(a, self.now)
            out.append(
                {
                    "id": a["id"],
                    "date": a["date"],
                    "time": a["time"],
                    "patient_id": a["patient_id"],
                    "patient_name": a["patient_name"],
                    "session_number": a.get("session_number") or 0,
                    "session_type": a.get("session_type") or "",
                    "status": a["status"],
                    "state": session_state(a, over),
                    "update_id": u["id"] if u else "",
                    "update_status": u["status"] if u else "",
                    "due": self.wants(a),
                    "notes": (u.get("comment") or u.get("condition") or "") if u else a.get("notes") or "",
                }
            )
        return sorted(out, key=lambda s: (s["date"], s["time"]), reverse=True)


def session_state(a: dict, over: bool) -> str:
    """completed, missed, cancelled, pending (no fixed time yet), upcoming, or unmarked: the time is over and nobody said how it went."""
    if a["status"] in ("Completed", "Missed", "Cancelled", "Pending"):
        return a["status"].lower()
    return "unmarked" if over else "upcoming"


def _day(day: str) -> str:
    d = date.fromisoformat(day[:10])
    return f"{d.day} {d.strftime('%b %Y')}"


def _moment(at: str) -> str:
    """Any saved time as one kind of text that sorts right."""
    at = at if "T" in at else f"{at}T00:00"
    d = datetime.fromisoformat(at.replace("Z", "+00:00"))
    return (d if d.tzinfo else d.replace(tzinfo=IST)).astimezone(IST).isoformat(timespec="seconds")


def _down(at: str) -> tuple:
    return tuple(-ord(c) for c in at)


# ---------- filters ----------


def period(date_from: Optional[date], date_to: Optional[date]) -> tuple:
    """(since, until) as text. This month when nothing is chosen."""
    until = date_to or (today_ist() if not date_from else max(today_ist(), date_from))
    since = date_from or until.replace(day=1)
    return min(since, until).isoformat(), max(since, until).isoformat()


def before(since: str, until: str) -> tuple:
    """The period of the same length just before. For a whole month, or a month so far: the same days of the month before."""
    a, b = date.fromisoformat(since), date.fromisoformat(until)
    if a.day == 1 and (a.year, a.month) == (b.year, b.month):
        last = a - timedelta(days=1)
        whole = (b + timedelta(days=1)).day == 1
        return last.replace(day=1).isoformat(), (last if whole else last.replace(day=min(b.day, last.day))).isoformat()
    n = (b - a).days + 1
    return (a - timedelta(days=n)).isoformat(), (a - timedelta(days=1)).isoformat()


def overview(s: Snapshot, since: str, until: str, cases: List[dict], appts: List[dict], attention: List[dict], fb: List[dict]) -> dict:
    """The cards. `now` counts how things are at this moment, `period` what happened between the two dates."""
    active = [c for c in cases if c["active"]]
    held = [a for a in appts if a["date"] and since <= a["date"] <= until]
    got = [f for f in fb if since <= f["day"] <= until]
    return {
        "staff": len(s.staff),
        "patients": len({c["patient_id"] for c in active}),
        "plans": len(active),
        "completed": sum(a["status"] == "Completed" for a in held),
        "upcoming": sum(a["status"] == "Confirmed" and not recovery.over(a, s.now) for a in appts),
        "pending": sum(a["status"] == "Pending" or scheduling.is_waiting(a, s.today) for a in appts),
        "improving": len({c["patient_id"] for c in active if c["recovery"] in recovery.IMPROVING}),
        "attention": sum(bool(r["open"]) for r in attention),
        "due": sum(s.wants(a) for a in appts),
        "feedback": len(got),
        "rating": feedback.average([f["rating"] for f in got]),
        "missed": sum(a["status"] == "Missed" for a in held),
        "unmarked": sum(a["status"] == "Confirmed" and recovery.over(a, s.now) for a in appts),
    }
