"""The clinic's letterhead, at the top of every page of every PDF: logo in a box, doctor and qualification, clinic, address
and phone. All of it comes from the clinic profile, so a change there is on the next PDF. Also the Google review link that
ends every PDF and every email to a patient."""

import io
from pathlib import Path
from typing import Optional

from PIL import Image

MOVE_BETTER = Path(__file__).parent / "assets" / "move-better.svg"
NAVY, SKY, BLUE, INK, GREY = (30, 65, 95), (79, 183, 217), (68, 114, 196), (30, 30, 30), (140, 140, 140)
TOP, LEFT, RIGHT = 7.0, 7.0, 204.0
BOX_W, BOX_H = 40.0, 35.0
BELOW = 48.0   # where the document itself starts
MOVE_BETTER_REVIEW = "https://q.me-qr.com/X6662k3y"   # the QR code on the clinic's own review poster


def is_move_better(name: Optional[str]) -> bool:
    return "move better" in (name or "").lower()


def review_url(settings: dict, clinic_name: Optional[str]) -> str:
    """The Google review link from Billing settings. Move Better's own is used until someone changes or empties it there."""
    saved = settings.get("review_url")
    return saved if saved is not None else MOVE_BETTER_REVIEW if is_move_better(clinic_name) else ""


def pad(repo) -> dict:
    """What is on the letterhead of this clinic. The logo is the picture uploaded under Billing; without one, the Move
    Better clinic gets its own mark and other clinics get none."""
    from .billing.store import BillingStore

    profile = repo.get_clinic_profile() or {}
    clinic, credentials = profile.get("clinic") or {}, profile.get("credentials") or {}
    owner = next((m for m in repo.list_staff() if m.get("role") == "owner" and m.get("status", "active") == "active"), {})
    name = clinic.get("name") or "Physiotherapy clinic"
    billing = BillingStore(repo)
    logo = billing.logo()
    return {"doctor": owner.get("full_name") or "", "qualification": credentials.get("owner_qualification") or "",
            "clinic": name, "address": address(clinic), "phone": clinic.get("phone") or "", "logo": logo,
            "own_mark": logo is None and is_move_better(name), "review_url": review_url(billing.settings(), clinic.get("name"))}


def address(c: dict) -> str:
    place = ", ".join(v for v in (c.get("address"), c.get("city"), c.get("state")) if v)
    return f"{place} {c.get('pincode') or ''}".strip()


def _fit(pdf, text: str, width: float, size: float, bold: bool, color) -> None:
    """One line, smaller when the text is long."""
    pdf.style(size, bold, color)
    wide = pdf.get_string_width(text)
    if wide > width:
        pdf.style(max(size * width / wide * 0.98, 5), bold, color)


def _logo(pdf, logo: Optional[bytes]) -> None:
    pdf.set_draw_color(150, 150, 155)
    pdf.set_line_width(0.2)
    pdf.rect(LEFT, TOP, BOX_W, BOX_H)
    if logo:
        with Image.open(io.BytesIO(logo)) as picture:
            scale = min((BOX_W - 5) / picture.width, (BOX_H - 5) / picture.height)
            w, h = picture.width * scale, picture.height * scale
        pdf.image(io.BytesIO(logo), x=LEFT + (BOX_W - w) / 2, y=TOP + (BOX_H - h) / 2, w=w, h=h)
        return
    pdf.image(MOVE_BETTER, x=LEFT + BOX_W / 2 - 9.6, y=TOP + 2.6, h=20)
    pdf.style(12.2, True, NAVY)
    pdf.set_xy(LEFT, TOP + 23.4)
    pdf.cell(BOX_W, 5.2, "MOVE BETTER", align="C")
    pdf.set_draw_color(*SKY)
    pdf.set_line_width(0.5)
    pdf.line(LEFT + 1.5, TOP + 28.9, LEFT + BOX_W - 1.5, TOP + 28.9)
    pdf.style(5.4, True, GREY)
    pdf.set_xy(LEFT, TOP + 29.6)
    pdf.cell(BOX_W, 3, "RELIEVE PAIN, REGAIN YOUR LIFE", align="C")


def draw(pdf, p: dict) -> None:
    boxed = bool(p["logo"] or p["own_mark"])
    if boxed:
        _logo(pdf, p["logo"])
    x = LEFT + BOX_W + 1.5 if boxed else LEFT
    inner, width = x + (5.5 if boxed else 1), RIGHT - x - 6
    lines = [(p["doctor"], 17, 8.6, SKY, False), (p["qualification"], 13, 7.4, INK, True)]
    y = TOP + (0.6 if p["doctor"] and p["qualification"] else 6)
    for text, size, height, color, bold in lines:
        if text:
            _fit(pdf, text, width, size, bold or color == SKY, color)
            pdf.set_xy(inner, y)
            pdf.cell(width, height, text)
            y += height
    pdf.set_draw_color(*NAVY)
    pdf.set_line_width(0.8)
    pdf.line(x, TOP + 17.6, RIGHT, TOP + 17.6)
    pdf.set_line_width(0.2)
    y = TOP + 18.8
    contact = f"Contact no: {p['phone']}" if p["phone"] else ""
    for text, size, bold, color in ((p["clinic"], 10, True, BLUE), (p["address"], 9.2, True, INK), (contact, 9.2, True, INK)):
        if text:
            _fit(pdf, text, width + 4, size, bold, color)
            pdf.set_xy(x, y)
            pdf.cell(width + 4, 4.8, text)
            y += 4.8
