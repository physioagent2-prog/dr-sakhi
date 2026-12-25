"""The sections of the treatment plan and the appointment plan. Input for the first is the document the doctor approved and edited
(treatment.service.build_document), for the second the appointments as they are saved now."""

import io
import re
from datetime import date
from typing import List, Optional

from PIL import Image

from ..billing.calc import rupees
from . import catalog, words
from .catalog import Option, section
from .engine import BAD, Page, as_lines
from .shared import review_section, sign_block

STATUS_WORDS = {"Confirmed": "Scheduled"}
SAFE = "Safety advice is never left out"


# ---------- treatment plan ----------


@section("treatment", "title", "Title", "Physiotherapy Treatment Plan", before=0, align="center")
@section("appointment", "title", "Title", "Appointment Plan", before=0, align="center")
def title_(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    height = p.style(15, True, p.brand, heading=True)
    p.multi_cell(p.width, height * 1.07, title, align=p.align or "L", new_x="LMARGIN", new_y="NEXT")


@section(
    "treatment",
    "patient",
    "Patient",
    why="The plan must say whose it is",
    headed=False,
    before=2,
    options=[
        Option("age", "Age"),
        Option("gender", "Gender"),
        Option("phone", "Phone"),
        Option("patient_id", "Patient ID", False),
        Option("dates", "Assessment and plan date"),
    ],
)
def patient(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    who, dates = d.get("patient") or {}, d.get("dates") or {}
    p.facts(
        [
            ("Patient", who.get("name")),
            ("Age", _years(p, who.get("age")) if o["age"] else ""),
            ("Gender", p.t(who.get("gender") or "") if o["gender"] else ""),
            ("Phone", who.get("phone") if o["phone"] else ""),
            ("Patient ID", who.get("patient_id") if o["patient_id"] else ""),
            ("Assessment date", _day(p, dates.get("assessment")) if o["dates"] else ""),
            ("Plan date", _day(p, dates.get("plan")) if o["dates"] else ""),
        ]
    )


def _years(p: Page, age) -> str:
    return f"{age} {p.t('years')}" if age not in (None, "") else ""


def _day(p: Page, value: Optional[str]) -> str:
    try:
        return p.day(value)
    except ValueError:
        return str(value)  # changed by hand in the document


@section(
    "treatment",
    "doctor",
    "Doctor and staff",
    on=False,
    headed=False,
    has=lambda d, o, p: (d.get("doctor") or {}).get("name") or (d.get("staff") or {}).get("name"),
)
def doctor(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    who, staff = d.get("doctor") or {}, d.get("staff") or {}
    p.facts(
        [
            ("Doctor", ", ".join(v for v in (who.get("name"), who.get("credentials")) if v)),
            ("Treating staff", ", ".join(v for v in (staff.get("name"), staff.get("designation")) if v)),
        ]
    )


@section(
    "treatment",
    "summary",
    "Clinical summary",
    "Clinical summary",
    options=[Option("findings", "Main findings")],
    has=lambda d, o, p: d.get("summary") or (o["findings"] and as_lines(d.get("findings"))),
)
def summary(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.text_block(d.get("summary") or "")
    if o["findings"]:
        p.bullets(d.get("findings"))


@section("treatment", "goals", "Goals", "Goals", has=lambda d, o, p: any(as_lines(v) for v in (d.get("goals") or {}).values()))
def goals(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    for name, key in (("Short-term", "short_term"), ("Long-term", "long_term")):
        if as_lines(d["goals"].get(key)):
            p.sub(p.t(name))
            p.bullets(d["goals"][key])


@section(
    "treatment", "schedule", "Recommended treatment", "Recommended treatment", has=lambda d, o, p: any((d.get("schedule") or {}).values())
)
def schedule(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    s = d["schedule"]
    p.heading(title)
    p.facts(
        [
            ("Duration", f"{s['duration_weeks']} {p.t('weeks')}" if s.get("duration_weeks") else ""),
            ("Sessions per week", s.get("sessions_per_week")),
            ("Total sessions", s.get("estimated_sessions")),
            ("Session length", f"{s['session_minutes']} {p.t('minutes')}" if s.get("session_minutes") else ""),
        ]
    )


@section(
    "treatment", "measures", "How progress is measured", "How we measure progress", has=lambda d, o, p: as_lines(d.get("outcome_measures"))
)
def measures(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.bullets(d["outcome_measures"])


@section(
    "treatment",
    "phases",
    "Phases",
    "Phases",
    has=lambda d, o, p: d.get("phases"),
    options=[Option("layout", "Shown as", "table", (("table", "Table"), ("cards", "Cards"), ("text", "Text")))],
)
def phases(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title, after=8)
    if o["layout"] == "table":
        p.table(
            ["Phase", "When", "Goals", "Move on when"],
            [46, 26, 56, 54],
            [
                [
                    ph.get("name") or "",
                    ph.get("weeks") or "",
                    ", ".join(as_lines(ph.get("goals"))),
                    ", ".join(as_lines(ph.get("move_on_when"))),
                ]
                for ph in d["phases"]
            ],
            (0, 1, 2, 3),
        )
        return
    for ph in d["phases"]:

        def one(ph=ph) -> None:
            p.sub(" · ".join(v for v in (ph.get("name"), ph.get("weeks")) if v))
            p.text_block(ph.get("focus") or "", 8.4, p.grey)
            p.bullets(ph.get("goals"))
            if as_lines(ph.get("move_on_when")):
                p.text_block(f"{p.t('Move on when')}: {', '.join(as_lines(ph['move_on_when']))}", 8.4, p.grey)

        p.card(one, framed=o["layout"] == "cards")


PICTURES = {"small": 24, "medium": 38, "large": 56}
EXERCISES = [
    Option("layout", "Shown as", "text", (("text", "Text"), ("cards", "Cards"), ("table", "Table"))),
    Option("pictures", "Pictures", "medium", (("", "None"), ("small", "Small"), ("medium", "Medium"), ("large", "Large"))),
    Option("videos", "QR code of the video"),
    Option("purpose", "What it is for"),
    Option("steps", "How to do it, step by step"),
    Option("equipment", "Equipment"),
    Option("change", "Easier and harder"),
]


def plain_name(name: str) -> str:
    """How an exercise is found again in the clinic's list of pictures and videos."""
    return re.sub(r"[^\w]+", " ", re.sub(r"\(.*?\)", "", name or "").lower()).strip()


def _exercises(p: Page, rows: List[dict], o: dict) -> None:
    media = p.pad.get("media") or {}
    if o["layout"] == "table":
        out = []
        for n, e in enumerate(rows, 1):
            how = " ".join(f"{i}. {step}" for i, step in enumerate(as_lines(e.get("how")), 1)) if o["steps"] else ""
            out.append(
                [
                    str(n),
                    f"{e.get('name', '')}\n{' '.join(v for v in (e.get('purpose') if o['purpose'] else '', how) if v)}",
                    ", ".join(v for v in (e.get("dose"), e.get("rest") and f"{p.t('Rest')}: {e['rest']}") if v),
                    e.get("frequency") or "",
                    e.get("precautions") or "",
                ]
            )
        p.table(["#", "Exercise", "Dose", "How often", "Take care"], [7, 62, 38, 32, 43], out, (0, 1, 2, 3, 4))
        return
    for n, e in enumerate(rows, 1):
        extra = media.get(plain_name(e.get("name", ""))) or {}
        p.card(lambda n=n, e=e, extra=extra: _exercise(p, n, e, o, extra), framed=o["layout"] == "cards")


def _exercise(p: Page, n: int, e: dict, o: dict, media: dict) -> None:
    image, video = media.get("image") if o["pictures"] else None, media.get("video") if o["videos"] else ""
    kept, top, below = p.width, p.get_y(), 0.0
    if image or video:
        side = min(PICTURES.get(o["pictures"], 24) if image else 20, 60) * p.unit
        side = min(side, p.width * 0.4)
        x, y = p.left + p.width - side, top + 1
        if image:
            with Image.open(io.BytesIO(image)) as picture:
                tall = min(side * picture.height / picture.width, side * 1.3)
            p.picture(image, x, y, side, tall)
            y += tall + 1.5
        if video:
            size = min(side, 20 * p.unit)
            p.qr(video, x + (side - size) / 2, y, size, link=video, alt=f"Video: {e.get('name', '')}")
            y += size
            step = p.style(7, False, p.grey)
            p.set_xy(x, y)
            p.cell(side, step, p.t("Scan for the video"), align="C", link=video)
            y += step
        below = y + 1
        p.set_xy(p.left, top)
        p.width -= side + 4 * p.unit
        p.r_margin = p.w - p.left - p.width
    p.sub(f"{n}. {e.get('name', '')}")
    p.facts(
        [
            ("Dose", e.get("dose")),
            ("How often", e.get("frequency")),
            ("Rest", e.get("rest")),
            ("Equipment", e.get("equipment") if o["equipment"] else ""),
        ]
    )
    if o["purpose"]:
        p.text_block(e.get("purpose") or "", 8.4, p.grey)
    if o["steps"]:
        for i, step in enumerate(as_lines(e.get("how")), 1):
            p.text_block(f"{i}. {step}", 8.6, indent=3)
    if e.get("precautions"):
        p.text_block(f"{p.t('Take care')}: {e['precautions']}", 8.4, p.sign_colour(BAD))
    if o["change"]:
        p.text_block("   ".join(f"{p.t(word)}: {e[k]}" for word, k in (("Easier", "easier"), ("Harder", "harder")) if e.get(k)), 8, p.grey)
    p.width = kept
    p.r_margin = p.w - p.left - p.width
    if below and p.get_y() < below and top < below:
        p.set_y(below)


@section(
    "treatment",
    "clinic_exercises",
    "Exercises in the clinic",
    "Exercises in the clinic",
    has=lambda d, o, p: d.get("clinic_exercises"),
    options=EXERCISES,
)
def clinic_exercises(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title, after=34 * p.unit)
    _exercises(p, d["clinic_exercises"], o)


@section(
    "treatment",
    "home",
    "Home programme",
    "Home programme",
    options=EXERCISES,
    has=lambda d, o, p: (d.get("home_programme") or {}).get("exercises") or (d.get("home_programme") or {}).get("instructions"),
)
def home(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    h = d["home_programme"]
    p.heading(title)
    p.text_block(h.get("instructions") or "")
    p.facts([("How often", h.get("frequency")), ("How long", h.get("duration"))])
    p.bullets(h.get("precautions"))
    if h.get("exercises"):
        _exercises(p, h["exercises"], o)


@section("treatment", "safety", "Safety", "Safety", why=SAFE, has=lambda d, o, p: any((d.get("safety") or {}).values()))
def safety(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    s = d["safety"]
    p.heading(title)
    for name, key in (
        ("Stop and call the clinic if", "warning_signs"),
        ("Precautions", "precautions"),
        ("Preventing falls", "fall_prevention"),
    ):
        if as_lines(s.get(key)):
            p.sub(p.t(name))
            p.bullets(s[key])
    if s.get("pain_monitoring"):
        p.sub(p.t("Pain"))
        p.text_block(s["pain_monitoring"])


@section("treatment", "appointments", "Appointments", "Appointments", on=False, has=lambda d, o, p: d.get("appointments"))
def plan_appointments(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title, after=8)
    p.table(["Session", "Date", "Day", "Time"], [22, 52, 40, 34], [_visit(p, a)[:4] for a in d["appointments"]], (0, 1, 2, 3), 8.4)


@section("treatment", "notes", "Notes from the physiotherapist", "Notes from your physiotherapist", has=lambda d, o, p: d.get("notes"))
def notes(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.text_block(d["notes"])


@section(
    "treatment",
    "disclaimer",
    "Disclaimer",
    "Please note",
    on=False,
    before=5,
    text="This plan was made for you after your assessment. Do not share it with others. Stop and call the clinic if you feel worse.",
)
def disclaimer(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.text_block(text, 8, p.grey)


@section("treatment", "approved", "Approval date", headed=False, before=6, width=52, has=lambda d, o, p: d.get("approved_on"))
def approved(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.text_block(f"{p.t('Approved on')} {_day(p, d['approved_on'])}", 8.5, p.grey)


@section(
    "treatment",
    "sign",
    "Doctor's signature",
    why="The doctor who approved the plan",
    headed=False,
    before=6,
    place="beside",
    width=40,
    options=[
        Option("signature", "Saved signature of the doctor"),
        Option("stamp", "Clinic stamp", False),
        Option("registration", "Registration number"),
    ],
)
def sign(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    who = d.get("doctor") or {}
    sign_block(
        p,
        "",
        [
            (who.get("name") or "", 9, True, None),
            (who.get("credentials") or "", 8, False, p.grey),
            (f"{p.t('Reg. no.')}: {who['registration']}" if who.get("registration") and o["registration"] else "", 8, False, p.grey),
        ],
        p.pad.get("doctor_signature") if o["signature"] else None,
        p.pad.get("stamp") if o["stamp"] else None,
    )


@section(
    "treatment",
    "patient_sign",
    "Patient's signature",
    on=False,
    before=6,
    width=52,
    text="The plan was explained to me and I agree with it.",
)
def patient_sign(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.text_block(text, 8)
    sign_block(
        p,
        "",
        [((d.get("patient") or {}).get("name") or "", 8.5, True, None), (p.t("Signature of the patient"), 7.5, False, p.grey)],
        None,
        None,
    )


# ---------- appointment plan ----------


@section(
    "appointment",
    "people",
    "Patient, doctor and staff",
    why="The plan must say whose it is",
    headed=False,
    before=2,
    options=[
        Option("age", "Age and gender"),
        Option("phone", "Phone"),
        Option("doctor", "Doctor"),
        Option("staff", "Treating staff"),
        Option("frame", "Boxes"),
    ],
)
def people(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    who, care = d["patient"], d["care"]
    boxes = [
        (
            "Patient",
            who["name"],
            [
                ", ".join(x for x in (_years(p, who.get("age")), p.t(who.get("gender") or "")) if x) if o["age"] else "",
                who.get("phone") if o["phone"] else "",
            ],
        ),
        *([("Doctor", care["doctor_name"], [care.get("doctor_designation")])] if o["doctor"] else []),
        *([("Treating staff", care["staff_name"], [care.get("staff_designation")])] if o["staff"] else []),
    ]
    gap, top = 4 * p.unit, p.get_y()
    p.room(26 * p.unit)
    top = p.get_y()
    width = (p.width - gap * (len(boxes) - 1)) / len(boxes)
    bottom, inner = top, 3 * p.unit if o["frame"] else 0
    for i, (label, name, more) in enumerate(boxes):
        p.set_y(top + (2.5 * p.unit if o["frame"] else 0))
        y = p.stack(
            [(p.t(label).upper(), 7, True, p.grey), (name, 10, True, None), *[(m, 8, False, p.grey) for m in more if m]],
            p.left + inner + i * (width + gap),
            width - 2 * inner,
            "L",
        )
        bottom = max(bottom, y)
    if o["frame"]:
        p.set_draw_color(*p.rule)
        p.set_line_width(0.2)
        for i in range(len(boxes)):
            p.rect(p.left + i * (width + gap), top, width, bottom - top + 2 * p.unit, round_corners=True, corner_radius=2 * p.unit)
        bottom += 2 * p.unit
    p.set_xy(p.left, bottom)


@section(
    "appointment",
    "treatment",
    "Treatment",
    "Treatment",
    options=[Option("goal", "Main goal"), Option("fee", "Fee per session and estimate")],
)
def treatment(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    care = d["care"]
    fee = care.get("fee_paise") if o["fee"] else 0
    p.heading(title)
    if o["goal"]:
        p.text_block(d.get("goal") or "", 9.2)
    p.facts(
        [
            ("Duration", f"{care['duration_weeks']} {p.t('weeks')}"),
            ("Sessions per week", care["sessions_per_week"]),
            ("Total sessions", care["total_sessions"]),
            ("Session length", f"{d['minutes']} {p.t('minutes')}"),
            *([("Fee per session", rupees(fee)), ("Estimated total", rupees(fee * care["total_sessions"]))] if fee else []),
        ]
    )
    if fee:
        p.text_block(p.t("The total is an estimate for the planned sessions. It is not a bill or a receipt."), 7.6, p.grey)


def _visit(p: Page, a: dict) -> List[str]:
    day = date.fromisoformat(a["date"]) if a["date"] else None
    return [
        str(a["session_number"]),
        p.day(a["date"]) if day else p.t("To be decided"),
        words.weekday(day, p.language) if day else "-",
        p.clock(a["time"]) or "-",
        a.get("staff_name") or "-",
        p.t(STATUS_WORDS.get(a["status"], a["status"])),
    ]


@section(
    "appointment",
    "appointments",
    "Table of appointments",
    "Appointments",
    why="The plan is this table",
    options=[
        Option("day", "Day of the week"),
        Option("status", "Status"),
        Option("staff", "Staff of each session", "auto", (("auto", "When it is not always the same"), ("yes", "Always"), ("no", "Never"))),
    ],
)
def appointments(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title, after=8)
    differ = any(a.get("staff_id") != d["care"].get("staff_id") for a in d["appointments"])
    staff = o["staff"] == "yes" or (o["staff"] == "auto" and differ)
    columns = [
        ("Session", 20, True),
        ("Date", 46, True),
        ("Day", 32, o["day"]),
        ("Time", 28, True),
        ("With", 44, staff),
        ("Status", 28, o["status"]),
    ]
    shown = [i for i, c in enumerate(columns) if c[2]]
    p.table(
        [columns[i][0] for i in shown],
        [columns[i][1] for i in shown],
        [[_visit(p, a)[i] for i in shown] for a in d["appointments"]],
        range(len(shown)),
        9,
    )  # type: ignore[arg-type]


@section("appointment", "remember", "Please remember", "Please remember", has=lambda d, o, p: as_lines(d.get("instructions")))
def remember(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.bullets(d["instructions"])


@section(
    "appointment",
    "contact",
    "Phone to call for a change",
    "To change an appointment, call",
    headed=False,
    before=2,
    has=lambda d, o, p: p.pad.get("phone"),
)
def contact(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    height = p.style(9, True, p.brand) * 1.8
    p.room(height + 2)
    p.set_fill_color(*p.tint)
    p.set_x(p.left)
    p.cell(
        p.width, height, f"{title} {p.pad['phone']}", align=p.align or "C", fill=p.back == (255, 255, 255), new_x="LMARGIN", new_y="NEXT"
    )


def _next(d: dict) -> Optional[dict]:
    from ..billing.calc import today_ist

    today = today_ist().isoformat()
    return next((a for a in d["appointments"] if a["date"] and a["time"] and a["date"] >= today), None)


def calendar(d: dict, clinic: str) -> str:
    """The next appointment for the calendar of a phone. It names the clinic only: anyone could scan the paper."""
    from datetime import datetime, timedelta

    a = _next(d)
    start = datetime.fromisoformat(f"{a['date']}T{a['time'][:5]}")  # type: ignore[index]
    name = " ".join(re.sub(r"[\r\n,;\\]+", " ", clinic).split())
    return "\n".join(
        [
            "BEGIN:VEVENT",
            f"SUMMARY:{name}",
            f"DTSTART:{start:%Y%m%dT%H%M%S}",
            f"DTEND:{start + timedelta(minutes=d['minutes']):%Y%m%dT%H%M%S}",
            "END:VEVENT",
        ]
    )


@section(
    "appointment",
    "calendar",
    "QR code of the next appointment",
    "Scan to save your next appointment",
    on=False,
    has=lambda d, o, p: _next(d),
)
def calendar_(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    size, a = min(30 * p.unit, p.width), _next(d)
    p.room(size + 12)
    p.heading(title)
    y = p.get_y()
    p.qr(calendar(d, p.pad.get("clinic") or ""), p.left, y, size, alt="QR code of the next appointment, for your calendar")
    p.set_y(y + size / 2 - 5)
    p.stack([(p.day(a["date"]), 10, True, None), (p.clock(a["time"]), 10, False, None)], p.left + size + 4, p.width - size - 4, "L")
    p.set_xy(p.left, y + size)


@section(
    "appointment", "sign", "Signature", on=False, headed=False, before=6, width=40, side="right", options=[Option("stamp", "Clinic stamp")]
)
def plan_sign(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    care = d["care"]
    sign_block(
        p,
        "",
        [(care["doctor_name"], 9, True, None), (care.get("doctor_designation") or "", 8, False, p.grey)],
        None,
        p.pad.get("stamp") if o["stamp"] else None,
    )


review_section("treatment appointment")


# ---------- the documents ----------


def treatment_plan(d: dict, approved_on: str = "", pad: Optional[dict] = None, sample: bool = False) -> Page:
    return catalog.make(
        "treatment", {**d, "approved_on": approved_on}, pad, "Physiotherapy treatment plan", d.get("footer") or "", sample=sample
    )


def appointment_plan(d: dict, pad: Optional[dict] = None, sample: bool = False) -> Page:
    return catalog.make(
        "appointment",
        d,
        pad,
        "Appointment plan",
        f"{(pad or {}).get('clinic') or ''} | Appointment plan of {d['patient']['name']}",
        sample=sample,
    )
