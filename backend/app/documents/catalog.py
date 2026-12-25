"""The documents of the clinic and their sections: what each is called, what it can show, and which are always printed. The
designer page is made from this list, so a new section or a new document only has to be added here (`@section`)."""

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from . import fields
from .engine import Page, all_text
from .model import CUSTOM, MAX_CUSTOM, Design


@dataclass
class Option:
    """Something a section can show in different ways. `choices` empty = a switch."""

    id: str
    label: str
    default: Any = True
    choices: Tuple[Tuple[str, str], ...] = ()


@dataclass
class Section:
    id: str
    name: str  # in the designer
    title: str  # printed, in the document's language; "" = no heading
    draw: Callable[[Page, dict, dict, str, str], None]
    has: Callable[[dict, dict, Page], Any]  # whether there is something to print
    options: Tuple[Option, ...] = ()
    why: str = ""  # why it can't be hidden; "" = it can
    on: bool = True
    style: dict = field(default_factory=dict)
    text: str = ""  # words of the section that can be changed
    headed: bool = True  # the title can be changed


@dataclass
class Kind:
    id: str
    name: str
    headings: str
    dates: str
    sections: Dict[str, Section] = field(default_factory=dict)


KINDS: Dict[str, Kind] = {
    k.id: k
    for k in (
        Kind("treatment", "Treatment plan", "line", "long"),
        Kind("appointment", "Appointment plan", "line", "long"),
        Kind("invoice", "Invoice", "caps", "short"),
        Kind("receipt", "Payment receipt", "caps", "short"),
    )
}


def section(
    kinds: str,
    id: str,
    name: str,
    title: str = "",
    *,
    has: Callable = lambda d, o, p: True,
    options: Sequence[Option] = (),
    why: str = "",
    on: bool = True,
    text: str = "",
    headed: bool = True,
    **style,
):
    """Adds what the function below draws to these documents, in the order of the file."""

    def add(draw: Callable) -> Callable:
        for kind in kinds.split():
            KINDS[kind].sections[id] = Section(id, name, title, draw, has, tuple(options), why, on, style, text, headed)
        return draw

    return add


def _ready() -> None:
    """The sections add themselves to KINDS when these files are read."""
    from . import bills, plans  # noqa: F401


# ---------- designs ----------


def standard(kind: str) -> dict:
    """The design of a document until the clinic makes its own."""
    _ready()
    return Design(
        sections=[
            {"id": s.id, "on": s.on, "text": s.text, "opts": {o.id: o.default for o in s.options}, "style": s.style}
            for s in KINDS[kind].sections.values()
        ]
    ).model_dump()


class BadDesign(ValueError):
    pass


def complete(kind: str, design: dict, strict: bool = False) -> dict:
    """The design with every section this document has: required ones on, unknown ones and options left out. `strict` (saving)
    says what is wrong instead of leaving it out."""
    _ready()
    known, out, seen = KINDS[kind].sections, [], set()
    design = Design.model_validate(design).model_dump()
    custom = [s for s in design["sections"] if CUSTOM.match(s["id"])]
    if strict and len(custom) > MAX_CUSTOM:
        raise BadDesign(f"A document can have up to {MAX_CUSTOM} sections of your own text.")
    for s in design["sections"]:
        if s["id"] in seen or (s["id"] not in known and not CUSTOM.match(s["id"])):
            if strict:
                raise BadDesign("This design has a section twice, or one that this document doesn't have. Please reload the page.")
            continue
        seen.add(s["id"])
        spec = known.get(s["id"])
        if spec is None:
            s["opts"] = {}
        else:
            s["on"], s["when"] = s["on"] or bool(spec.why), ""
            s["opts"] = {o.id: _option(o, s["opts"].get(o.id, o.default)) for o in spec.options}
        if strict:
            check_fields(kind, f"{s['title']} {s['text']} {{{{{s['when']}}}}}" if s["when"] else f"{s['title']} {s['text']}")
        out.append(s)
    if strict:
        check_fields(kind, design["look"]["footer_text"] + " " + design["watermark"]["text"])
    order = list(known)
    for s in standard(kind)["sections"]:
        if s["id"] not in seen:  # added to the app after this design was saved: next to its usual neighbour
            s["on"] = bool(known[s["id"]].why)
            before = order[: order.index(s["id"])]
            at = max((n + 1 for n, x in enumerate(out) if x["id"] in before), default=0)
            out.insert(at, {**s, "style": {**s["style"], "place": "row" if s["style"]["place"] else ""}})
    return {**design, "sections": out}


def _option(o: Option, value: Any) -> Any:
    allowed = [c for c, _ in o.choices] if o.choices else [True, False]
    return value if any(value is a or (value == a and isinstance(a, str)) for a in allowed) else o.default


def check_fields(kind: str, text: str) -> None:
    for name in re.findall(r"\{\{(.*?)\}\}", text, re.S):
        if fields.clean(name) not in fields.NAMES[kind]:
            raise BadDesign(f"There is no placeholder {{{{{name.strip()[:40]}}}}} in this document. Choose one from the list.")


# ---------- printing ----------


def make(
    kind: str,
    d: dict,
    pad: Optional[dict],
    title: str,
    footer: str = "",
    stamp: str = "",
    sample: bool = False,
    override: Optional[Dict[str, Section]] = None,
    only: Optional[Callable[[List[dict]], List[dict]]] = None,
) -> Page:
    """Prints the records `d` in the clinic's design for this document (`pad["design"]`), or in the standard one. `override` and
    `only` make a document that borrows the design of another (a credit note has that of the invoice)."""
    _ready()
    spec = KINDS[kind]
    design = complete(kind, (pad or {}).get("design") or standard(kind))
    values = fields.values(kind, d, pad or {}, design)
    p = Page(design, pad, title, all_text(d), footer, stamp, spec.headings, spec.dates, sample, values)
    items = []
    for s in only(design["sections"]) if only else design["sections"]:
        what = (override or {}).get(s["id"]) or spec.sections.get(s["id"])
        items.append((s, _drawing(p, d, s, what)))
    p.flow(items)
    return p


def _drawing(p: Page, d: dict, s: dict, what: Optional[Section]) -> Optional[Callable[[], None]]:
    """None when there is nothing to print: the section then takes no room."""
    if not s["on"]:
        return None
    if what is None:
        text = fields.fill(s["text"], p.values)
        if (s["when"] and not p.values.get(s["when"])) or not (text.strip() or s["title"].strip()):
            return None

        def own() -> None:
            p.heading(fields.fill(s["title"], p.values))
            p.text_block(text)

        return own
    if not what.has(d, s["opts"], p):
        return None
    title = fields.fill(s["title"], p.values) if s["title"] and what.headed else p.t(what.title) if what.title else ""
    text = fields.fill(s["text"], p.values) if s["text"] != what.text else p.t(what.text) if what.text else ""
    return lambda: what.draw(p, d, s["opts"], title, text)
