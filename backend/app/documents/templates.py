"""The ready-made templates. Each is the standard design with changes, so they all print every section, and take the clinic's logo,
name and colours. A clinic changes a copy; these stay as they are."""

from typing import Callable, Dict, List, Tuple

from .catalog import complete, standard


def _style(d: dict, ids: str, **style) -> None:
    for s in d["sections"]:
        if s["id"] in ids.split():
            s["style"].update(style)


def _opts(d: dict, ids: str, on: bool = True, **opts) -> None:
    for s in d["sections"]:
        if s["id"] in ids.split():
            s["on"] = on
            s["opts"].update({k: v for k, v in opts.items() if k in s["opts"]})


def _classic(d: dict) -> None:
    d["look"].update(heading_font="Lora", body_font="Lora", header="center", headings="line", footer="", size=104)
    d["table"].update(rows="grid", space=1.5)
    _style(d, "summary treatment", before=4)


def _minimal(d: dict) -> None:
    d["look"].update(heading_font="PlusJakartaSans", body_font="PlusJakartaSans", header="left", headings="plain", footer="none")
    d["table"].update(head_color="tint", head_text="brand", rows="lines", space=1.9)
    d["page"].update(side=18)
    if any(s["id"] in ("goals", "people") for s in d["sections"]):
        _style(d, "title", align="left")
    _style(d, "summary goals schedule measures phases clinic_exercises home safety notes treatment appointments remember", before=5)
    _opts(d, "pay_qr")


def _premium(d: dict) -> None:
    d["look"].update(heading_font="Poppins", body_font="Inter", header="band", headings="bar", footer="band")
    d["table"].update(rows="", space=1.7)
    _style(d, "summary schedule safety pay_qr remember", background="tint", radius=3, pad=4, before=4)
    _style(d, "safety", border="left", border_color="accent", radius=0)
    _style(d, "parties", border="left", border_color="accent", pad=3)
    _opts(d, "clinic_exercises home phases", layout="cards", pictures="medium")
    _opts(d, "pay_qr")
    _opts(d, "disclaimer")


def _corporate(d: dict) -> None:
    d["look"].update(heading_font="Inter", body_font="Inter", header="left", headings="fill", footer="contact")
    d["table"].update(rows="grid", space=1.5)
    d["watermark"].update(kind="logo", strength=5)
    _style(d, "facts", border="solid", border_color="tint", pad=2.5)


def _mono(d: dict) -> None:
    d["look"].update(primary="#1A1A1A", secondary="#1A1A1A", accent="#1A1A1A", text="#1A1A1A", header="text", headings="line", footer="")
    d["table"].update(head_color="#FFFFFF", head_text="#1A1A1A", rows="lines", line_color="#8C8C8C")
    _opts(d, "clinic_exercises home", pictures="small")


def _compact(d: dict) -> None:
    d["look"].update(
        heading_font="RobotoCondensed",
        body_font="Inter",
        header="left",
        header_first=True,
        headings="line",
        footer="none",
        size=88,
        logo_size=75,
    )
    d["table"].update(space=0.7)
    d["page"].update(side=10, top=10)
    for s in d["sections"]:
        s["style"]["before"] = min(s["style"]["before"] if s["style"]["before"] is not None else 3, 2)
    _opts(d, "clinic_exercises home", layout="table", pictures="", videos=False, change=False)


TEMPLATES: Dict[str, Tuple[str, str, Callable[[dict], None]]] = {
    "standard": ("Standard", "On your letterpad, or with the clinic's standard letterhead", lambda d: None),
    "classic": ("Professional Classic", "Logo in the middle, book letters and tables with full lines", _classic),
    "minimal": ("Modern Minimal", "Lots of white space and light tables", _minimal),
    "premium": ("Premium Healthcare", "A band in your colour, boxes, and exercises on cards", _premium),
    "corporate": ("Corporate", "Coloured strips, full tables and your logo behind the page", _corporate),
    "mono": ("Simple Black and White", "No colour at all, for any printer", _mono),
    "compact": ("Compact Printer-Friendly", "Small letters and margins, to save paper", _compact),
}


def design(kind: str, template: str) -> dict:
    d = standard(kind)
    TEMPLATES[template][2](d)
    if template != "standard" and kind == "invoice":  # terms on the left, signature on the right: often saves a page
        _style(d, "terms", width=56)
        _style(d, "sign", place="beside", width=40)
    return complete(kind, d)


def listing(kind: str) -> List[dict]:
    return [{"id": key, "name": name, "about": about, "design": design(kind, key)} for key, (name, about, _) in TEMPLATES.items()]
