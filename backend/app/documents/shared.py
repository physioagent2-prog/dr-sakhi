"""Sections that more than one kind of document has: the signature and the Google review."""

import io
from typing import Optional, Sequence

from .catalog import section
from .engine import BLUE, STAR, Page


def sign_block(p: Page, above: str, below: Sequence[tuple], signature: Optional[bytes], stamp: Optional[bytes], space: float = 11) -> None:
    """A line to sign on, with the saved signature and the stamp when there are any. Stays on one page."""
    u = p.unit
    tall = (max(space, 16) if signature else max(space, 20) if stamp else space) * u
    p.room(tall + 16 * u)
    p.stack([(above, 8, True, None)])
    y = p.get_y()
    if stamp:
        p.picture(stamp, p.left + p.width * (0.52 if signature else 0.2), y, p.width * 0.48, tall - 0.5, "right" if signature else "center")
    if signature:
        p.picture(signature, p.left, y, p.width * (0.56 if stamp else 0.9), tall - 0.8, "" if stamp or p.align != "R" else "right")
    p.set_draw_color(*p.grey)
    p.set_line_width(0.2)
    p.line(p.left, y + tall, p.left + p.width, y + tall)
    p.set_xy(p.left, y + tall + 1)
    p.stack(below)


def review_section(kinds: str) -> None:
    @section(
        kinds,
        "review",
        "Google review",
        "Rate us on Google",
        has=lambda d, o, p: p.pad.get("review_url"),
        before=4,
        text="Your feedback helps us and other patients. Scan the code with your phone camera, or open:",
    )
    def review(p: Page, d: dict, o: dict, title: str, text: str) -> None:
        """The clinic's Google review link as a QR code to scan and as a link to press."""
        url, u = p.pad["review_url"], p.unit
        size, x = 25 * u, p.left + 32 * u
        wide = p.width - 34 * u
        heights = 9 * u
        p.style(12, True, None, True)
        heights += len(p.lines(wide, title)) * p.style(12, True, None, True)
        for value, bold in ((text, False), (url, True)):
            step = p.style(8.5, bold)
            heights += len(p.lines(wide, value)) * step
        tall = max(28 * u, heights + 3 * u)
        p.room(tall)
        top = p.get_y()
        if p.back == (255, 255, 255):
            p.set_fill_color(*p.tint)
            p.rect(p.left, top, p.width, tall, "F", round_corners=True, corner_radius=3 * u)
        p.image(
            _qr(url), x=p.left + 1.5 * u, y=top + (tall - size) / 2, w=size, h=size, link=url, alt_text="QR code of our Google review page"
        )
        p.set_fill_color(*(STAR if p.sign_colour(BLUE) == BLUE else p.sign_colour(BLUE)))
        for n in range(5):
            p.star(x + (2.3 + n * 5.4) * u, top + 5.4 * u, 2.3 * u)
        p.set_xy(x, top + 9 * u)
        step = p.style(12, True, p.brand, True)
        p.multi_cell(wide, step, title, align="L", new_x="LEFT", new_y="NEXT")
        step = p.style(8.5)
        p.multi_cell(wide, step, text, align="L", new_x="LEFT", new_y="NEXT")
        step = p.style(8.5, True, p.sign_colour(BLUE))
        p.multi_cell(wide, step, url, align="L", link=url, new_x="LMARGIN", new_y="NEXT")
        p.set_xy(p.left, top + tall)


def _qr(url: str) -> io.BytesIO:
    from .engine import qr_png

    return io.BytesIO(qr_png(url))
