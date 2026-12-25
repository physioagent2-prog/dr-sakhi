"""The page every PDF of the clinic is made with (fpdf2, free). It takes a design (model.py) and the clinic's letterhead (`pad`,
letterhead.py) and gives the sections helpers for text, facts, tables and boxes. Fonts are embedded, so the rupee sign and Hindi,
Marathi or Gujarati text print correctly on any device."""

import io
import math
import re
from contextlib import contextmanager
from pathlib import Path
from typing import Callable, List, Optional, Sequence, Tuple

import segno
from fpdf import FPDF

from . import header, words

FONTS = Path(__file__).parent / "fonts"
BRAND, INK, GREY, LINE, TINT = (16, 63, 99), (14, 35, 56), (91, 111, 130), (214, 225, 235), (238, 248, 253)
OK, WARN, BAD, STAR, BLUE, WHITE = (19, 128, 61), (166, 90, 0), (190, 50, 40), (245, 176, 20), (26, 95, 180), (255, 255, 255)
SCRIPTS = (("NotoSansDevanagari", re.compile("[\u0900-\u097f]")), ("NotoSansGujarati", re.compile("[\u0a80-\u0aff]")))
QUALITY = {"standard": 3.0, "print": 0, "email": 1.4}  # picture dots per 1/72 inch; 0 = as uploaded
GAP = 4.0  # between sections that stand side by side, mm
SMALLEST = 5.0  # pt

Colour = Tuple[int, int, int]


# ---------- colours ----------


def rgb(value: str) -> Optional[Colour]:
    return (int(value[1:3], 16), int(value[3:5], 16), int(value[5:7], 16)) if value else None


def named(value: str, theme: dict) -> Optional[Colour]:
    """A colour of a design: #RRGGBB, or the name of one of the clinic's colours, which then follows its logo."""
    return theme.get(value) or rgb(value) if value else None


def mix(a: Colour, b: Colour, part: float) -> Colour:
    return tuple(round(x + (y - x) * part) for x, y in zip(a, b, strict=True))  # type: ignore[return-value]


def contrast(a: Colour, b: Colour) -> float:
    def light(c: Colour) -> float:
        v = [x / 255 / 12.92 if x / 255 <= 0.03928 else ((x / 255 + 0.055) / 1.055) ** 2.4 for x in c]
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]

    x, y = light(a), light(b)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)


def readable(text: Colour, back: Colour, need: float = 3.0) -> Colour:
    """`text`, or black or white when it can't be read on `back`."""
    if contrast(text, back) >= need:
        return text
    return WHITE if contrast(WHITE, back) > contrast(INK, back) else INK


# ---------- small things ----------


def qr_png(value: str, scale: int = 8) -> bytes:
    out = io.BytesIO()
    segno.make(value, error="m", micro=False).save(out, kind="png", scale=scale, border=4)
    return out.getvalue()


def all_text(value) -> str:
    if isinstance(value, dict):
        return " ".join(all_text(v) for v in value.values())
    if isinstance(value, (list, tuple)):
        return " ".join(all_text(v) for v in value)
    return value if isinstance(value, str) else ""


def as_lines(v) -> List[str]:
    if isinstance(v, list):
        return [str(x) for x in v if str(x).strip()]
    return [x for x in str(v or "").split("\n") if x.strip()]


class Page(FPDF):
    def __init__(
        self,
        design: dict,
        pad: Optional[dict],
        title: str,
        text: str,
        footer: str = "",
        stamp: str = "",
        headings: str = "line",
        dates: str = "long",
        sample: bool = False,
        values: Optional[dict] = None,
    ):
        page, look = design["page"], design["look"]
        super().__init__(format=page["size"].lower(), orientation="landscape" if page["landscape"] else "portrait", unit="mm")
        self.design, self.pad, self.stamp, self.sample, self.footer_line = design, pad or {}, stamp, sample, footer
        self.values = values or {}
        self.language, self.dates = design["language"], design["dates"] or dates
        brand = self.pad.get("branding") or {}
        self._colours(look, brand, self.pad.get("colours") or {})
        self.heading_font = look["heading_font"] or brand.get("heading_font") or "Inter"
        self.body_font = look["body_font"] or brand.get("body_font") or "Inter"
        self.headings = look["headings"] or headings
        self.unit = min(1.0, min(self.w, self.h) / 210)  # A5 is smaller: so are its letters and boxes
        self.zoom = look["size"] / 100 * (0.86 if page["size"] == "A5" else 1)
        self.heading_zoom, self.spacing = look["heading_size"] / 100, look["line"] / 100

        self.head = "none" if pad is None else header.style(design, self.pad)
        self.foot = "" if self.head == "letterpad" else look["footer"] if look["footer"] is not None else brand.get("footer") or ""
        self.left, self.width = page["side"], self.w - 2 * page["side"]
        self.top = page["top"]
        self.set_title(title)
        self.set_creator(self.pad.get("clinic") or "")
        self.set_margins(self.left, page["top"], page["side"])
        self.set_auto_page_break(True, max(page["bottom"] or 0, header.bottom(self)))
        self.set_oversized(QUALITY[page["quality"]])

        self._loaded: set = set()
        text += all_text(self.pad) + words.sample(self.language) + all_text([s["text"] + s["title"] for s in design["sections"]])
        extra = [name for name, chars in SCRIPTS if chars.search(text + look["footer_text"] + design["watermark"]["text"])]
        for name in ["Inter", *extra]:
            self._load(name)
        self._fallback = ["Inter", *extra]
        self.set_fallback_fonts(self._fallback)
        if extra:
            self.set_text_shaping(True)  # joins Hindi, Marathi and Gujarati letters properly
        self.boxes: List[dict] = []
        self._body: dict = {}  # page -> where its content starts in the page stream, after the header
        self._inside = 0.0  # space to keep at the top of a page inside a box that goes on there
        self.alias_nb_pages()
        self._plain()
        self.add_page()

    def _colours(self, look: dict, brand: dict, logo: dict) -> None:
        primary = rgb(look["primary"] or brand.get("primary") or "")
        self.theme = {
            "brand": primary or logo.get("dark", BRAND),
            "tint": mix(primary, WHITE, 0.93) if primary else logo.get("tint", TINT),
            "sky": rgb(look["secondary"] or brand.get("secondary") or "")
            or (mix(primary, WHITE, 0.25) if primary else logo.get("sky", header.SKY)),
            "accent": rgb(look["accent"] or brand.get("accent") or "") or primary or logo.get("accent", header.BLUE),
            "rule": primary or logo.get("dark", header.NAVY),
            "ink": rgb(look["text"]) or INK,
        }
        self.theme["grey"] = mix(self.theme["ink"], WHITE, 0.3) if look["text"] else GREY

    def set_oversized(self, dots: float) -> None:
        if dots:
            self.oversized_images, self.oversized_images_ratio = "DOWNSCALE", dots

    # ---------- the look of the section being printed ----------

    def _plain(self, style: Optional[dict] = None) -> None:
        """Letters and colours for a section with this style; without one, those of the document."""
        s, t = style or {}, self.theme
        back = named(s.get("background") or "", t) or WHITE
        self.ink = readable(named(s.get("color") or "", t) or t["ink"], back)
        self.grey = readable(mix(self.ink, back, 0.3) if s.get("color") or back != WHITE else t["grey"], back)
        self.brand = readable(named(s.get("heading_color") or "", t) or t["brand"], back)
        self.back, self.tint = back, mix(back, t["brand"], 0.07) if back != WHITE else t["tint"]
        self.stripe = mix(self.tint, back, 0.5)  # every second row of a table
        self.rule = mix(back, self.ink, 0.16) if back != WHITE else LINE
        self.face, self.heading_face = s.get("font") or self.body_font, s.get("font") or self.heading_font
        self.scale = self.zoom * (s.get("size") or 100) / 100
        self.heading_scale = self.zoom * self.heading_zoom * (s.get("heading_size") or 100) / 100
        self.leading = self.spacing * (s.get("line") or 100) / 100
        self.all_bold, self.align = s.get("bold"), {"center": "C", "right": "R", "left": "L"}.get(s.get("align") or "", "")

    @contextmanager
    def _aside(self):
        """For the header and the footer, which come in the middle of a section when it runs over the page."""
        names = (
            "ink",
            "grey",
            "brand",
            "back",
            "tint",
            "stripe",
            "rule",
            "face",
            "heading_face",
            "scale",
            "heading_scale",
            "leading",
            "all_bold",
            "align",
        )
        kept = {n: getattr(self, n) for n in names}
        self._plain()
        self.scale = self.heading_scale = self.unit
        yield
        self.__dict__.update(kept)

    def sign_colour(self, color: Colour) -> Colour:
        """Red, orange, green, the stars: grey in a design without colours, so that it prints well in black and white."""
        plain = max(self.theme["brand"]) - min(self.theme["brand"]) < 12
        return readable(self.ink if plain else color, self.back)

    def _load(self, name: str) -> None:
        if name not in self._loaded:
            self._loaded.add(name)
            self.add_font(name, "", FONTS / f"{name}-Regular.ttf")
            self.add_font(name, "B", FONTS / f"{name}-Bold.ttf")

    def t(self, text: str) -> str:
        """The document's own words in its language."""
        return words.say(text, self.language)

    def day(self, value: Optional[str], empty: str = "") -> str:
        return words.day(value, self.dates, self.language) if value else empty

    def clock(self, value: Optional[str]) -> str:
        return words.clock(value, self.design["times"]) if value else ""

    # ---------- header, footer, page breaks ----------

    def header(self) -> None:
        with self._aside():
            top = self.design["page"]["top"]
            if self.page == 1 or not self.design["look"]["header_first"]:
                top = header.draw(self)
            header.watermark(self)
            if self.sample:
                self.style(6.5, True, readable(self.grey, self.theme["brand"] if self.head == "band" else WHITE))
                self.set_xy(self.w - 40, 1.2)
                self.cell(38, 3, "SAMPLE", align="R")
            self.top = top
        self._body[self.page] = len(self.pages[self.page].contents)
        self.set_xy(self.l_margin, self.top + self._inside)

    def footer(self) -> None:
        with self._aside():
            header.foot(self)

    def at_top(self) -> bool:
        return self.get_y() <= self.top + self._inside + 0.01

    def room(self, height: float) -> bool:
        """Starts a new page when `height` doesn't fit. True if it did."""
        if self.get_y() + height > self.page_break_trigger and not self.at_top():
            self.add_page()
            return True
        return False

    def _mark(self) -> dict:
        page = self.pages[self.page]
        return {
            "page": self.page,
            "length": len(page.contents),
            "annots": len(page.annots or []),
            "texts": len(page._text_substitution_fragments),
            "state": self._get_current_graphics_state(),
            "x": self.x,
            "y": self.y,
            "boxes": len(self.boxes),
            "top": self.top,
        }

    def _rewind(self, m: dict) -> None:
        """Takes back everything printed since `_mark()`."""
        for n in [n for n in self.pages if n > m["page"]]:
            del self.pages[n]
            self._body.pop(n, None)
        page = self.pages[m["page"]]
        self.page = m["page"]
        del page.contents[m["length"] :]
        if page.annots:
            del page.annots[m["annots"] :]
        del page._text_substitution_fragments[m["texts"] :]
        self._pop_local_stack()
        self._push_local_stack(m["state"].copy())
        self.x, self.y, self.top = m["x"], m["y"], m["top"]
        del self.boxes[m["boxes"] :]

    # ---------- sections ----------

    def flow(self, items: Sequence[Tuple[dict, Optional[Callable[[], None]]]]) -> None:
        """`items` = (section, what draws it, or None when it has nothing to print). Sections stand below each other, or side by
        side as their `place` says."""
        rows: List[list] = []
        for section, draw in items:
            place = section["style"]["place"] if rows and not section["new_page"] else "row"
            if place == "beside":
                rows[-1].append([(section, draw)])
            elif place == "under":
                rows[-1][-1].append((section, draw))
            else:
                rows.append([[(section, draw)]])
        ready: list = []
        for row in rows:
            shown = [c for c in ([(s, draw) for s, draw in column if draw] for column in row) if c]
            if shown:
                ready.append((shown, len(row) > 1))
        before: List[dict] = []
        for n, (columns, shared) in enumerate(ready):
            before.append(self._mark())
            fresh = self.at_top()
            self._row(columns, shared)
            lonely = n == len(ready) - 1 and n and self.page == before[n]["page"] + 1 and not fresh
            if lonely and before[n - 1]["page"] == before[n]["page"] and before[n - 1]["y"] > before[n - 1]["top"] + 60:
                # the last section would stand alone on a page: it takes the one before it along
                self._rewind(before[n - 1])
                self.add_page()
                self._row(*ready[n - 1])
                self._row(columns, shared)

    def _row(self, columns: list, shared: bool) -> None:
        full_left, full = self.design["page"]["side"], self.w - 2 * self.design["page"]["side"]
        if columns[0][0][0]["new_page"] and not self.at_top():
            self.add_page()
        if len(columns) == 1:
            for section, draw in columns[0]:
                self._box(section, draw, full_left, full, alone=shared)
            return
        wide = [c[0][0]["style"]["width"] or 0 for c in columns]
        rest = max(100 - sum(wide), 20 * wide.count(0)) / max(wide.count(0), 1)
        wide = [w or rest for w in wide]
        scale = (full - GAP * self.unit * (len(columns) - 1)) / max(sum(wide), 92)
        for attempt in range(2):
            start, y, page, bottom, left, fits = self._mark(), self.get_y(), self.page, self.get_y(), full_left, True
            for column, w in zip(columns, wide, strict=True):
                self.set_y(y)
                for section, draw in column:
                    self._box(section, draw, left, w * scale, inner=True)
                left += w * scale + GAP * self.unit
                fits = fits and self.page == page
                if not fits:
                    break
                bottom = max(bottom, self.get_y())
            if fits:
                self.set_y(bottom)
                return
            top = start["y"] <= start["top"] + 0.01
            self._rewind(start)
            if top or attempt:
                break
            self.add_page()
        for column in columns:  # too long to stand side by side: one below the other
            for section, draw in column:
                self._box(section, draw, full_left, full)

    def _box(self, section: dict, draw: Callable[[], None], left: float, width: float, inner: bool = False, alone: bool = False) -> None:
        s, u = section["style"], self.unit
        if not inner and s["width"] and s["width"] < 100:
            narrow = width * s["width"] / 100
            side = s["side"] or ("right" if alone and s["place"] == "beside" else "")  # its neighbour has nothing to print
            left += {"center": (width - narrow) / 2, "right": width - narrow}.get(side, 0)
            width = narrow
        inset = min((s["inset"] or 0) * u, width / 4)
        left, width = left + inset, width - 2 * inset
        if not self.at_top():
            self.set_y(min(self.get_y() + (s["before"] if s["before"] is not None else 3) * u, self.page_break_trigger))
        keep = self.design["page"]["keep"] and not inner
        for attempt in range(2):
            start = self._mark()
            fresh = self.at_top()
            self._fill(section, draw, left, width)
            if not keep or self.page == start["page"] or fresh or attempt:
                break
            pages = self.page - start["page"]
            self._rewind(start)
            if pages > 1:
                keep = False
            else:
                self.add_page()
        self.set_y(self.get_y() + (s["after"] or 0) * u)

    def _fill(self, section: dict, draw: Callable[[], None], left: float, width: float) -> None:
        s, u = section["style"], self.unit
        framed = bool(s["background"]) or s["border"] not in ("", "none")
        pad = (s["pad"] if s["pad"] is not None else 3 if framed else 0) * u
        kept, page, y = (self.left, self.width, self.l_margin, self.r_margin), self.page, self.get_y()
        if framed and y + 2 * pad + 8 > self.page_break_trigger and not self.at_top():
            self.add_page()
            page, y = self.page, self.get_y()
        at = len(self.pages[page].contents)
        self.left, self.width, self._inside = left + pad, width - 2 * pad, pad
        self.l_margin, self.r_margin = self.left, self.w - self.left - self.width
        self._plain(s)
        self.set_xy(self.left, y + pad)
        try:
            draw()
        finally:
            self.left, self.width, self.l_margin, self.r_margin = kept
            self._inside = 0.0
        end = self.get_y() + pad
        if s["height"] and self.page == page:
            end = max(end, min(y + s["height"] * u, self.page_break_trigger))
        last = self.page
        for n in range(page, last + 1):
            top = y if n == page else self.top
            bottom = end if n == last else self.page_break_trigger
            if framed:
                self._frame(s, n, at if n == page else self._body[n], left, top, width, bottom - top)
            self.boxes.append(
                {
                    "id": section["id"],
                    "page": n,
                    "x": left / self.w,
                    "y": top / self.h,
                    "w": width / self.w,
                    "h": max(bottom - top, 1) / self.h,
                }
            )
        self._plain()
        self.set_xy(self.l_margin, end)

    def _frame(self, s: dict, page: int, at: int, x: float, y: float, w: float, h: float) -> None:
        """Background and border, put into the page before the text that stands on them."""
        now, self.page = self.page, page
        contents = self.pages[page].contents
        length = len(contents)
        round_ = min((s["radius"] or 0) * self.unit, w / 2, h / 2)
        with self.local_context():
            corners = {"round_corners": True, "corner_radius": round_} if round_ else {}
            if s["background"]:
                self.set_fill_color(*self.back)
                self.rect(x, y, w, h, "F", **corners)
            if s["border"] not in ("", "none"):
                self.set_draw_color(*(named(s["border_color"], self.theme) or self.brand))
                self.set_line_width(s["border_width"] or (0.8 if s["border"] == "left" else 0.3))
                if s["border"] == "dashed":
                    self.set_dash_pattern(2, 1.2)
                elif s["border"] == "dotted":
                    self.set_dash_pattern(0.4, 0.9)
                if s["border"] == "top":
                    self.line(x, y, x + w, y)
                elif s["border"] == "bottom":
                    self.line(x, y + h, x + w, y + h)
                elif s["border"] == "left":
                    self.line(x, y, x, y + h)
                else:
                    self.rect(x, y, w, h, "D", **corners)
        drawn = bytes(contents[length:])
        del contents[length:]
        contents[at:at] = drawn
        for n, place in list(self._body.items()):
            if n == page and place > at:
                self._body[n] = place + len(drawn)
        self.page = now

    # ---------- text ----------

    def style(self, size: float, bold: bool = False, color: Optional[Sequence[int]] = None, heading: bool = False) -> float:
        """Sets font, size (before the design's scale) and colour. Gives the height of a line in mm."""
        face = self.heading_face if heading else self.face
        self._load(face)
        real = max(size * (self.heading_scale if heading else self.scale), SMALLEST)
        self.set_font(face, "B" if bold or self.all_bold else "", real)
        self.set_text_color(*(color or self.ink))
        return real * 0.5 * self.leading

    def lines(self, width: float, text: str) -> List[str]:
        return self.multi_cell(width, 1, text, dry_run=True, output="LINES", align="L") if text else []

    def fit(
        self, text: str, width: float, size: float, bold: bool = False, color: Optional[Sequence[int]] = None, heading: bool = False
    ) -> float:
        """Like `style`, but smaller when the one line of text is too wide."""
        height = self.style(size, bold, color, heading)
        wide = self.get_string_width(text)
        if wide > width:
            self.set_font_size(max(self.font_size_pt * width / wide * 0.98, 4))
        return height

    def text_block(
        self,
        text: str,
        size: float = 8.8,
        color: Optional[Sequence[int]] = None,
        indent: float = 0,
        bold: bool = False,
        gap: float = 0.6,
        align: str = "",
    ) -> None:
        if text:
            height = self.style(size, bold, color)
            self.set_x(self.left + indent)
            self.multi_cell(self.width - indent, height, text, align=align or self.align or "L", new_x="LMARGIN", new_y="NEXT")
            self.ln(gap)

    def stack(
        self,
        rows: Sequence[Tuple[str, float, bool, Optional[Sequence[int]]]],
        left: Optional[float] = None,
        width: Optional[float] = None,
        align: str = "",
    ) -> float:
        """Lines below each other (text, size, bold, colour); empty ones are left out. Gives the y below them."""
        left, width = self.left if left is None else left, self.width if width is None else width
        for text, size, bold, color in rows:
            if text:
                height = self.style(size, bold, color)
                self.set_x(left)
                self.multi_cell(width, height, text, align=align or self.align or "L", new_x="LEFT", new_y="NEXT")
                self.set_y(self.get_y() + 0.5 * self.unit)
        return self.get_y()

    def heading(self, text: str, after: float = 0) -> None:
        """The title of a section, with room for at least a few lines below it."""
        if not text:
            return
        kind, small = self.headings, self.headings == "caps"
        self.room((16 if small else 20) * self.unit + after)
        height = self.style(7.5 if small else 11, True, self.brand, heading=True)
        text, y = text.upper() if small else text, self.get_y()
        if kind == "fill":
            self.set_fill_color(*self.tint)
            self.set_xy(self.left, y)
            shown = self.lines(self.width - 6, text)
            self.rect(self.left, y, self.width, len(shown) * height + 2.4, "F", round_corners=True, corner_radius=1.2)
            self.set_xy(self.left + 3, y + 1.2)
            self.multi_cell(self.width - 6, height, text, align=self.align or "L", new_x="LMARGIN", new_y="NEXT")
            self.ln(2.6)
        elif kind == "bar":
            self.set_xy(self.left + 3.5, y)
            self.multi_cell(self.width - 3.5, height, text, align=self.align or "L", new_x="LMARGIN", new_y="NEXT")
            self.set_fill_color(*self.brand)
            self.rect(self.left, y + 0.4, 1.4, self.get_y() - y - 0.8, "F")
            self.ln(1.6)
        else:
            self.set_x(self.left)
            self.multi_cell(self.width, height + (0.9 if small else 0.4), text, align=self.align or "L", new_x="LMARGIN", new_y="NEXT")
            if kind == "line":
                self.set_draw_color(*self.rule)
                self.set_line_width(0.2)
                self.line(self.left, self.get_y(), self.left + self.width, self.get_y())
                self.ln(1.8)
            elif kind == "plain":
                self.ln(1)

    def sub(self, text: str) -> None:
        self.room(12 * self.unit)
        height = self.style(9, True)
        self.multi_cell(self.width, height * 1.1, text, align=self.align or "L", new_x="LMARGIN", new_y="NEXT")

    def bullets(self, items, size: float = 8.8) -> None:
        for item in as_lines(items):
            height = self.style(size)
            self.room(height)
            y = self.get_y()
            self.set_fill_color(*self.brand)
            self.ellipse(self.left + 1.5, y + height * 0.38, 1.1, 1.1, "F")
            self.set_xy(self.left + 5, y)
            self.multi_cell(self.width - 5, height, item, align="L", new_x="LMARGIN", new_y="NEXT")
            self.ln(0.5)

    def facts(self, rows: Sequence[tuple], columns: int = 2) -> None:
        """Label and value pairs in columns; empty ones are left out."""
        rows = [(self.t(k), str(v)) for k, v in rows if v not in (None, "", 0)]
        if not rows:
            return
        columns = max(1, min(columns, int(self.width // (52 * self.unit))))
        width = self.width / columns
        self.style(8)
        label = min(max(32 * self.unit * self.scale, max(self.get_string_width(k) for k, _ in rows) + 3), width * 0.5)
        for i in range(0, len(rows), columns):
            self.room(6)
            top = bottom = self.get_y()
            for j, (name, value) in enumerate(rows[i : i + columns]):
                x = self.left + j * width
                height = self.style(8, False, self.grey)
                self.set_xy(x, top)
                self.multi_cell(label, height * 1.2, name, align="L", new_x="LMARGIN", new_y="NEXT")
                bottom = max(bottom, self.get_y())
                height = self.style(8.8, True)
                self.set_xy(x + label, top)
                self.multi_cell(width - label - 2, height * 1.09, value, align="L", new_x="LMARGIN", new_y="NEXT")
                bottom = max(bottom, self.get_y())
            self.set_xy(self.left, bottom + 0.4)

    def card(self, draw: Callable[[], None], framed: bool = True) -> None:
        """One of several things in a section (an exercise, a phase), kept on one page when it fits there."""
        inside = 3 * self.unit if framed else 0
        for attempt in range(2):
            start, fresh = self._mark(), self.at_top()
            top, left, width = self.get_y(), self.left, self.width
            self.left, self.width = left + inside, width - 2 * inside
            self.l_margin, self.r_margin = self.left, self.w - self.left - self.width
            self.set_xy(self.left, top + inside * 0.7)
            draw()
            self.left, self.width = left, width
            self.l_margin, self.r_margin = left, self.w - left - width
            whole = self.page == start["page"]
            if whole or fresh or attempt or self.page - start["page"] > 1:
                break
            self._rewind(start)
            self.add_page()
        bottom = self.get_y() + inside * 0.5
        if framed and whole:
            self.set_draw_color(*self.rule)
            self.set_line_width(0.25)
            self.rect(left, top, width, bottom - top, round_corners=True, corner_radius=2 * self.unit)
        self.set_xy(left, bottom + (2.2 if framed else 1.5) * self.unit)

    def pairs(self, rows: Sequence[Tuple[str, str]]) -> None:
        """Label on the left and value on the right of the box, one below the other."""
        rows = [(self.t(k), str(v)) for k, v in rows if v]
        for name, value in rows:
            y, height = self.get_y(), self.style(8, False, self.grey) * 1.2
            wide = min(self.get_string_width(name) + 3, self.width * 0.6)
            self.set_xy(self.left, y)
            self.cell(wide, height, name)
            self.style(8, True)
            self.multi_cell(self.width - wide, height, value, align="R", new_x="LMARGIN", new_y="NEXT")

    # ---------- tables ----------

    def table(
        self, head: Sequence[str], widths: Sequence[float], rows: Sequence[Sequence[str]], left: Sequence[int], size: float = 7.8
    ) -> None:
        """Rows never split across pages, and the heading repeats. A second line after \\n is printed small and grey. `left` =
        the columns with words; the others are numbers, on the right and never broken."""
        d = self.design["table"]
        size *= d["size"] / 100
        head = [self.t(h) for h in head]
        fill = named(d["head_color"], self.theme) or self.theme["brand"]
        on_head, rule = readable(named(d["head_text"], self.theme) or WHITE, fill), named(d["line_color"], self.theme) or self.rule
        gap, inside = d["space"] * self.unit, 1.0 if d["rows"] == "grid" else 0.75
        widths = self._columns(head, widths, rows, left, size, inside)
        across = sum(widths)

        def heading() -> None:
            height = self.style(min(size, 7.2 * d["size"] / 100), True, on_head)
            cells = [self.lines(w - 2 * inside, text) for text, w in zip(head, widths, strict=True)]
            tall, top, x = max(len(c) for c in cells) * height + 3.4 * self.unit, self.get_y(), self.left
            self.set_fill_color(*fill)
            self.rect(self.left, top, across, tall, "F")
            for i, (cell, w) in enumerate(zip(cells, widths, strict=True)):
                y = top + (tall - len(cell) * height) / 2
                for text in cell:
                    self.set_xy(x + inside, y)
                    self.cell(w - 2 * inside, height, text, align="L" if i in left else "R")
                    y += height
                x += w
            self.set_xy(self.left, top + tall)

        self.c_margin, margin = 0, self.c_margin
        self.room(24 * self.unit)
        heading()
        self.set_line_width(0.2)
        for n, row in enumerate(rows):
            cells = []
            for i, text in enumerate(row):
                main, _, small = text.partition("\n")
                step = self.style(size)
                big = self.lines(widths[i] - 2 * inside, main) if i in left else [main]
                small_step = self.style(size - 1.3)
                cells.append((big, self.lines(widths[i] - 2 * inside, small) if i in left else [small] if small else []))
            height = max(len(a) * step + len(b) * small_step for a, b in cells) + 2 * gap
            if self.room(height):
                heading()
            top = self.get_y()
            if n % 2 and d["rows"] == "":
                self.set_fill_color(*self.stripe)
                self.rect(self.left, top, across, height, "F")
            x = self.left
            for i, (big, small) in enumerate(cells):
                y = top + gap
                for text, minor in [(t, False) for t in big] + [(t, True) for t in small]:
                    h = self.style(size - 1.3 if minor else size, False, self.grey if minor else None)
                    self.set_xy(x + inside, y)
                    self.cell(widths[i] - 2 * inside, h, text, align="L" if i in left else "R")
                    y += h
                x += widths[i]
            self.set_draw_color(*rule)
            if d["rows"] == "grid":
                x = self.left
                for w in widths:
                    self.rect(x, top, w, height)
                    x += w
            elif d["rows"] != "plain":
                self.line(self.left, top + height, self.left + across, top + height)
            self.set_xy(self.left, top + height)
        self.c_margin = margin

    def _columns(self, head, widths, rows, left, size, inside) -> List[float]:
        """The given widths as parts of this box. A column of numbers gets at least what its longest number needs."""
        total = sum(widths)
        out = [w * self.width / total for w in widths]
        need = [0.0] * len(out)
        for i in range(len(out)):
            if i not in left:
                self.style(size)
                need[i] = max([self.get_string_width(r[i].partition("\n")[0]) for r in rows] or [0]) + 2 * inside + 0.6
            self.style(min(size, 7.2), True)
            longest = max((self.get_string_width(w) for w in head[i].split()), default=0) + 2 * inside + 0.6
            need[i] = min(max(need[i], longest), self.width * 0.5)
        short = sum(max(n - w, 0) for n, w in zip(need, out, strict=True))
        spare = sum(max(w - n, 0) for n, w in zip(need, out, strict=True))
        if short:
            part = min(short / spare, 1) if spare else 0
            out = [n if w < n else w - (w - n) * part for n, w in zip(need, out, strict=True)]
            out = [w * self.width / sum(out) for w in out]
        return out

    # ---------- pictures and signs ----------

    def picture(self, data: bytes, x: float, y: float, w: float, h: float, side: str = "") -> Tuple[float, float]:
        """Fits a picture into a box, in its own proportions. Gives its size."""
        from PIL import Image

        with Image.open(io.BytesIO(data)) as p:
            scale = min(w / p.width, h / p.height)
            pw, ph = p.width * scale, p.height * scale
        x += {"right": w - pw, "center": (w - pw) / 2}.get(side, 0)
        self.image(io.BytesIO(data), x=x, y=y + (h - ph) / 2, w=pw, h=ph)
        return pw, ph

    def qr(self, value: str, x: float, y: float, size: float, link: str = "", alt: str = "") -> None:
        self.image(io.BytesIO(qr_png(value)), x=x, y=y, w=size, h=size, link=link, alt_text=alt)

    def star(self, x: float, y: float, r: float) -> None:
        points = [
            (
                x + math.sin(math.pi * i / 5) * (r if i % 2 == 0 else r * 0.42),
                y - math.cos(math.pi * i / 5) * (r if i % 2 == 0 else r * 0.42),
            )
            for i in range(10)
        ]
        self.polygon(points, style="F")

    def pill(self, text: str, color: Sequence[int], side: str = "R") -> None:
        height = self.style(8, True, WHITE) + 2
        w, y = self.get_string_width(text) + 7, self.get_y() + 1
        x = self.left + {"R": self.width - w, "C": (self.width - w) / 2}.get(side, 0)
        self.set_fill_color(*self.sign_colour(color))
        self.rect(x, y, w, height, "F", round_corners=True, corner_radius=height / 2)
        self.set_xy(x, y)
        self.cell(w, height, text, align="C")
        self.set_xy(self.left, y + height)
