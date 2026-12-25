"""The top and the foot of every page: the clinic's letterpad or one of the drawn letterheads, the footer and the watermark."""

import io
from math import hypot
from pathlib import Path
from typing import List

from . import fields

MOVE_BETTER = Path(__file__).parents[1] / "assets" / "move-better.svg"
# Dark, light and accent colour of the letterhead, unless the clinic's logo or its Branding gives others.
NAVY, SKY, BLUE = (30, 65, 95), (79, 183, 217), (68, 114, 196)
INK, GREY, WHITE = (30, 30, 30), (140, 140, 140), (255, 255, 255)
SHOWN = {"doctor": True, "address": True, "phone": True}  # the rest only when it is switched on in Branding


def style(design: dict, pad: dict) -> str:
    chosen = design["look"]["header"]
    chosen = (pad.get("branding") or {}).get("header") or "" if chosen is None else chosen
    paper = design["page"]
    # A letterpad is an upright A4 page: on other paper it would be cut or stretched.
    if chosen in ("", "letterpad"):
        return "letterpad" if pad.get("letterpad") and not paper["landscape"] and paper["size"] != "Letter" else "classic"
    return chosen


def bottom(p) -> float:
    """The margin to keep free at the foot of the page, page number included, in mm."""
    if p.head == "letterpad":
        return (1 - p.pad["pad_area"]["bottom"]) * p.h + 5
    return {"contact": 23, "band": 21, "none": 13 if p.design["page"]["numbers"] else 9}.get(p.foot, 17) * p.unit


def _shown(p, what: str) -> bool:
    return ((p.pad.get("branding") or {}).get("show") or {}).get(what, SHOWN.get(what, False))


def details(p) -> List[str]:
    """The clinic's details that are switched on, without its name and address."""
    pad = p.pad
    rows = [
        ("phone", "Phone", pad.get("phone")),
        ("email", "Email", pad.get("email")),
        ("website", "", pad.get("website")),
        ("gstin", "GSTIN", pad.get("gstin")),
        ("registration", "Reg. no.", pad.get("registration")),
    ]
    return [f"{p.t(label)}: {value}" if label else value for key, label, value in rows if value and _shown(p, key)]


def _line(p, text: str, x: float, y: float, w: float, size: float, bold: bool, color, align: str = "L", heading: bool = False) -> float:
    """One line, smaller when the text is long. Gives the y below it."""
    if not text:
        return y
    height = p.fit(text, w, size, bold, color, heading)
    p.set_xy(x, y)
    p.cell(w, height, text, align=align)
    return y + height


def _has_logo(p) -> bool:
    return bool(p.pad.get("logo") or p.pad.get("own_mark"))


def logo(p, x: float, y: float, w: float, h: float, side: str = "center") -> None:
    if p.pad.get("logo"):
        p.picture(p.pad["logo"], x, y, w, h, side)
    elif p.pad.get("own_mark"):
        size = min(w * 1.04, h)  # the mark is a little higher than wide
        p.image(MOVE_BETTER, x=x + {"center": (w - size * 0.96) / 2, "right": w - size * 0.96}.get(side, 0), y=y + (h - size) / 2, h=size)


def draw(p) -> float:
    """Draws the header of this page and gives the y where the document starts."""
    if p.head == "letterpad":
        p.image(io.BytesIO(p.pad["letterpad"]), x=0, y=0, w=p.w, h=p.h)
        return p.pad["pad_area"]["top"] * p.h
    if p.head == "none":
        return p.design["page"]["top"]
    return {"classic": _classic, "center": _center, "left": _left, "band": _band, "text": _text}[p.head](p)


def _classic(p) -> float:
    """Logo in a box, doctor and qualification, a line, then clinic, address and phone."""
    u, pad, t = p.unit, p.pad, p.theme
    big = p.design["look"]["logo_size"] / 100
    top, left, right, box_w, box_h = 7 * u, 7 * u, p.w - 6 * u, 40 * u * big, 35 * u * big
    boxed, other = _has_logo(p), p.design["look"]["logo_side"] == "right"
    x, edge = left, right
    if boxed:
        at = right - box_w if other else left
        _boxed_logo(p, at, top, box_w, box_h, u * big)
        x, edge = (left, at - 1.5 * u) if other else (left + box_w + 1.5 * u, right)
    inner, width = x + (5.5 if boxed and not other else 1) * u, edge - x - 6 * u
    doctor, title = (pad.get("doctor") or "", pad.get("qualification") or "") if _shown(p, "doctor") else ("", "")
    y = top + (0.6 if doctor and title else 6) * u
    if doctor or title:
        for text, size, height, color in ((doctor, 17, 8.6, t["sky"]), (title, 13, 7.4, INK)):
            if text:
                p.fit(text, width, size, True, color, heading=True)
                p.set_xy(inner, y)
                p.cell(width, height * u, text)
                y += height * u
        mid = top + 17.6 * u
    else:  # no doctor on top: the clinic's name takes the place
        p.fit(pad.get("clinic") or "", width, 17, True, t["sky"], heading=True)
        p.set_xy(inner, y)
        p.cell(width, 8.6 * u, pad.get("clinic") or "")
        mid = top + 17.6 * u
    p.set_draw_color(*t["rule"])
    p.set_line_width(0.8 * u)
    p.line(x, mid, edge, mid)
    p.set_line_width(0.2)
    y = mid + 1.2 * u
    more = details(p)
    phone = f"{p.t('Contact no')}: {pad['phone']}" if pad.get("phone") and _shown(p, "phone") else ""
    if phone:
        more = more[1:]
    rows = [
        (pad.get("clinic") if doctor or title else "", 10, t["accent"]),
        (pad.get("tagline"), 8.4, t["rule"]),
        (pad.get("address") if _shown(p, "address") else "", 9.2, INK),
        (phone, 9.2, INK),
        ("  |  ".join(more), 8.2, INK),
    ]
    for text, size, color in rows:
        if text:
            p.fit(text, width + 4 * u, size, True, color)
            p.set_xy(x, y)
            p.cell(width + 4 * u, 4.8 * u, text)
            y += 4.8 * u
    return max(top + 41 * u, top + box_h + 6 * u if boxed else 0, y + 4 * u)


def _boxed_logo(p, x: float, y: float, w: float, h: float, u: float) -> None:
    p.set_draw_color(150, 150, 155)
    p.set_line_width(0.2)
    p.rect(x, y, w, h)
    if p.pad.get("logo"):
        logo(p, x + 2.5 * u, y + 2.5 * u, w - 5 * u, h - 5 * u)
        return
    p.image(MOVE_BETTER, x=x + w / 2 - 9.6 * u, y=y + 2.6 * u, h=20 * u)
    p.fit("MOVE BETTER", w - 2 * u, 12.2 * u / p.unit, True, p.theme["rule"])
    p.set_xy(x, y + 23.4 * u)
    p.cell(w, 5.2 * u, "MOVE BETTER", align="C")
    p.set_draw_color(*p.theme["sky"])
    p.set_line_width(0.5 * u)
    p.line(x + 1.5 * u, y + 28.9 * u, x + w - 1.5 * u, y + 28.9 * u)
    p.fit("RELIEVE PAIN, REGAIN YOUR LIFE", w - 2 * u, 5.4 * u / p.unit, True, GREY)
    p.set_xy(x, y + 29.6 * u)
    p.cell(w, 3 * u, "RELIEVE PAIN, REGAIN YOUR LIFE", align="C")


def _who(p) -> str:
    return ", ".join(v for v in (p.pad.get("doctor"), p.pad.get("qualification")) if v) if _shown(p, "doctor") else ""


def _center(p) -> float:
    u, pad, side = p.unit, p.pad, p.design["page"]["side"]
    w, y = p.w - 2 * side, 8 * u
    if _has_logo(p):
        h = 20 * u * p.design["look"]["logo_size"] / 100
        logo(p, side, y, w, h, p.design["look"]["logo_side"] or "center")
        y += h + 2 * u
    y = _line(p, pad.get("clinic") or "", side, y, w, 17, True, p.theme["brand"], "C", heading=True)
    y = _line(p, pad.get("tagline") or "", side, y, w, 9, False, p.theme["accent"], "C")
    y = _line(p, _who(p), side, y + 0.6 * u, w, 9, True, p.ink, "C")
    y = _line(p, (pad.get("address") or "") if _shown(p, "address") else "", side, y, w, 8.4, False, p.grey, "C")
    y = _line(p, "  |  ".join(details(p)), side, y, w, 8.4, False, p.grey, "C") + 2.5 * u
    p.set_draw_color(*p.theme["rule"])
    p.set_line_width(0.5 * u)
    p.line(side, y, side + w, y)
    p.set_line_width(0.2)
    return y + 5 * u


def _left(p) -> float:
    u, pad, side = p.unit, p.pad, p.design["page"]["side"]
    top, w, x = 9 * u, p.w - 2 * side, side
    h = 18 * u * p.design["look"]["logo_size"] / 100
    right = p.design["look"]["logo_side"] == "right"
    bottom_ = top
    if _has_logo(p):
        wide = min(h * 2, w * 0.3)
        if p.pad.get("logo"):
            pw, _ = p.picture(p.pad["logo"], side + (w - wide if right else 0), top, wide, h, "right" if right else "")
        else:
            pw = h * 0.96
            logo(p, side + (w - pw if right else 0), top, pw, h)
        x += 0 if right else pw + 4 * u
        w -= pw + 4 * u
        bottom_ = top + h
    names = w * 0.52
    y = _line(p, pad.get("clinic") or "", x, top + 1 * u, names, 15, True, p.theme["brand"], heading=True)
    y = _line(p, pad.get("tagline") or "", x, y, names, 8.4, False, p.theme["accent"])
    y = _line(p, _who(p), x, y + 0.5 * u, names, 8.6, True, p.ink)
    bottom_ = max(bottom_, y)
    p.style(8, False, p.grey)
    y = top + 1 * u
    p.set_xy(x + names + 3 * u, y)
    for text in [pad.get("address") if _shown(p, "address") else "", *details(p)]:
        if text:
            height = p.style(8, False, p.grey)
            p.set_xy(x + names + 3 * u, y)
            p.multi_cell(w - names - 3 * u, height, text, align="R", new_x="LEFT", new_y="NEXT")
            y = p.get_y()
    bottom_ = max(bottom_, y) + 3 * u
    p.set_draw_color(*p.theme["rule"])
    p.set_line_width(0.3 * u)
    p.line(side, bottom_, p.w - side, bottom_)
    p.set_line_width(0.2)
    return bottom_ + 5 * u


def _band(p) -> float:
    from .engine import mix, readable

    u, pad, side = p.unit, p.pad, p.design["page"]["side"]
    h = 18 * u * p.design["look"]["logo_size"] / 100
    tall, fill = max(h + 12 * u, 33 * u), p.theme["brand"]
    white = readable(WHITE, fill)
    soft = mix(white, fill, 0.18)
    p.set_fill_color(*fill)
    p.rect(0, 0, p.w, tall, "F")
    p.set_fill_color(*p.theme["sky"])
    p.rect(0, tall, p.w, 1.2 * u, "F")
    x, w = side, p.w - 2 * side
    if _has_logo(p):
        right = p.design["look"]["logo_side"] == "right"
        wide = h
        if p.pad.get("logo"):
            from PIL import Image

            with Image.open(io.BytesIO(p.pad["logo"])) as image:
                wide = min(h * image.width / image.height, w * 0.3)
        at = side + w - wide - 4 * u if right else side
        p.set_fill_color(*WHITE)
        p.rect(at, (tall - h - 4 * u) / 2, wide + 4 * u, h + 4 * u, "F", round_corners=True, corner_radius=2.5 * u)
        logo(p, at + 2 * u, (tall - h) / 2, wide, h)
        x += 0 if right else wide + 9 * u
        w -= wide + 9 * u
    rows = [
        (pad.get("clinic") or "", 16, True, white, True),
        (pad.get("tagline") or "", 8.6, False, soft, False),
        (_who(p), 8.8, True, white, False),
        ((pad.get("address") or "") if _shown(p, "address") else "", 8.2, False, soft, False),
        ("  |  ".join(details(p)), 8.2, False, soft, False),
    ]
    rows = [r for r in rows if r[0]]
    y = (tall - sum(r[1] * 0.5 * u for r in rows)) / 2
    for text, size, bold, color, heading in rows:
        y = _line(p, text, x, y, w, size, bold, color, heading=heading)
    return tall + 7 * u


def _text(p) -> float:
    u, pad, side = p.unit, p.pad, p.design["page"]["side"]
    w = p.w - 2 * side
    y = _line(p, pad.get("clinic") or "", side, 9 * u, w, 18, True, p.theme["ink"], heading=True)
    y = _line(p, " | ".join(v for v in (pad.get("tagline"), _who(p)) if v), side, y, w, 8.8, False, p.ink)
    y = (
        _line(
            p,
            " | ".join(v for v in ((pad.get("address") or "") if _shown(p, "address") else "", *details(p)) if v),
            side,
            y,
            w,
            8.2,
            False,
            p.grey,
        )
        + 2 * u
    )
    p.set_draw_color(*p.theme["ink"])
    p.set_line_width(0.6 * u)
    p.line(side, y, side + w, y)
    p.set_line_width(0.2)
    return y + 5 * u


def foot(p) -> None:
    from .engine import LINE, readable

    side, free, u, look = p.design["page"]["side"], p.b_margin, p.unit, p.design["look"]
    w, numbers, y = p.w - 2 * side, p.design["page"]["numbers"], p.h - free
    text = fields.fill(look["footer_text"], p.values) if look["footer_text"] else p.footer_line
    number = f"{p.t('Page')} {p.page_no()} / {{nb}}" if p.language != "en" else f"Page {p.page_no()} of {{nb}}"
    contact = "  |  ".join(v for v in (p.pad.get("clinic"), p.pad.get("phone"), p.pad.get("email"), p.pad.get("website")) if v)
    color = p.grey
    if p.foot == "band":
        fill = p.theme["brand"]
        color = readable(WHITE, fill)
        p.set_fill_color(*fill)
        p.rect(0, p.h - 14 * u, p.w, 14 * u, "F")
        _line(p, contact, side, p.h - 12 * u, w, 8, True, color, "C")
        y = p.h - 7.6 * u
    elif p.foot == "contact":
        p.set_draw_color(*p.theme["brand"])
        p.set_line_width(0.4 * u)
        p.line(side, y + 3 * u, side + w, y + 3 * u)
        p.set_line_width(0.2)
        _line(p, contact, side, y + 4.6 * u, w, 8, True, p.theme["brand"], "C")
        _line(p, p.pad.get("address") or "", side, y + 8.8 * u, w, 7.4, False, color, "C")
        y += 13 * u
    elif p.foot == "none":
        text, y = fields.fill(look["footer_text"], p.values), p.h - 9 * u
    else:
        p.set_draw_color(*LINE)
        p.set_line_width(0.2)
        p.line(side, y + 2 * u, side + w, y + 2 * u)
        y += 4 * u
    p.style(7, False, color)
    if numbers:
        p.set_xy(side + w - 25 * u, y)
        p.cell(25 * u, 5 * u, number, align="R")
    if text:
        p.fit(text, w - 27 * u, 7, False, color)
        p.set_xy(side, y)
        p.cell(w - 27 * u, 5 * u, text)


def watermark(p) -> None:
    """DRAFT or CANCELLED always; otherwise what the design has. Very light, below the text."""
    from .engine import mix

    mark = p.design["watermark"]
    if p.stamp:
        text, size, color = p.t(p.stamp), 58.0, (238, 226, 224)
    elif mark["kind"] == "text" and mark["text"]:
        text, size, color = (
            fields.fill(mark["text"], p.values),
            58.0 * mark["size"] / 100,
            mix(WHITE, p.theme["brand"], mark["strength"] / 100),
        )
    elif mark["kind"] == "logo" and _has_logo(p):
        size = min(p.w, p.h) * 0.55 * mark["size"] / 100
        with p.local_context(fill_opacity=mark["strength"] / 100, stroke_opacity=mark["strength"] / 100):
            logo(p, (p.w - size) / 2, (p.h - size) / 2, size, size)
        return
    else:
        return
    across = hypot(p.w, p.h) * 0.8
    p.fit(text, across, size, True, color)
    x, y = p.w / 2, p.h / 2
    with p.rotation(38 if p.h >= p.w else 25, x, y):
        p.set_xy(x - across / 2, y - 12)
        p.cell(across, 24, text, align="C")
