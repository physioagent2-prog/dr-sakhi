"""The staff performance report: one person, one period. It has the clinic's own letterhead and colours, but no design of its own in
PDF and Invoice Design, because it is for the clinic and never goes to a patient."""

from typing import Callable, List, Optional

from ..recovery import STATUSES
from .engine import Page
from .model import Design, Section
from .shared import sign_block

ROWS = 60  # of each table; the app shows the rest


def _n(value: Optional[float], unit: str = "") -> str:
    return "No data yet" if value is None else f"{value:g}{unit}"


def important(d: dict) -> List[str]:
    """What the numbers say, in sentences. Only counts: how good somebody is, is for people to judge."""
    n = d["numbers"]
    w, a, doc, fb, pr = (n[k] for k in ("workload", "activity", "documentation", "feedback", "progress"))
    out = []
    if doc["pending"]:
        out.append(f"{doc['pending']} session{'s' if doc['pending'] > 1 else ''} in this period still without a recovery update.")
    if a["unmarked"]:
        out.append(f"{a['unmarked']} session{'s are' if a['unmarked'] > 1 else ' is'} over, but not marked as completed or missed.")
    if a["missed"]:
        out.append(f"Patients missed {a['missed']} session{'s' if a['missed'] > 1 else ''}.")
    if pr["worsening"]:
        out.append(
            f"{pr['worsening']} active patient{'s are' if pr['worsening'] > 1 else ' is'} reported as worsening or needing a doctor."
        )
    if pr["unknown"]:
        out.append(f"{pr['unknown']} active patient{'s have' if pr['unknown'] > 1 else ' has'} no recovery update yet.")
    if fb["count"] and d["feedback_shown"]:
        out.append(f"{fb['count']} patient{'s' if fb['count'] > 1 else ''} gave feedback, {fb['average']:g} of 5 stars on average.")
    out += [f"{r['patient_name']}: {'; '.join(x['label'] for x in r['reasons'] if not x['reviewed'])}." for r in d["attention"][:8]]
    if not w["sessions"] and not w["active"]:
        out.append("No sessions and no active patients in this period.")
    return out


def _table(p: Page, title: str, head: List[str], widths: List[float], rows: List[List[str]], empty: str) -> None:
    p.heading(title, 18 if rows else 0)  # with the table's head and its first rows
    if not rows:
        p.text_block(empty)
        return
    p.table(head, widths, rows[:ROWS], range(len(head)), 8.2)  # type: ignore[arg-type]
    if len(rows) > ROWS:
        p.ln(1.5)
        p.text_block(f"And {len(rows) - ROWS} more. The app shows all of them.")


def staff_report(d: dict, pad: dict) -> bytes:
    who, n = d["person"], d["numbers"]
    base = Design.model_validate(pad.get("design") or {}).model_dump()
    base.update(sections=[], language="en")
    base["page"].update(size="A4", landscape=False)
    text = " ".join(
        [who["name"], *(c["patient_name"] for c in d["cases"]), *(s["patient_name"] + s["notes"] for s in d["sessions"][:ROWS])]
    )
    p = Page(base, pad, f"Staff report {who['name']}", text, f"{pad.get('clinic') or ''} | Staff report, for the clinic only")
    w, a, doc, fb, pr = (n[k] for k in ("workload", "activity", "documentation", "feedback", "progress"))
    label = {"unmarked": "Not marked yet"}

    def title() -> None:
        height = p.style(15, True, p.brand, heading=True)
        p.multi_cell(p.width, height * 1.07, "Staff Performance Report", align="L", new_x="LMARGIN", new_y="NEXT")

    def person() -> None:
        p.facts(
            [
                ("Name", who["name"]),
                ("Designation", who["designation"]),
                ("Qualification", who["qualification"]),
                ("Period", f"{p.day(d['since'])} to {p.day(d['until'])}"),
                ("Made by", d["made_by"]),
                ("Made on", p.day(d["made_at"][:10])),
            ]
        )

    def group(name: str, rows: List[tuple]) -> Callable[[], None]:
        def draw() -> None:
            p.heading(name)
            p.pairs([(k, str(v)) for k, v in rows])

        return draw

    cells = [
        (
            "Workload",
            [
                ("Patients assigned", w["assigned"]),
                ("Under treatment now", w["active"]),
                ("Patients seen", w["handled"]),
                ("Sessions in the period", w["sessions"]),
                ("Coming sessions", w["upcoming"]),
            ],
        ),
        (
            "Sessions and attendance",
            [
                ("Completed", a["completed"]),
                ("Missed", a["missed"]),
                ("Cancelled", a["cancelled"]),
                ("Not marked yet", a["unmarked"]),
                ("Attendance", _n(a["attendance"], "%")),
            ],
        ),
        (
            "Recovery updates",
            [("Written", doc["written"]), ("Still to be written", doc["pending"]), ("Complete", _n(doc["completion"], "%"))],
        ),
        (
            "Progress of active patients",
            [
                ("Improving", pr["improving"]),
                ("No significant change", pr["unchanged"]),
                ("Worsening or doctor review", pr["worsening"]),
                ("No update yet", pr["unknown"]),
            ],
        ),
    ]
    if d["feedback_shown"]:
        cells.append(("Patient feedback", [("Answers", fb["count"]), ("Average", _n(fb["average"], " of 5"))]))

    def patients() -> None:
        _table(
            p,
            "Patients",
            ["Patient", "Treatment plan", "Sessions", "Next appointment", "Recovery"],
            [50, 34, 24, 34, 40],
            [
                [
                    c["patient_name"] + (f"\n{c['age']} years" if c["age"] is not None else ""),
                    f"{c['status']}\nsince {p.day(c['start'])}",
                    f"{c['completed']} of {c['total']}",
                    p.day(c["next"]["date"]) if c["next"] else "None",
                    STATUSES.get(c["recovery"], "No update yet"),
                ]
                for c in d["cases"]
            ],
            "No patients are assigned.",
        )

    def sessions() -> None:
        _table(
            p,
            "Sessions in this period",
            ["Date", "Patient", "Session", "Status", "Recovery update"],
            [32, 46, 26, 26, 52],
            [
                [
                    f"{p.day(s['date'])}\n{p.clock(s['time']) if s['time'] else ''}",
                    s["patient_name"],
                    s["session_type"],
                    label.get(s["state"], s["state"].capitalize()),
                    STATUSES.get(s["update_status"], "To be written" if s["due"] else "None"),
                ]
                for s in d["sessions"]
            ],
            "No sessions in this period.",
        )

    def notes() -> None:
        p.heading("Important observations")
        p.bullets(important(d) or ["Nothing special in this period."])
        p.ln(1)
        p.text_block(
            "These are counts from the clinic's records. A busy or a quiet period, and how ill the patients are, change them, so they are "
            "not a mark for how well somebody works."
        )

    def sign() -> None:
        sign_block(p, "Seen by", [(d["made_by"], 8, False, None)], None, None)

    def part(draw: Callable[[], None], **style) -> tuple:
        return Section(id="x", style=style).model_dump(), draw

    p.flow(
        [
            part(title, before=0),
            part(person, before=2),
            *(part(group(*c), place="row" if i % 2 == 0 else "beside", before=5) for i, c in enumerate(cells)),
            part(notes, before=5),
            part(patients, before=6),
            part(sessions, before=6),
            part(sign, before=6),
        ]
    )
    return bytes(p.output())
