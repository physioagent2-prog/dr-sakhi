"""The treatment plan and the appointment plan as PDFs, on the clinic's letterhead (same page as the billing PDFs)."""

from datetime import date
from typing import List, Optional, Sequence

from ..billing.calc import rupees
from ..billing.pdf import BAD, GREY, INK, LINE, MARGIN, WIDTH, Page, _all_text
from ..scheduling import clock, long_day

STATUS_WORDS = {"Confirmed": "Scheduled"}


def _lines(v) -> List[str]:
    if isinstance(v, list):
        return [str(x) for x in v if str(x).strip()]
    return [x for x in str(v or "").split("\n") if x.strip()]


class _Doc(Page):
    def big_title(self, text: str) -> None:
        self.style(15, True, self.brand)
        self.cell(WIDTH, 8, text, align="C", new_x="LMARGIN", new_y="NEXT")
        self.ln(2)

    def heading(self, text: str) -> None:
        self.room(20)
        self.ln(3.5)
        self.style(11, True, self.brand)
        self.cell(WIDTH, 6, text, new_x="LMARGIN", new_y="NEXT")
        self.set_draw_color(*LINE)
        self.line(MARGIN, self.get_y(), MARGIN + WIDTH, self.get_y())
        self.ln(1.8)

    def sub(self, text: str) -> None:
        self.room(12)
        self.style(9, True)
        self.multi_cell(WIDTH, 5, text, align="L", new_x="LMARGIN", new_y="NEXT")

    def text_block(self, text: str, size: float = 8.8, color: Sequence[int] = INK, indent: float = 0) -> None:
        if text:
            self.style(size, False, color)
            self.set_x(MARGIN + indent)
            self.multi_cell(WIDTH - indent, size * 0.5, text, align="L", new_x="LMARGIN", new_y="NEXT")
            self.ln(0.6)

    def bullets(self, items: List[str], size: float = 8.8) -> None:
        for item in _lines(items):
            self.room(size * 0.5)
            y = self.get_y()
            self.set_fill_color(*self.brand)
            self.ellipse(MARGIN + 1.5, y + size * 0.19, 1.1, 1.1, "F")
            self.style(size)
            self.set_xy(MARGIN + 5, y)
            self.multi_cell(WIDTH - 5, size * 0.5, item, align="L", new_x="LMARGIN", new_y="NEXT")
            self.ln(0.5)

    def facts(self, rows: Sequence[tuple], columns: int = 2) -> None:
        """Label and value pairs in columns; empty ones are left out."""
        rows = [(k, str(v)) for k, v in rows if v not in (None, "", 0)]
        width = WIDTH / columns
        for i in range(0, len(rows), columns):
            self.room(6)
            top = bottom = self.get_y()
            for j, (label, value) in enumerate(rows[i:i + columns]):
                self.style(8, False, GREY)
                self.set_xy(MARGIN + j * width, top)
                self.cell(32, 4.8, label)
                self.style(8.8, True)
                self.set_xy(MARGIN + j * width + 32, top)
                self.multi_cell(width - 34, 4.8, value, align="L", new_x="LMARGIN", new_y="NEXT")
                bottom = max(bottom, self.get_y())
            self.set_xy(MARGIN, bottom + 0.4)


def build_pdf(d: dict, approved_on: str = "", pad: Optional[dict] = None) -> bytes:
    p = d.get("patient") or {}
    pdf = _Doc("Physiotherapy treatment plan", d.get("footer") or "", "", _all_text(d), pad)
    pdf.big_title("Physiotherapy Treatment Plan")
    dates = d.get("dates") or {}
    pdf.facts([("Patient", p.get("name")), ("Age", f"{p['age']} years" if p.get("age") else ""), ("Gender", p.get("gender")),
               ("Phone", p.get("phone")), ("Assessment date", _day(dates.get("assessment"))), ("Plan date", _day(dates.get("plan")))])
    if d.get("summary") or d.get("findings"):
        pdf.heading("Clinical summary")
        pdf.text_block(d.get("summary", ""))
        pdf.bullets(d.get("findings"))
    g = d.get("goals") or {}
    if _lines(g.get("short_term")) or _lines(g.get("long_term")):
        pdf.heading("Goals")
        for name, key in (("Short-term", "short_term"), ("Long-term", "long_term")):
            if _lines(g.get(key)):
                pdf.sub(name)
                pdf.bullets(g[key])
    sc = d.get("schedule") or {}
    if any(sc.values()):
        pdf.heading("Recommended treatment")
        pdf.facts([("Duration", f"{sc['duration_weeks']} weeks" if sc.get("duration_weeks") else ""),
                   ("Sessions per week", sc.get("sessions_per_week")), ("Total sessions", sc.get("estimated_sessions")),
                   ("Session length", f"{sc['session_minutes']} minutes" if sc.get("session_minutes") else "")])
        if _lines(d.get("outcome_measures")):
            pdf.sub("How we measure progress")
            pdf.bullets(d["outcome_measures"])
    if d.get("phases"):
        pdf.heading("Phases")
        pdf.table(["Phase", "When", "Goals", "Move on when"], [46, 26, 56, 54],
                  [[ph.get("name") or "", ph.get("weeks") or "", ", ".join(_lines(ph.get("goals"))),
                    ", ".join(_lines(ph.get("move_on_when")))] for ph in d["phases"]], (0, 1, 2, 3))

    def exercises(rows) -> None:
        for n, e in enumerate(rows, 1):
            pdf.room(24)
            pdf.sub(f"{n}. {e.get('name', '')}")
            pdf.facts([("Dose", e.get("dose")), ("How often", e.get("frequency")), ("Rest", e.get("rest")),
                       ("Equipment", e.get("equipment"))])
            pdf.text_block(e.get("purpose") or "", 8.4, GREY)
            for i, step in enumerate(_lines(e.get("how")), 1):
                pdf.text_block(f"{i}. {step}", 8.6, indent=3)
            if e.get("precautions"):
                pdf.text_block("Take care: " + e["precautions"], 8.4, BAD)
            change = [f"{word}: {e[k]}" for word, k in (("Easier", "easier"), ("Harder", "harder")) if e.get(k)]
            pdf.text_block("   ".join(change), 8, GREY)
            pdf.ln(1.5)

    if d.get("clinic_exercises"):
        pdf.heading("Exercises in the clinic")
        exercises(d["clinic_exercises"])
    hp = d.get("home_programme") or {}
    if hp.get("exercises") or hp.get("instructions"):
        pdf.heading("Home programme")
        pdf.text_block(hp.get("instructions", ""))
        pdf.facts([("How often", hp.get("frequency")), ("How long", hp.get("duration"))])
        pdf.bullets(hp.get("precautions"))
        exercises(hp.get("exercises") or [])
    sf = d.get("safety") or {}
    if any(sf.values()):
        pdf.heading("Safety")
        for name, key in (("Stop and call the clinic if", "warning_signs"), ("Precautions", "precautions"),
                          ("Preventing falls", "fall_prevention")):
            if _lines(sf.get(key)):
                pdf.sub(name)
                pdf.bullets(sf[key])
        if sf.get("pain_monitoring"):
            pdf.sub("Pain")
            pdf.text_block(sf["pain_monitoring"])
    if d.get("notes"):
        pdf.heading("Notes from your physiotherapist")
        pdf.text_block(d["notes"])
    dr = d.get("doctor") or {}
    _sign(pdf, dr.get("name") or "", dr.get("credentials") or "", dr.get("registration") or "", approved_on)
    pdf.review()
    return bytes(pdf.output())


def _day(value: Optional[str]) -> str:
    try:
        return long_day(value[:10]) if value else ""
    except ValueError:
        return str(value)       # changed by hand in the document


def _sign(pdf: _Doc, name: str, credentials: str, registration: str, approved_on: str) -> None:
    pdf.room(30 + pdf.review_room())
    pdf.ln(16)
    y = pdf.get_y()
    pdf.set_draw_color(*GREY)
    pdf.line(MARGIN + 112, y, MARGIN + WIDTH, y)
    pdf.set_y(y + 1)
    pdf.block(MARGIN + 112, 70, [(name, 9, True, INK), (credentials, 8, False, GREY),
                                 (f"Reg. no.: {registration}" if registration else "", 8, False, GREY)])
    bottom = pdf.get_y()
    if approved_on:
        pdf.set_y(y + 1)
        pdf.block(MARGIN, 90, [(f"Approved on {_day(approved_on)}", 8.5, False, GREY)])
        pdf.set_y(max(bottom, pdf.get_y()))


def appointment_plan_pdf(d: dict, pad: Optional[dict] = None) -> bytes:
    """Every date and time of the treatment, for the patient or the staff member. `d` comes from the saved records."""
    p, care = d["patient"], d["care"]
    pdf = _Doc("Appointment plan", f"{(pad or {}).get('clinic') or ''} | Appointment plan of {p['name']}", "", _all_text(d), pad)
    pdf.big_title("Appointment Plan")

    top = pdf.get_y()
    boxes = [("Patient", p["name"], [", ".join(x for x in (f"{p['age']} years" if p.get("age") is not None else "", p.get("gender")) if x),
                                      p.get("phone")]),
             ("Doctor", care["doctor_name"], [care.get("doctor_designation")]),
             ("Treating staff", care["staff_name"], [care.get("staff_designation")])]
    width, bottom = (WIDTH - 8) / 3, top
    for i, (label, name, more) in enumerate(boxes):
        pdf.set_y(top + 2.5)
        y = pdf.block(MARGIN + 3 + i * (width + 4), width - 6, [(label.upper(), 7, True, GREY), (name, 10, True, INK),
                                                               *[(m, 8, False, GREY) for m in more if m]])
        bottom = max(bottom, y)
    for i in range(3):
        pdf.set_draw_color(*LINE)
        pdf.rect(MARGIN + i * (width + 4), top, width, bottom - top + 2, round_corners=True, corner_radius=2)
    pdf.set_y(bottom + 3)

    pdf.heading("Treatment")
    if d.get("goal"):
        pdf.text_block(d["goal"], 9.2)
    pdf.facts([("Duration", f"{care['duration_weeks']} weeks"), ("Sessions per week", care["sessions_per_week"]),
               ("Total sessions", care["total_sessions"]), ("Session length", f"{d['minutes']} minutes"),
               *([("Fee per session", rupees(care["fee_paise"])),
                  ("Estimated total", rupees(care["fee_paise"] * care["total_sessions"]))] if care.get("fee_paise") else [])])
    if care.get("fee_paise"):
        pdf.text_block("The total is an estimate for the planned sessions. It is not a bill or a receipt.", 7.6, GREY)

    pdf.heading("Appointments")
    others = any(a.get("staff_id") != care.get("staff_id") for a in d["appointments"])
    rows = []
    for a in d["appointments"]:
        day = date.fromisoformat(a["date"]) if a["date"] else None
        row = [str(a["session_number"]), long_day(a["date"]) if day else "To be decided", day.strftime("%A") if day else "-",
               clock(a["time"]) if a["time"] else "-"]
        rows.append([*row, *([a.get("staff_name") or "-"] if others else []), STATUS_WORDS.get(a["status"], a["status"])])
    if others:
        pdf.table(["Session", "Date", "Day", "Time", "With", "Status"], [18, 42, 28, 24, 44, 26], rows, (0, 1, 2, 3, 4, 5), 9)
    else:
        pdf.table(["Session", "Date", "Day", "Time", "Status"], [22, 52, 40, 34, 34], rows, (0, 1, 2, 3, 4), 9)

    pdf.heading("Please remember")
    pdf.bullets(d["instructions"])
    pdf.ln(2)
    if (pad or {}).get("phone"):
        pdf.set_fill_color(*pdf.tint)
        pdf.room(10)
        pdf.style(9, True, pdf.brand)
        pdf.cell(WIDTH, 8, f"To change an appointment, call {pad['phone']}", align="C", fill=True, new_x="LMARGIN", new_y="NEXT")
    pdf.review()
    return bytes(pdf.output())
