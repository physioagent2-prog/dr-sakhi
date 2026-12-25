"""The sections of invoices, receipts and credit notes. Every amount is printed as the billing system worked it out; nothing is
calculated here. Input is what billing.service.document() returns."""

import re
from typing import List, Optional, Sequence, Tuple
from urllib.parse import urlencode

from .. import letterhead
from ..billing import gst
from ..billing.calc import amount_in_words, percent, rupees
from ..billing.service import PAYMENT_METHODS, REVERSAL_REASONS
from . import catalog
from .catalog import Option, Section, section
from .engine import BAD, OK, WARN, Page
from .shared import review_section, sign_block

STATUS = {"paid": ("PAID", OK), "partially_paid": ("PARTIALLY PAID", WARN), "unpaid": ("UNPAID", BAD), "cancelled": ("CANCELLED", BAD)}
BILL = "invoice receipt"
LAW = "An invoice must have it"


def money(paise: int) -> str:
    return rupees(paise, "")


def _state(code: str) -> str:
    return f"{gst.STATES[code]} ({code})" if code in gst.STATES else ""


def _taxed(d: dict) -> bool:
    return d["seller"]["gst_mode"] == "registered"


def _seller(d: dict, o: dict) -> List[tuple]:
    s = d["seller"]
    contact = " | ".join(v for v in (s["email"], s["website"]) if v) if o.get("contact", True) else ""
    return [
        (s["legal_name"] if s["legal_name"] != s["name"] else "", 8, True, None),
        (contact, 8, False, "grey"),
        (f"GSTIN: {s['gstin']}" if s["gstin"] else "", 8, True, None),
        (("Reg. no.", s["registration_number"]) if s["registration_number"] and o.get("registration", True) else "", 8, False, "grey"),
    ]


@section(
    BILL,
    "seller",
    "Clinic's legal details",
    has=lambda d, o, p: any(r[0] for r in _seller(d, o)),
    headed=False,
    why="A GSTIN must be on the document. Email, website and registration number can be switched off",
    options=[Option("contact", "Email and website"), Option("registration", "Registration number")],
    width=54,
    before=0,
)
def seller(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.stack(
        [(f"{p.t(v[0])}: {v[1]}" if isinstance(v, tuple) else v, size, bold, p.grey if c else None) for v, size, bold, c in _seller(d, o)]
    )


def _title(p: Page, title: str, number: str, status: Optional[tuple] = None) -> None:
    side = p.align or "R"
    height = p.style(13, True, p.ink, heading=True)
    p.multi_cell(p.width, height * 0.95, title.upper(), align=side, new_x="LMARGIN", new_y="NEXT")
    height = p.style(10, True, p.brand)
    p.cell(p.width, height * 1.2, number, align=side, new_x="LMARGIN", new_y="NEXT")
    if status:
        p.pill(p.t(status[0]), status[1], side)


@section(
    "invoice", "title", "Title and number", why=LAW, options=[Option("status", "Paid or unpaid label")], place="beside", width=44, before=0
)
def invoice_title(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    head = d["head"]
    draft = head["status"] == "draft"
    if _taxed(d) or not title:
        title = p.t(d["title"])  # "Tax invoice" and "Bill of supply" are words of the GST law
    _title(
        p,
        title,
        p.t("Draft - not yet issued") if draft else head["number"],
        STATUS[head["payment_status"]] if o["status"] and not draft else None,
    )


@section("receipt", "title", "Title and number", "Payment receipt", why="A receipt must have it", place="beside", width=44, before=0)
def receipt_title(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _title(p, title, d["payment"]["receipt_number"])


def _party(p: Page, d: dict, o: dict, title: str) -> None:
    head = title.upper() if p.headings == "caps" else title
    height = p.style(7.5, True, p.brand, heading=True)
    p.multi_cell(p.width, height + 0.4, head, align=p.align or "L", new_x="LMARGIN", new_y="NEXT")
    name = d["patient"]["name"]
    p.stack(
        [
            (d["billing_name"], 10.5, True, None),
            (f"{p.t('Patient')}: {name}" if name != d["billing_name"] else "", 8, False, p.grey),
            (d["billing_address"] if o["address"] else "", 8, False, p.grey),
            (d["patient"]["phone"] if o["phone"] else "", 8, False, p.grey),
            (d["patient"]["email"] if o.get("email") else "", 8, False, p.grey),
            (f"GSTIN: {d['buyer_gstin']}" if d["buyer_gstin"] else "", 8, False, p.grey),
        ]
    )


PARTY = [Option("address", "Address"), Option("phone", "Phone")]


@section("invoice", "parties", "Bill to", "Bill to", why=LAW, options=[*PARTY, Option("email", "Email")], width=52)
def bill_to(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    # Taxable services of 50,000 rupees or more need the address on the invoice.
    _party(p, d, {**o, "address": o["address"] or _taxed(d)}, title)


@section("receipt", "parties", "Received from", "Received from", why="A receipt must have it", options=PARTY, width=52)
def received_from(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _party(p, d, o, title)


@section(
    "invoice",
    "facts",
    "Dates and references",
    why=LAW,
    headed=False,
    options=[Option("patient_id", "Patient ID"), Option("due", "Due date")],
    place="beside",
    width=44,
)
def invoice_facts(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    head, regular = d["head"], _taxed(d)
    p.pairs(
        [
            ("Invoice date", p.day(head["invoice_date"]) or p.t("On issue")),
            ("Due date", p.day(head["due_date"]) if o["due"] else ""),
            ("Patient ID", d["patient"]["id"][:8].upper() if o["patient_id"] else ""),
            ("Place of supply", _state(d["place_of_supply"]) if regular else ""),
            ("Reverse charge", p.t("No") if regular else ""),
            ("Replaces", f"{head['replaces_number']} ({p.t('cancelled')})" if head["replaces_number"] else ""),
            ("Credit note", d["credit_note"]["number"] if d["credit_note"] else ""),
        ]
    )


@section("receipt", "facts", "Dates and invoice", why="A receipt must have it", headed=False, place="beside", width=44)
def receipt_facts(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    paid, head = d["payment"], d["head"]
    p.pairs(
        [
            ("Receipt date", p.day(paid["receipt_date"])),
            ("Payment date", p.day(paid["paid_on"])),
            ("Against invoice", head["number"]),
            ("Invoice date", p.day(head["invoice_date"])),
        ]
    )


# ---------- invoice ----------


@section(
    "invoice",
    "items",
    "Treatments and charges",
    why=LAW,
    headed=False,
    before=4,
    options=[
        Option("number", "Line numbers"),
        Option("date", "Date"),
        Option("category", "Category"),
        Option("discount", "Discount column"),
    ],
)
def items(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    taxed = _taxed(d)
    given = any(ln["discount_paise"] + ln["invoice_discount_paise"] for ln in d["lines"])  # a discount that was given is always shown
    columns = [
        ("#", 9 if not taxed else 6, o["number"], 1),
        ("Date", 23 if not taxed else 20, o["date"], 1),
        ("Description", 66 if not taxed else 42, True, 1),
        ("SAC/HSN", 14, taxed, 1),
        ("Qty", 12 if not taxed else 8, True, 0),
        ("Rate", 24 if not taxed else 19, True, 0),
        ("Discount", 22 if not taxed else 16, o["discount"] or given, 0),
        ("Value", 19, taxed, 0),
        ("GST", 17, taxed, 0),
        ("Amount", 26 if not taxed else 21, True, 0),
    ]
    rows = []
    for n, ln in enumerate(d["lines"], 1):
        tax = ln["cgst_paise"] + ln["sgst_paise"] + ln["igst_paise"]
        label = {"exempt": p.t("Exempt"), "nil_rated": p.t("Nil rated")}.get(
            ln["tax_treatment"]
        ) or f"{money(tax)}\n{percent(ln['tax_rate_bp'])}"
        rows.append(
            [
                str(n),
                p.day(ln["date"], "-"),
                ln["description"] + (f"\n{ln['category']}" if ln["category"] and o["category"] else ""),
                ln["sac"],
                str(ln["quantity"]),
                money(ln["rate_paise"]),
                money(ln["discount_paise"] + ln["invoice_discount_paise"]),
                money(ln["taxable_paise"]),
                label,
                money(ln["total_paise"]),
            ]
        )
    shown = [i for i, c in enumerate(columns) if c[2]]
    p.table(
        [columns[i][0] for i in shown],
        [columns[i][1] for i in shown],
        [[r[i] for i in shown] for r in rows],
        [n for n, i in enumerate(shown) if columns[i][3]],
        7.4 if taxed else 7.8,
    )


def _small(p: Page, title: str, text: str) -> None:
    p.heading(title)
    p.text_block(text, 8, gap=0)


@section("invoice", "words", "Total in words", "Invoice total in words", width=48)
def words_(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _small(p, title, amount_in_words(d["totals"]["total_paise"]))


def _owed(d: dict) -> int:
    return d["head"]["balance_paise"] if d["head"]["status"] != "cancelled" else 0


def _how(d: dict, o: dict) -> str:
    t = d["payment_terms"]
    return "\n".join(
        v
        for v in (
            f"UPI: {t['upi_id']}" if t["upi_id"] and o["upi"] else "",
            t["bank_details"] if o["bank"] else "",
            t["payment_instructions"],
        )
        if v
    )


@section(
    "invoice",
    "pay",
    "How to pay",
    "How to pay",
    has=lambda d, o, p: _owed(d) > 0 and _how(d, o),
    options=[Option("upi", "UPI ID"), Option("bank", "Bank details")],
    place="under",
)
def pay(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _small(p, title, _how(d, o))


def upi_link(d: dict) -> str:
    """Opens the patient's UPI app with the clinic, the balance and the invoice number filled in."""
    return "upi://pay?" + urlencode(
        {
            "pa": d["payment_terms"]["upi_id"],
            "pn": d["seller"]["name"][:50],
            "am": f"{_owed(d) / 100:.2f}",
            "cu": "INR",
            "tn": d["head"]["number"],
        },
        safe="@",
        quote_via=_quote,
    )


def _quote(text, safe="", encoding=None, errors=None) -> str:
    from urllib.parse import quote

    return quote(text, safe, encoding, errors)


@section(
    "invoice",
    "pay_qr",
    "QR code to pay by UPI",
    "Scan to pay with any UPI app",
    on=False,
    place="under",
    has=lambda d, o, p: d["head"]["status"] == "issued" and _owed(d) > 0 and d["payment_terms"]["upi_id"],
)
def pay_qr(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    size = min(28 * p.unit, p.width)
    p.room(size + 12)
    p.heading(title)
    y = p.get_y()
    p.qr(upi_link(d), p.left + (p.width - size) * {"C": 0.5, "R": 1}.get(p.align, 0), y, size, alt="QR code to pay this invoice by UPI")
    p.set_xy(p.left, y + size)


def _tax_sums(d: dict) -> List[Tuple[str, str, str]]:
    t = d["totals"]
    return [
        (name, money(t[key]), "")
        for name, key in (("CGST", "cgst_paise"), (d["state_tax_name"], "sgst_paise"), ("IGST", "igst_paise"))
        if t[key]
    ]


def _sums(p: Page, rows: Sequence[Tuple[str, str, str]]) -> None:
    """Label and amount, "" | "strong" | "final"."""
    for name, value, kind in rows:
        final = kind == "final"
        height = p.style(10 if final else 8.3, bool(kind), p.brand if final else p.ink if kind else p.grey) * (1.6 if final else 1.3)
        p.fit(p.t(name), p.width * 0.58, 10 if final else 8.3, bool(kind), p.brand if final else p.ink if kind else p.grey)
        if final:
            p.set_fill_color(*p.tint)
        p.set_x(p.left)
        p.cell(p.width * 0.58, height, p.t(name), fill=final)
        p.fit(value, p.width * 0.42 - 2, 10 if final else 8.3, bool(kind), p.brand if final else p.ink)
        p.cell(p.width * 0.42, height, value, align="R", fill=final, new_x="LMARGIN", new_y="NEXT")


@section(
    "invoice",
    "totals",
    "Totals",
    why=LAW,
    headed=False,
    options=[Option("other_dues", "Earlier unpaid invoices")],
    place="beside",
    width=48,
)
def totals(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    t, head = d["totals"], d["head"]
    rows = [("Subtotal", money(t["gross_paise"]), "")]
    if t["discount_paise"]:
        why = d["discount"].get("reason") if d.get("discount") else ""
        rows.append((f"{p.t('Discount')}{f' ({why[:24]})' if why else ''}", "-" + money(t["discount_paise"]), ""))
    if _taxed(d):
        rows += [("Value after discount", money(t["taxable_paise"]), ""), *_tax_sums(d)]
    if t["round_off_paise"]:
        rows.append(("Round off", money(t["round_off_paise"]), ""))
    rows.append(("Invoice total", rupees(t["total_paise"]), "final"))
    if head["status"] != "cancelled":
        rows += [("Amount paid", money(head["paid_paise"]), ""), ("Balance on this invoice", rupees(head["balance_paise"]), "strong")]
        if d["other_dues_paise"] and o["other_dues"]:
            rows += [("Earlier unpaid invoices", money(d["other_dues_paise"]), ""), ("Total payable", rupees(d["payable_paise"]), "final")]
    _sums(p, rows)


@section("invoice", "tax", "GST summary", "GST summary", why=LAW, has=lambda d, o, p: d["totals"]["tax_rows"])
def tax(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title, after=8)
    inter, rows = d["totals"]["igst_paise"] > 0, []
    for r in d["totals"]["tax_rows"]:
        half = percent(r["tax_rate_bp"] / 2)
        parts = (
            [percent(r["tax_rate_bp"]), money(r["igst_paise"])] if inter else [half, money(r["cgst_paise"]), half, money(r["sgst_paise"])]
        )
        rows.append([r["sac"], money(r["taxable_paise"]), *parts, money(r["cgst_paise"] + r["sgst_paise"] + r["igst_paise"])])
    if inter:
        p.table(["SAC/HSN", "Taxable value", "IGST rate", "IGST", "Total tax"], [36, 40, 30, 38, 38], rows, (0,))
    else:
        s = d["state_tax_name"]
        p.table(["SAC/HSN", "Taxable value", "CGST rate", "CGST", f"{s} rate", s, "Total tax"], [28, 32, 22, 26, 22, 26, 26], rows, (0,))


def _received(d: dict) -> List[dict]:
    return [x for x in d["payments"] if x["status"] == "received"]


@section(
    "invoice",
    "payments",
    "Payments received",
    "Payments received",
    has=lambda d, o, p: _received(d),
    options=[Option("reference", "Reference")],
)
def payments(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title, after=8)
    rows = [
        [p.day(x["paid_on"]), x["receipt_number"], p.t(PAYMENT_METHODS[x["method"]]), x["reference"] or "-", money(x["amount_paise"])]
        for x in _received(d)
    ]
    if o["reference"]:
        p.table(["Date", "Receipt", "Method", "Reference", "Amount"], [28, 38, 34, 50, 32], rows, (0, 1, 2, 3))
    else:
        p.table(["Date", "Receipt", "Method", "Amount"], [40, 50, 50, 42], [[*r[:3], r[4]] for r in rows], (0, 1, 2))


@section("invoice", "notes", "Notes", "Notes", has=lambda d, o, p: d["notes"])
def notes(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _small(p, title, d["notes"])


@section(
    "invoice",
    "cancelled",
    "Cancellation",
    "Cancelled",
    why="Printed on a cancelled invoice only",
    headed=False,
    has=lambda d, o, p: d["head"]["status"] == "cancelled" and d["credit_note"],
)
def cancelled(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    note = d["credit_note"]
    _small(p, title, f"Cancelled on {p.day(note['date'])} by credit note {note['number']}. Reason: {d['head']['cancel_reason']}")


def _terms(d: dict) -> str:
    law = "Composition taxable person, not eligible to collect tax on supplies." if d["seller"]["gst_mode"] == "composition" else ""
    return "\n".join(v for v in (law, d["payment_terms"]["terms"]) if v)


@section("invoice", "terms", "Terms and conditions", "Terms and conditions", has=lambda d, o, p: _terms(d))
def terms(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    p.heading(title)
    p.text_block(_terms(d), 7.5, p.grey, gap=0)


# ---------- receipt ----------


@section(
    "receipt",
    "amount",
    "Amount received",
    "Amount received",
    why="A receipt must have it",
    options=[Option("words", "Amount in words")],
    before=4,
)
def amount(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    paid = d["payment"]["amount_paise"]
    top, inside = p.get_y(), 5 * p.unit
    # The box is as high as its text, which is measured first.
    sizes = [(title, 8, False, p.grey), (rupees(paid), 19, True, p.brand), (amount_in_words(paid) if o["words"] else "", 8.5, False, None)]
    height = sum(p.style(size, bold) * 1.1 for text_, size, bold, _ in sizes if text_) + 1.5
    if p.back == (255, 255, 255):
        p.set_fill_color(*p.tint)
        p.rect(p.left, top, p.width, height + 2 * inside - 2, "F", round_corners=True, corner_radius=3 * p.unit)
    p.set_y(top + inside - 1)
    p.stack(sizes, p.left + inside, p.width - 2 * inside)
    p.set_xy(p.left, top + height + 2 * inside - 2)


@section(
    "receipt",
    "details",
    "Payment details",
    "Details",
    why="A receipt must have it",
    headed=False,
    before=1,
    options=[
        Option("invoice_total", "Invoice total"),
        Option("balance", "Balance after this payment"),
        Option("received_by", "Received by", False),
    ],
)
def details(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    paid, by = d["payment"], (p.pad.get("people") or {}).get(d["payment"].get("created_by") or "", "")
    rows = [["Payment method", p.t(PAYMENT_METHODS[paid["method"]])], ["Transaction reference", paid["reference"] or "-"]]
    if o["invoice_total"]:
        rows.append(["Invoice total", rupees(d["head"]["total_paise"])])
    if o["balance"]:
        rows.append(["Balance after this payment", rupees(paid["balance_after_paise"])])
    if o["received_by"] and by:
        rows.append(["Received by", by])
    if paid["note"]:
        rows.append(["Note", paid["note"]])
    if paid["status"] == "reversed":
        rows.append(["Reversed", f"{p.day(paid['reversed_at'])}: {REVERSAL_REASONS[paid['reversal_reason']]}. {paid['reversal_note']}"])
    p.table(["Details", ""], [62, 120], [[p.t(a), b] for a, b in rows], (0, 1), 8.5)


@section(
    BILL,
    "sign",
    "Signature and stamp",
    headed=False,
    before=4,
    width=40,
    side="right",
    options=[Option("signature", "Saved signature of the clinic owner"), Option("stamp", "Clinic stamp")],
)
def sign(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    s, who = d["seller"], d["payment_terms"]["signatory_name"]
    sign_block(
        p,
        f"{p.t('For')} {s['legal_name'] or s['name']}",
        [(f"{who}, {p.t('authorised signatory')}" if who else p.t("Authorised signatory"), 7.5, False, p.grey)],
        p.pad.get("bill_signature") if o["signature"] else None,
        p.pad.get("stamp") if o["stamp"] else None,
    )


review_section(BILL)


# ---------- the documents ----------


def _on_pad(pad: Optional[dict], seller: dict) -> dict:
    """The letterhead with the clinic as it was when the document was issued. The logo and the doctor are today's."""
    return {
        "doctor": "",
        "qualification": "",
        "logo": None,
        "own_mark": False,
        **(pad or {}),
        "clinic": seller["name"],
        "address": letterhead.address(seller),
        "phone": seller["phone"],
        "email": seller["email"],
        "website": seller["website"],
        "gstin": seller["gstin"],
        "registration": seller["registration_number"],
    }


def invoice(d: dict, pad: Optional[dict] = None, sample: bool = False) -> Page:
    head, seller = d["head"], d["seller"]
    title = f"{d['title']} {head['number']}".strip()
    return catalog.make(
        "invoice",
        d,
        _on_pad(pad, seller),
        title,
        f"{seller['name']} | {title}",
        "DRAFT" if head["status"] == "draft" else "CANCELLED" if head["status"] == "cancelled" else "",
        sample,
    )


def receipt(d: dict, payment: dict, pad: Optional[dict] = None, sample: bool = False) -> Page:
    seller = d["seller"]
    return catalog.make(
        "receipt",
        {**d, "payment": payment},
        _on_pad(pad, seller),
        f"Payment receipt {payment['receipt_number']}",
        f"{seller['name']} | Receipt {payment['receipt_number']}",
        "REVERSED" if payment["status"] == "reversed" else "",
        sample,
    )


# A credit note looks like the clinic's invoices; what it says is fixed.


def _note_title(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _title(p, p.t("Credit note"), d["credit_note"]["number"])


def _note_facts(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    note = d["credit_note"]
    p.pairs(
        [
            ("Credit note date", p.day(note["date"])),
            ("Against invoice", note["invoice_number"]),
            ("Invoice date", p.day(note["invoice_date"])),
            ("Place of supply", _state(d["place_of_supply"]) if _taxed(d) else ""),
        ]
    )


def _note_totals(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    t = d["totals"]
    _sums(
        p,
        [
            ("Value after discount", money(t["taxable_paise"]), ""),
            *_tax_sums(d),
            *([("Round off", money(t["round_off_paise"]), "")] if t["round_off_paise"] else []),
            ("Amount credited", rupees(t["total_paise"]), "final"),
        ],
    )


def _reason(p: Page, d: dict, o: dict, title: str, text: str) -> None:
    _small(p, title, d["credit_note"]["reason"])


NOTE = {
    s.id: s
    for s in (
        Section("title", "", "", _note_title, lambda d, o, p: True),
        Section("facts", "", "", _note_facts, lambda d, o, p: True, headed=False),
        Section(
            "parties", "", "Issued to", lambda p, d, o, t, x: _party(p, d, {**o, "email": False}, t), lambda d, o, p: True, headed=False
        ),
        Section("words", "", "Amount in words", words_, lambda d, o, p: True, headed=False),
        Section("totals", "", "", _note_totals, lambda d, o, p: True),
        Section("reason", "", "Reason", _reason, lambda d, o, p: True),
    )
}


def _note_sections(sections: List[dict]) -> List[dict]:
    kept = [s for s in sections if s["id"] in ("seller", "title", "parties", "facts", "items", "words", "totals", "tax", "sign", "review")]
    at = next(n for n, s in enumerate(kept) if s["id"] == "items")
    notes_ = next(s for s in sections if s["id"] == "notes")
    return [*kept[:at], {**notes_, "id": "reason", "on": True, "title": "", "new_page": False}, *kept[at:]]


def credit_note(d: dict, pad: Optional[dict] = None) -> Page:
    seller, title = d["seller"], f"Credit note {d['credit_note']['number']}"
    return catalog.make("invoice", d, _on_pad(pad, seller), title, f"{seller['name']} | {title}", override=NOTE, only=_note_sections)


def file_name(kind: str, number: str, name: str) -> str:
    """ASCII only, so it is safe in a download header and on every phone."""
    who = re.sub(r"[^A-Za-z0-9 ]", "", name).strip()
    return " - ".join(v for v in (kind, number.replace("/", "-"), who) if v) + ".pdf"
