"""Treatment plan PDF, written directly (no library, no cost): A4, built-in Helvetica fonts, headings,
wrapped paragraphs, bullet lists, bordered tables, automatic page breaks and "Page x of y" footers.
Text is encoded as Windows-1252; characters outside it are replaced so the file always opens."""

from typing import List, Optional, Tuple

W, H = 595.28, 841.89
M = 46  # margin
_WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278] + [556] * 10 + \
    [278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722,
     778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
     556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
     334, 260, 334, 584]
BRAND = (0.063, 0.247, 0.388)  # navy of the Move Better logo
GREY = (0.42, 0.45, 0.5)
LIGHT = (0.93, 0.97, 0.99)
_REPL = {"–": "-", "—": "-", "‘": "'", "’": "'", "“": '"', "”": '"', "•": "-",
         "…": "...", "≤": "<=", "≥": ">=", " ": " ", "→": "->", "°": " deg"}


def _clean(s) -> str:
    s = "" if s is None else str(s)
    for a, b in _REPL.items():
        s = s.replace(a, b)
    return s.encode("cp1252", "replace").decode("cp1252").replace("\t", " ")


def text_width(s: str, size: float, bold=False) -> float:
    w = 0
    for ch in s:
        o = ord(ch)
        w += _WIDTHS[o - 32] if 32 <= o <= 126 else 556
    return w * size / 1000 * (1.07 if bold else 1)


def wrap(s: str, size: float, width: float, bold=False) -> List[str]:
    out = []
    for para in _clean(s).split("\n"):
        words, line = para.split(" "), ""
        for word in words:
            cand = f"{line} {word}" if line else word
            if text_width(cand, size, bold) <= width:
                line = cand
                continue
            if line:
                out.append(line)
            while text_width(word, size, bold) > width and len(word) > 1:  # very long word
                cut = len(word)
                while cut > 1 and text_width(word[:cut], size, bold) > width:
                    cut -= 1
                out.append(word[:cut])
                word = word[cut:]
            line = word
        out.append(line)
    return out


def _esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


class Doc:
    def __init__(self, title: str):
        self.title = _clean(title)
        self.pages: List[List[str]] = []
        self.new_page()

    # -- primitives
    def new_page(self):
        self.ops: List[str] = []
        self.pages.append(self.ops)
        self.y = H - M

    def ensure(self, h: float):
        if self.y - h < M + 24:
            self.new_page()

    def text(self, x, y, s, size=10, bold=False, color=(0, 0, 0)):
        f = "F2" if bold else "F1"
        self.ops.append(f"{color[0]:.3f} {color[1]:.3f} {color[2]:.3f} rg BT /{f} {size} Tf {x:.2f} {y:.2f} Td "
                        f"({_esc(_clean(s))}) Tj ET")

    def rect(self, x, y, w, h, fill=None, stroke=None, lw=0.6):
        if fill:
            self.ops.append(f"{fill[0]:.3f} {fill[1]:.3f} {fill[2]:.3f} rg {x:.2f} {y:.2f} {w:.2f} {h:.2f} re f")
        if stroke:
            self.ops.append(f"{lw} w {stroke[0]:.3f} {stroke[1]:.3f} {stroke[2]:.3f} RG {x:.2f} {y:.2f} {w:.2f} {h:.2f} re S")

    def line(self, x1, y1, x2, y2, color=(0.8, 0.8, 0.8), lw=0.6):
        self.ops.append(f"{lw} w {color[0]:.3f} {color[1]:.3f} {color[2]:.3f} RG {x1:.2f} {y1:.2f} m {x2:.2f} {y2:.2f} l S")

    # -- blocks
    def header(self, clinic: str, sub: str):
        self.rect(0, H - 78, W, 78, fill=BRAND)
        self.text(M, H - 40, clinic, 17, True, (1, 1, 1))
        for i, ln in enumerate(wrap(sub, 8.5, W - 2 * M)[:2]):
            self.text(M, H - 56 - i * 11, ln, 8.5, False, (0.84, 0.94, 0.98))
        self.y = H - 104
        self.text(M, self.y, self.title, 15, True, BRAND)
        self.y -= 22

    def heading(self, s: str):
        self.ensure(44)
        self.y -= 16
        self.text(M, self.y, s, 12.5, True, BRAND)
        self.y -= 5
        self.line(M, self.y, W - M, self.y, BRAND, 0.8)
        self.y -= 12

    def sub(self, s: str):
        self.ensure(30)
        self.y -= 4
        self.text(M, self.y, s, 10.5, True)
        self.y -= 14

    def para(self, s: str, size=9.5, indent=0, color=(0.1, 0.1, 0.1), bold=False):
        if not s:
            return
        for ln in wrap(s, size, W - 2 * M - indent, bold):
            self.ensure(size + 4)
            self.text(M + indent, self.y, ln, size, bold, color)
            self.y -= size + 3.5
        self.y -= 3

    def bullets(self, items: List[str], size=9.5, indent=8):
        for it in [i for i in items or [] if str(i).strip()]:
            lines = wrap(str(it), size, W - 2 * M - indent - 10)
            for j, ln in enumerate(lines):
                self.ensure(size + 4)
                if j == 0:
                    self.text(M + indent, self.y, "-", size, True, BRAND)
                self.text(M + indent + 10, self.y, ln, size)
                self.y -= size + 3.5
        self.y -= 3

    def kv(self, rows: List[Tuple[str, str]], cols=2):
        colw = (W - 2 * M) / cols
        rows = [(k, v) for k, v in rows if v not in (None, "")]
        for i in range(0, len(rows), cols):
            self.ensure(16)
            for j, (k, v) in enumerate(rows[i:i + cols]):
                x = M + j * colw
                self.text(x, self.y, f"{k}:", 9, True, GREY)
                self.text(x + text_width(f"{k}: ", 9, True) + 2, self.y, str(v)[:60], 9.5)
            self.y -= 14
        self.y -= 2

    def table(self, head: List[str], rows: List[List[str]], widths: List[float], size=8.5):
        total = W - 2 * M
        ws = [w * total for w in widths]
        pad = 4

        def draw_row(cells, bold=False, fill=None):
            wrapped = [wrap(str(c or ""), size, ws[i] - 2 * pad, bold) for i, c in enumerate(cells)]
            h = max(len(w) for w in wrapped) * (size + 2.5) + 2 * pad
            if self.y - h < M + 24:
                self.new_page()
                if not bold:
                    draw_row(head, True, LIGHT)
            x = M
            if fill:
                self.rect(M, self.y - h, total, h, fill=fill)
            for i, lines in enumerate(wrapped):
                self.rect(x, self.y - h, ws[i], h, stroke=(0.78, 0.82, 0.84), lw=0.5)
                for k, ln in enumerate(lines):
                    self.text(x + pad, self.y - pad - size - k * (size + 2.5) + 1.5, ln, size, bold,
                              BRAND if bold else (0.1, 0.1, 0.1))
                x += ws[i]
            self.y -= h

        self.ensure(40)
        draw_row(head, True, LIGHT)
        for r in rows:
            draw_row(r)
        self.y -= 8

    # -- output
    def render(self, footer: str) -> bytes:
        n = len(self.pages)
        objs: List[bytes] = []

        def add(b: bytes) -> int:
            objs.append(b)
            return len(objs)

        add(b"")  # 1 catalog (filled later)
        add(b"")  # 2 pages
        f1 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        f2 = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
        kids = []
        for i, ops in enumerate(self.pages):
            flines = wrap(footer, 7.5, W - 2 * M - 70)[:2]
            foot = [f"{GREY[0]} {GREY[1]} {GREY[2]} rg BT /F1 7.5 Tf {M} {26 - 9 * k} Td ({_esc(ln)}) Tj ET"
                    for k, ln in enumerate(flines)]
            foot += [f"{GREY[0]} {GREY[1]} {GREY[2]} rg BT /F1 7.5 Tf {W - M - 50:.2f} 26 Td (Page {i + 1} of {n}) Tj ET",
                    f"0.6 w 0.85 0.85 0.85 RG {M} 36 m {W - M} 36 l S"]
            stream = "\n".join(ops + foot).encode("cp1252", "replace")
            c = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
            kids.append(add(("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Contents %d 0 R "
                             "/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> >>" % (W, H, c, f1, f2)).encode()))
        objs[0] = b"<< /Type /Catalog /Pages 2 0 R >>"
        objs[1] = ("<< /Type /Pages /Count %d /Kids [%s] >>" % (n, " ".join(f"{k} 0 R" for k in kids))).encode()
        info = add(("<< /Title (%s) /Producer (Move Better) >>" % _esc(self.title)).encode("cp1252", "replace"))
        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = []
        for i, b in enumerate(objs, 1):
            offsets.append(len(out))
            out += b"%d 0 obj\n" % i + b + b"\nendobj\n"
        xref = len(out)
        out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
        for o in offsets:
            out += b"%010d 00000 n \n" % o
        out += b"trailer\n<< /Size %d /Root 1 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, info, xref)
        return bytes(out)


def _lines(v) -> List[str]:
    if isinstance(v, list):
        return [str(x) for x in v if str(x).strip()]
    return [x for x in str(v or "").split("\n") if x.strip()]


def build_pdf(d: dict, approved_label: str = "") -> bytes:
    c, p = d.get("clinic") or {}, d.get("patient") or {}
    contact = ", ".join(x for x in [c.get("address"), c.get("city"), c.get("state"), c.get("pincode")] if x)
    sub = " | ".join(x for x in [contact, c.get("phone"), c.get("email"), c.get("website")] if x)
    doc = Doc("Physiotherapy Treatment Plan")
    doc.header(c.get("name") or "Physiotherapy clinic", sub)
    doc.kv([("Patient", p.get("name")), ("Patient ID", p.get("patient_id")),
            ("Age", p.get("age")), ("Gender", p.get("gender")),
            ("Assessment date", (d.get("dates") or {}).get("assessment")),
            ("Plan date", (d.get("dates") or {}).get("plan"))])
    if d.get("summary") or d.get("findings"):
        doc.heading("Clinical summary")
        doc.para(d.get("summary", ""))
        doc.bullets(_lines(d.get("findings")))
    g = d.get("goals") or {}
    if _lines(g.get("short_term")) or _lines(g.get("long_term")):
        doc.heading("Rehabilitation goals")
        if _lines(g.get("short_term")):
            doc.sub("Short-term")
            doc.bullets(_lines(g.get("short_term")))
        if _lines(g.get("long_term")):
            doc.sub("Long-term")
            doc.bullets(_lines(g.get("long_term")))
    sc = d.get("schedule") or {}
    if any(sc.values()):
        doc.heading("Treatment schedule")
        doc.kv([("Duration", f"{sc.get('duration_weeks')} weeks" if sc.get("duration_weeks") else ""),
                ("Visits per week", sc.get("sessions_per_week")), ("Estimated sessions", sc.get("estimated_sessions")),
                ("Session length", f"{sc.get('session_minutes')} min" if sc.get("session_minutes") else "")])
        if _lines(d.get("outcome_measures")):
            doc.sub("How we will measure progress")
            doc.bullets(_lines(d.get("outcome_measures")))
    if d.get("phases"):
        doc.heading("Phase-wise plan")
        doc.table(["Phase", "When", "Goals", "Move on when"],
                  [[ph.get("name"), ph.get("weeks"), "\n".join(_lines(ph.get("goals"))),
                    "\n".join(_lines(ph.get("move_on_when")))] for ph in d["phases"]], [0.24, 0.13, 0.33, 0.30])

    def exercises(title, rows):
        if not rows:
            return
        doc.heading(title)
        for e in rows:
            doc.ensure(60)
            doc.sub(e.get("name", ""))
            if e.get("purpose"):
                doc.para("Why: " + e["purpose"], 9)
            doc.kv([("Dose", e.get("dose")), ("How often", e.get("frequency")), ("Rest", e.get("rest")),
                    ("Equipment", e.get("equipment"))])
            steps = _lines(e.get("how"))
            for i, s in enumerate(steps, 1):
                doc.para(f"{i}. {s}", 9, indent=8)
            if e.get("precautions"):
                doc.para("Take care: " + e["precautions"], 9, color=(0.55, 0.2, 0.1))
            if e.get("easier") or e.get("harder"):
                doc.para(" | ".join(x for x in [f"Easier: {e.get('easier')}" if e.get("easier") else "",
                                                f"Harder: {e.get('harder')}" if e.get("harder") else ""] if x),
                         8.5, color=GREY)

    exercises("Exercises in the clinic", d.get("clinic_exercises") or [])
    hp = d.get("home_programme") or {}
    if hp.get("exercises") or hp.get("instructions"):
        exercises("Home exercise programme", hp.get("exercises") or [])
        if not hp.get("exercises"):
            doc.heading("Home exercise programme")
        doc.kv([("How often", hp.get("frequency")), ("How long", hp.get("duration"))])
        doc.para(hp.get("instructions", ""))
        doc.bullets(_lines(hp.get("precautions")))
    for s in d.get("sessions") or []:
        doc.heading(s.get("title", "Session"))
        doc.bullets(_lines(s.get("objectives")))
        if s.get("blocks"):
            doc.table(["Activity", "Minutes", "Details"],
                      [[b.get("title"), str(b.get("minutes")), b.get("details")] for b in s["blocks"]]
                      + [["Total", str(s.get("total_minutes")), ""]], [0.28, 0.12, 0.60])
    sf = d.get("safety") or {}
    if any(sf.values()):
        doc.heading("Safety: stop and contact the clinic if")
        doc.bullets(_lines(sf.get("warning_signs")))
        if _lines(sf.get("precautions")):
            doc.sub("Precautions")
            doc.bullets(_lines(sf.get("precautions")))
        if _lines(sf.get("fall_prevention")):
            doc.sub("Preventing falls")
            doc.bullets(_lines(sf.get("fall_prevention")))
        if sf.get("pain_monitoring"):
            doc.sub("Pain monitoring")
            doc.para(sf["pain_monitoring"])
    if d.get("notes"):
        doc.heading("Notes from your physiotherapist")
        doc.para(d["notes"])
    # approval
    dr = d.get("doctor") or {}
    doc.ensure(110)
    doc.heading("Approval")
    doc.kv([("Physiotherapist", dr.get("name")), ("Credentials", dr.get("credentials")),
            ("Registration no.", dr.get("registration")), ("Approved", approved_label)])
    doc.y -= 26
    doc.line(M, doc.y, M + 200, doc.y, (0.3, 0.3, 0.3))
    doc.line(W - M - 160, doc.y, W - M, doc.y, (0.3, 0.3, 0.3))
    doc.text(M, doc.y - 12, "Signature", 8.5, False, GREY)
    doc.text(W - M - 160, doc.y - 12, "Date", 8.5, False, GREY)
    doc.y -= 30
    return doc.render(d.get("footer") or "")


def page_count(pdf: bytes) -> Optional[int]:
    import re
    m = re.search(rb"/Type /Pages /Count (\d+)", pdf)
    return int(m.group(1)) if m else None
