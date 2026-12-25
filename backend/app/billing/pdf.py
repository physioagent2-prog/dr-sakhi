"""Invoice, receipt and credit note PDFs, and the page every PDF of the clinic is made with (fpdf2, free).
Fonts are embedded, so the rupee sign and Hindi or Gujarati names print correctly on any device. Input is what
service.document() returns."""

import io
import math
import re
from datetime import date
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import segno
from fpdf import FPDF

from .. import letterhead
from . import gst
from .calc import amount_in_words, percent, rupees
from .service import PAYMENT_METHODS, REVERSAL_REASONS

FONTS = Path(__file__).parent / "fonts"
BRAND, INK, GREY, LINE, TINT = (16, 63, 99), (14, 35, 56), (91, 111, 130), (214, 225, 235), (238, 248, 253)
OK, WARN, BAD = (19, 128, 61), (166, 90, 0), (190, 50, 40)
STATUS = {"paid": ("PAID", OK), "partially_paid": ("PARTIALLY PAID", WARN), "unpaid": ("UNPAID", BAD),
          "cancelled": ("CANCELLED", BAD)}
STAR, BLUE = (245, 176, 20), (26, 95, 180)
MARGIN, WIDTH = 14.0, 182.0
REVIEW = 32.0   # height of the review block, with the space above it
SCRIPTS = (("NotoSansDevanagari", re.compile("[\u0900-\u097f]")), ("NotoSansGujarati", re.compile("[\u0a80-\u0aff]")))


def day(value: Optional[str]) -> str:
    return date.fromisoformat(value[:10]).strftime("%d %b %Y") if value else "-"


def money(paise: int) -> str:
    return rupees(paise, "")


class Page(FPDF):
    """A4 page with the clinic's fonts, helpers for text and tables, a footer and, with `pad`, the clinic's letterhead."""

    def __init__(self, title: str, footer: str, stamp: str, text: str, pad: Optional[dict] = None):
        super().__init__(format="A4", unit="mm")
        self._footer, self._stamp, self._pad = footer, stamp, pad
        colours = (pad or {}).get("colours") or {}
        self.brand, self.tint = colours.get("dark", BRAND), colours.get("tint", TINT)
        self.stripe = tuple((v + 255) // 2 for v in self.tint)      # every second row of a table
        self.top = letterhead.top(pad) if pad else 14.0
        text += _all_text(pad or {})
        self.set_title(title)
        self.set_creator((pad or {}).get("clinic") or "")
        self.set_margins(MARGIN, 14, MARGIN)
        self.set_auto_page_break(True, letterhead.bottom(pad) if pad else 17)
        self.add_font("Inter", "", FONTS / "Inter-Regular.ttf")
        self.add_font("Inter", "B", FONTS / "Inter-Bold.ttf")
        extra = [name for name, chars in SCRIPTS if chars.search(text)]
        for name in extra:
            self.add_font(name, "", FONTS / f"{name}-Regular.ttf")
            self.add_font(name, "B", FONTS / f"{name}-Bold.ttf")
        if extra:
            self.set_fallback_fonts(extra)
            self.set_text_shaping(True)  # joins Hindi and Gujarati letters properly
        self.alias_nb_pages()
        self.add_page()

    def header(self):
        if self._pad:
            letterhead.draw(self, self._pad)
            self.set_xy(MARGIN, self.top)
        if self._stamp:
            self.style(58, True, (238, 226, 224))
            with self.rotation(38, 105, 150):
                self.set_xy(0, 138)
                self.cell(210, 24, self._stamp, align="C")
            self.set_xy(MARGIN, self.top)

    def footer(self):
        self.set_y(2 - self.b_margin)
        self.set_draw_color(*LINE)
        self.line(MARGIN, self.get_y(), MARGIN + WIDTH, self.get_y())
        self.style(7, False, GREY)
        self.set_y(4 - self.b_margin)
        self.cell(WIDTH - 25, 5, self._footer)
        self.cell(25, 5, f"Page {self.page_no()} of {{nb}}", align="R")

    # -- helpers
    def style(self, size: float, bold: bool = False, color: Sequence[int] = INK) -> None:
        self.set_font("Inter", "B" if bold else "", size)
        self.set_text_color(*color)

    def lines(self, width: float, text: str, height: float) -> List[str]:
        return self.multi_cell(width, height, text, dry_run=True, output="LINES", align="L") if text else []

    def room(self, height: float) -> bool:
        """Starts a new page when `height` doesn't fit. True if it did."""
        if self.get_y() + height > self.h - self.b_margin:
            self.add_page()
            return True
        return False

    def block(self, x: float, width: float, rows: Sequence[Tuple[str, float, bool, Sequence[int]]]) -> float:
        """Stacked text lines (text, size, bold, colour); returns the y below them."""
        y = self.get_y()
        for text, size, bold, color in rows:
            if not text:
                continue
            self.style(size, bold, color)
            self.set_xy(x, y)
            self.multi_cell(width, size * 0.5, text, align="L", new_x="LEFT", new_y="NEXT")
            y = self.get_y() + 0.5
        return y

    def label(self, text: str) -> None:
        self.room(16)
        self.style(7.5, True, self.brand)
        self.cell(WIDTH, 5, text.upper(), new_x="LMARGIN", new_y="NEXT")

    def paragraph(self, text: str, size: float = 8, color: Sequence[int] = INK) -> None:
        self.style(size, False, color)
        self.multi_cell(WIDTH, size * 0.52, text, align="L", new_x="LMARGIN", new_y="NEXT")

    def table(self, head: Sequence[str], widths: Sequence[float], rows: Sequence[Sequence[str]], left: Sequence[int],
              size: float = 7.8) -> None:
        """Rows never split across pages, and the heading repeats. A second line after \\n is printed small and grey."""
        def heading() -> None:
            self.set_fill_color(*self.brand)
            self.style(7.2, True, (255, 255, 255))
            for i, (text, w) in enumerate(zip(head, widths, strict=True)):
                self.cell(w, 7, text, align="L" if i in left else "R", fill=True)
            self.ln(7)

        step = 3.9
        self.room(24)
        heading()
        for n, row in enumerate(rows):
            cells = []
            for i, text in enumerate(row):
                main, _, small = text.partition("\n")
                self.style(size)
                big = self.lines(widths[i] - 1.5, main, step)
                self.style(size - 1.3)
                cells.append((big, self.lines(widths[i] - 1.5, small, step)))
            height = max(len(a) + len(b) for a, b in cells) * step + 2.6
            if self.room(height):
                heading()
            top = self.get_y()
            if n % 2:
                self.set_fill_color(*self.stripe)
                self.rect(MARGIN, top, sum(widths), height, "F")
            x = MARGIN
            for i, (big, small) in enumerate(cells):
                y = top + 1.3
                for text, minor in [(t, False) for t in big] + [(t, True) for t in small]:
                    self.style(size - 1.3 if minor else size, False, GREY if minor else INK)
                    self.set_xy(x, y)
                    self.cell(widths[i], step, text, align="L" if i in left else "R")
                    y += step
                x += widths[i]
            self.set_draw_color(*LINE)
            self.line(MARGIN, top + height, MARGIN + sum(widths), top + height)
            self.set_xy(MARGIN, top + height)

    def review_room(self) -> float:
        return REVIEW if (self._pad or {}).get("review_url") else 0

    def review(self) -> None:
        """The end of every PDF: the clinic's Google review link as a QR code to scan and as a link to press."""
        url = (self._pad or {}).get("review_url")
        if not url:
            return
        self.room(REVIEW)
        self.ln(3)
        top = self.get_y()
        self.set_fill_color(*self.tint)
        self.rect(MARGIN, top, WIDTH, 28, "F", round_corners=True, corner_radius=3)
        self.image(io.BytesIO(qr_png(url)), x=MARGIN + 1.5, y=top + 1.5, w=25, h=25, link=url, alt_text="QR code of our Google review page")
        x = MARGIN + 32
        self.set_fill_color(*STAR)
        for n in range(5):
            self.star(x + 2.3 + n * 5.4, top + 5.4, 2.3, style="F")
        self.set_xy(x, top + 9)
        self.style(12, True, self.brand)
        self.cell(140, 6, "Rate us on Google", new_x="LEFT", new_y="NEXT")
        self.style(8.5, False, INK)
        self.cell(140, 5, "Your feedback helps us and other patients. Scan the code with your phone camera, or open:",
                  new_x="LEFT", new_y="NEXT")
        self.style(8.5, True, BLUE)
        self.multi_cell(140, 4.2, url, align="L", link=url, max_line_height=4.2, new_x="LMARGIN", new_y="NEXT")
        self.set_y(top + 28)

    def star(self, x: float, y: float, r: float, style: str = "F") -> None:
        points = [(x + math.sin(math.pi * i / 5) * (r if i % 2 == 0 else r * 0.42),
                   y - math.cos(math.pi * i / 5) * (r if i % 2 == 0 else r * 0.42)) for i in range(10)]
        self.polygon(points, style=style)

    def pill(self, text: str, color: Sequence[int], right: float, y: float) -> None:
        self.style(8, True, (255, 255, 255))
        w = self.get_string_width(text) + 7
        self.set_fill_color(*color)
        self.rect(right - w, y, w, 6, "F", round_corners=True, corner_radius=3)
        self.set_xy(right - w, y)
        self.cell(w, 6, text, align="C")


def qr_png(url: str, scale: int = 8) -> bytes:
    out = io.BytesIO()
    segno.make(url, error="m", micro=False).save(out, kind="png", scale=scale, border=4)
    return out.getvalue()


def _all_text(value) -> str:
    if isinstance(value, dict):
        return " ".join(_all_text(v) for v in value.values())
    if isinstance(value, list):
        return " ".join(_all_text(v) for v in value)
    return value if isinstance(value, str) else ""


def _state(code: str) -> str:
    return f"{gst.STATES[code]} ({code})" if code in gst.STATES else ""


def _on_pad(pad: Optional[dict], seller: dict) -> dict:
    """The letterhead with the clinic as it was when the document was issued. The logo and the doctor are today's."""
    return {"doctor": "", "qualification": "", "logo": None, "own_mark": False, **(pad or {}), "clinic": seller["name"],
            "address": letterhead.address(seller), "phone": seller["phone"]}


def _masthead(pdf: Page, seller: dict, title: str, number: str, status: Optional[tuple] = None) -> None:
    top = pdf.get_y()
    bottom = pdf.block(MARGIN, 100, [
        (seller["legal_name"] if seller["legal_name"] != seller["name"] else "", 8, True, INK),
        (" | ".join(v for v in (seller["email"], seller["website"]) if v), 8, False, GREY),
        (f"GSTIN: {seller['gstin']}" if seller["gstin"] else "", 8, True, INK),
        (f"Reg. no.: {seller['registration_number']}" if seller["registration_number"] else "", 8, False, GREY)])
    pdf.set_xy(MARGIN + 102, top)
    pdf.style(13, True, INK)
    pdf.multi_cell(80, 6, title.upper(), align="R", new_x="LEFT", new_y="NEXT")
    pdf.style(10, True, pdf.brand)
    pdf.cell(80, 6, number, align="R", new_x="LEFT", new_y="NEXT")
    if status:
        pdf.pill(*status, MARGIN + WIDTH, pdf.get_y() + 1)
        pdf.ln(6)
    pdf.set_xy(MARGIN, max(bottom, pdf.get_y()) + 3)


def _facts(pdf: Page, left_title: str, left: Sequence[str], right: Sequence[Tuple[str, str]]) -> None:
    top = pdf.get_y()
    first, *rest = [v for v in left if v]
    bottom = pdf.block(MARGIN, 96, [(left_title.upper(), 7.5, True, pdf.brand), (first, 10.5, True, INK),
                                    *[(v, 8, False, GREY) for v in rest]])
    y = top
    for name, value in right:
        if value:
            pdf.set_xy(MARGIN + 104, y)
            pdf.style(8, False, GREY)
            pdf.cell(32, 4.8, name)
            pdf.style(8, True)
            pdf.multi_cell(46, 4.8, value, align="R", new_x="LMARGIN", new_y="NEXT")
            y = pdf.get_y()
    pdf.set_xy(MARGIN, max(bottom, y) + 4)


def _sum_rows(pdf: Page, rows: Sequence[Tuple[str, str, str]], beside: Sequence[Tuple[str, str]]) -> None:
    """Right-hand totals (label, value, "" | "strong" | "final"), with short texts (heading, text) in the space on the left."""
    left, height = [], 0.0
    for heading, text in beside:
        if text:
            pdf.style(8)
            height += len(pdf.lines(86, text, 4)) * 4 + 7
            left += [(heading.upper(), 7.5, True, pdf.brand), (text, 8, False, INK), (" ", 3, False, INK)]
    pdf.room(max(height, sum(9 if kind == "final" else 5.4 for *_, kind in rows)) + 2)
    top = pdf.get_y()
    bottom = pdf.block(MARGIN, 88, left)
    pdf.set_xy(MARGIN, top)
    for name, value, kind in rows:
        final = kind == "final"
        h = 8 if final else 5.4
        pdf.set_x(MARGIN + 96)
        if final:
            pdf.set_fill_color(*pdf.tint)
        pdf.style(10 if final else 8.3, bool(kind), pdf.brand if final else INK if kind else GREY)
        pdf.cell(50, h, " " + name, fill=final)
        pdf.style(10 if final else 8.3, bool(kind), pdf.brand if final else INK)
        pdf.cell(36, h, value + " ", align="R", fill=final, new_x="LMARGIN", new_y="NEXT")
    pdf.set_xy(MARGIN, max(bottom, pdf.get_y()))


def _finish(pdf: Page, seller: dict, signatory: str) -> bytes:
    pdf.room(24 + pdf.review_room())
    pdf.ln(3)
    y = pdf.get_y()
    pdf.block(MARGIN + 112, 70, [(f"For {seller['legal_name'] or seller['name']}", 8, True, INK)])
    pdf.set_draw_color(*GREY)
    pdf.line(MARGIN + 112, y + 15, MARGIN + WIDTH, y + 15)
    pdf.set_xy(MARGIN, y + 16)
    who = f"{signatory}, authorised signatory" if signatory else "Authorised signatory"
    pdf.set_y(pdf.block(MARGIN + 112, 70, [(who, 7.5, False, GREY)]))
    pdf.review()
    return bytes(pdf.output())


def _tax_columns(d: dict) -> bool:
    return d["seller"]["gst_mode"] == "registered"


def _tax_sums(d: dict) -> List[Tuple[str, str, str]]:
    t, out = d["totals"], []
    for name, key in (("CGST", "cgst_paise"), (d["state_tax_name"], "sgst_paise"), ("IGST", "igst_paise")):
        if t[key]:
            out.append((name, money(t[key]), ""))
    return out


def _lines_table(pdf: Page, d: dict) -> None:
    rows, taxed = [], _tax_columns(d)
    for n, ln in enumerate(d["lines"], 1):
        off = ln["discount_paise"] + ln["invoice_discount_paise"]
        base = [str(n), day(ln["date"]) if ln["date"] else "-", ln["description"] + (f"\n{ln['category']}" if ln["category"] else "")]
        if taxed:
            tax = ln["cgst_paise"] + ln["sgst_paise"] + ln["igst_paise"]
            label = {"exempt": "Exempt", "nil_rated": "Nil rated"}.get(ln["tax_treatment"]) or f"{money(tax)}\n{percent(ln['tax_rate_bp'])}"
            rows.append([*base, ln["sac"], str(ln["quantity"]), money(ln["rate_paise"]), money(off), money(ln["taxable_paise"]), label,
                         money(ln["total_paise"])])
        else:
            rows.append([*base, str(ln["quantity"]), money(ln["rate_paise"]), money(off), money(ln["total_paise"])])
    if taxed:
        pdf.table(["#", "Date", "Description", "SAC/HSN", "Qty", "Rate", "Discount", "Value", "GST", "Amount"],
                  [6, 20, 42, 14, 8, 19, 16, 19, 17, 21], rows, (0, 1, 2, 3), 7.4)
    else:
        pdf.table(["#", "Date", "Description", "Qty", "Rate", "Discount", "Amount"], [9, 23, 66, 12, 24, 22, 26], rows, (0, 1, 2))


def _tax_table(pdf: Page, d: dict) -> None:
    rows = d["totals"]["tax_rows"]
    if not rows:
        return
    pdf.ln(3)
    pdf.label("GST summary")
    inter = d["totals"]["igst_paise"] > 0
    out = []
    for r in rows:
        half = percent(r["tax_rate_bp"] / 2)
        tax = [percent(r["tax_rate_bp"]), money(r["igst_paise"])] if inter else [half, money(r["cgst_paise"]), half, money(r["sgst_paise"])]
        out.append([r["sac"], money(r["taxable_paise"]), *tax, money(r["cgst_paise"] + r["sgst_paise"] + r["igst_paise"])])
    if inter:
        pdf.table(["SAC/HSN", "Taxable value", "IGST rate", "IGST", "Total tax"], [36, 40, 30, 38, 38], out, (0,))
    else:
        s = d["state_tax_name"]
        pdf.table(["SAC/HSN", "Taxable value", "CGST rate", "CGST", f"{s} rate", s, "Total tax"], [28, 32, 22, 26, 22, 26, 26], out, (0,))


def invoice_pdf(d: dict, pad: Optional[dict] = None) -> bytes:
    head, seller, t, terms = d["head"], d["seller"], d["totals"], d["payment_terms"]
    draft, cancelled = head["status"] == "draft", head["status"] == "cancelled"
    title, number = d["title"], "Draft - not yet issued" if draft else head["number"]
    pdf = Page(f"{title} {head['number']}".strip(), f"{seller['name']} | {title} {head['number']}",
                "DRAFT" if draft else "CANCELLED" if cancelled else "", _all_text(d), _on_pad(pad, seller))
    _masthead(pdf, seller, title, number, None if draft else STATUS[head["payment_status"]])
    regular = seller["gst_mode"] == "registered"
    _facts(pdf, "Bill to", [d["billing_name"], f"Patient: {d['patient']['name']}" if d["patient"]["name"] != d["billing_name"] else "",
                            d["billing_address"], d["patient"]["phone"], d["patient"]["email"],
                            f"GSTIN: {d['buyer_gstin']}" if d["buyer_gstin"] else ""],
           [("Invoice date", day(head["invoice_date"]) if head["invoice_date"] else "On issue"),
            ("Due date", day(head["due_date"]) if head["due_date"] else ""), ("Patient ID", d["patient"]["id"][:8].upper()),
            ("Place of supply", _state(d["place_of_supply"]) if regular else ""), ("Reverse charge", "No" if regular else ""),
            ("Replaces", f"{head['replaces_number']} (cancelled)" if head["replaces_number"] else ""),
            ("Credit note", d["credit_note"]["number"] if d["credit_note"] else "")])
    _lines_table(pdf, d)
    pdf.ln(3)
    rows = [("Subtotal", money(t["gross_paise"]), "")]
    if t["discount_paise"]:
        why = d["discount"].get("reason") if d.get("discount") else ""
        rows.append((f"Discount{f' ({why[:24]})' if why else ''}", "-" + money(t["discount_paise"]), ""))
    if regular:
        rows += [("Value after discount", money(t["taxable_paise"]), ""), *_tax_sums(d)]
    if t["round_off_paise"]:
        rows.append(("Round off", money(t["round_off_paise"]), ""))
    rows.append(("Invoice total", rupees(t["total_paise"]), "final"))
    if not cancelled:
        rows += [("Amount paid", money(head["paid_paise"]), ""), ("Balance on this invoice", rupees(head["balance_paise"]), "strong")]
        if d["other_dues_paise"]:
            rows += [("Earlier unpaid invoices", money(d["other_dues_paise"]), ""), ("Total payable", rupees(d["payable_paise"]), "final")]
    how = "\n".join(v for v in (f"UPI: {terms['upi_id']}" if terms["upi_id"] else "", terms["bank_details"],
                                terms["payment_instructions"]) if v)
    _sum_rows(pdf, rows, [("Invoice total in words", amount_in_words(t["total_paise"])),
                          ("How to pay", how if head["balance_paise"] > 0 else "")])
    _tax_table(pdf, d)

    paid = [p for p in d["payments"] if p["status"] == "received"]
    if paid:
        pdf.ln(3)
        pdf.label("Payments received")
        pdf.table(["Date", "Receipt", "Method", "Reference", "Amount"], [28, 38, 34, 50, 32],
                  [[day(p["paid_on"]), p["receipt_number"], PAYMENT_METHODS[p["method"]], p["reference"] or "-", money(p["amount_paise"])]
                   for p in paid], (0, 1, 2, 3))
    if d["notes"]:
        pdf.ln(3)
        pdf.label("Notes")
        pdf.paragraph(d["notes"])
    if cancelled:
        pdf.ln(3)
        pdf.label("Cancelled")
        pdf.paragraph(f"Cancelled on {day(d['credit_note']['date'])} by credit note {d['credit_note']['number']}. "
                      f"Reason: {head['cancel_reason']}")
    small = [terms["terms"]]
    if seller["gst_mode"] == "composition":
        small.insert(0, "Composition taxable person, not eligible to collect tax on supplies.")
    if any(small):
        pdf.ln(3)
        pdf.label("Terms and conditions")
        pdf.paragraph("\n".join(v for v in small if v), 7.5, GREY)
    return _finish(pdf, seller, terms["signatory_name"])


def receipt_pdf(d: dict, payment: dict, pad: Optional[dict] = None) -> bytes:
    head, seller, reversed_ = d["head"], d["seller"], payment["status"] == "reversed"
    pdf = Page(f"Payment receipt {payment['receipt_number']}", f"{seller['name']} | Receipt {payment['receipt_number']}",
                "REVERSED" if reversed_ else "", _all_text(d), _on_pad(pad, seller))
    _masthead(pdf, seller, "Payment receipt", payment["receipt_number"])
    _facts(pdf, "Received from", [d["billing_name"], d["billing_address"], d["patient"]["phone"]],
           [("Receipt date", day(payment["receipt_date"])), ("Payment date", day(payment["paid_on"])),
            ("Against invoice", head["number"]), ("Invoice date", day(head["invoice_date"]))])
    top = pdf.get_y()
    pdf.set_fill_color(*pdf.tint)
    pdf.rect(MARGIN, top, WIDTH, 27, "F", round_corners=True, corner_radius=3)
    pdf.set_y(top + 4)
    pdf.block(MARGIN + 6, WIDTH - 12, [("Amount received", 8, False, GREY), (rupees(payment["amount_paise"]), 19, True, pdf.brand),
                                           (amount_in_words(payment["amount_paise"]), 8.5, False, INK)])
    pdf.set_xy(MARGIN, top + 32)
    rows = [["Payment method", PAYMENT_METHODS[payment["method"]]], ["Transaction reference", payment["reference"] or "-"],
            ["Invoice total", rupees(head["total_paise"])], ["Balance after this payment", rupees(payment["balance_after_paise"])]]
    if payment["note"]:
        rows.append(["Note", payment["note"]])
    if reversed_:
        why = REVERSAL_REASONS[payment["reversal_reason"]]
        rows.append(["Reversed", f"{day(payment['reversed_at'])}: {why}. {payment['reversal_note']}"])
    pdf.table(["Details", ""], [62, 120], rows, (0, 1), 8.5)
    return _finish(pdf, seller, d["payment_terms"]["signatory_name"])


def credit_note_pdf(d: dict, pad: Optional[dict] = None) -> bytes:
    note, seller, t = d["credit_note"], d["seller"], d["totals"]
    pdf = Page(f"Credit note {note['number']}", f"{seller['name']} | Credit note {note['number']}", "", _all_text(d),
               _on_pad(pad, seller))
    _masthead(pdf, seller, "Credit note", note["number"])
    regular = seller["gst_mode"] == "registered"
    _facts(pdf, "Issued to", [d["billing_name"], d["billing_address"], d["patient"]["phone"],
                              f"GSTIN: {d['buyer_gstin']}" if d["buyer_gstin"] else ""],
           [("Credit note date", day(note["date"])), ("Against invoice", note["invoice_number"]),
            ("Invoice date", day(note["invoice_date"])),
            ("Place of supply", _state(d["place_of_supply"]) if regular else "")])
    pdf.label("Reason")
    pdf.paragraph(note["reason"])
    pdf.ln(3)
    _lines_table(pdf, d)
    pdf.ln(3)
    rows = [("Value after discount", money(t["taxable_paise"]), ""), *_tax_sums(d)]
    if t["round_off_paise"]:
        rows.append(("Round off", money(t["round_off_paise"]), ""))
    _sum_rows(pdf, [*rows, ("Amount credited", rupees(t["total_paise"]), "final")],
              [("Amount in words", amount_in_words(t["total_paise"]))])
    _tax_table(pdf, d)
    return _finish(pdf, seller, d["payment_terms"]["signatory_name"])


def file_name(kind: str, number: str, name: str) -> str:
    """ASCII only, so it is safe in a download header and on every phone."""
    who = re.sub(r"[^A-Za-z0-9 ]", "", name).strip()
    return " - ".join(v for v in (kind, number.replace("/", "-"), who) if v) + ".pdf"
