"""PDF and Invoice Design: how the clinic's documents look (backend/app/documents). Everyone in the clinic prints with these designs
and can look at them; the owner and admins change them. A saved signature is only shown to the person it belongs to."""

import base64
import re
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator

from .. import brand, letterhead
from ..billing.store import BillingStore
from ..documents import catalog, fields, ink, model, sample
from ..documents.store import DocumentStore, NotFound, TooMany
from ..repository import StaleVersion
from ..security import Context, require, require_any
from .brand import PICTURE, _image, _upload

router = APIRouter()
manager = require("documents.design")
# Looking at the designs, and your own signature: whoever makes documents
reader = require_any("documents.design", "documents.plans", "documents.bills", "plans.approve")
Kind = Literal["treatment", "appointment", "invoice", "receipt"]
TemplateId = Field(default="", max_length=40, pattern=r"^[a-z0-9]*$")


class PreviewIn(BaseModel):
    design: Optional[Dict] = Field(default=None, description="Empty = the design of `template`")
    template: str = Field(default="standard", max_length=40, pattern=r"^[a-z0-9]+$")
    branding: Optional[model.Branding] = Field(default=None, description="Branding that isn't saved yet")


class Box(BaseModel):
    """Where a section stands, as parts of the page, so that a tap on the preview finds it."""

    id: str
    page: int
    x: float
    y: float
    w: float
    h: float


class PreviewOut(BaseModel):
    pdf: str = Field(description="The PDF, base64")
    pages: int
    boxes: List[Box]
    header: str = Field(description="The header that was printed: a letterpad needs upright A4 or A5 paper")


class TemplateIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    design: Optional[Dict] = Field(default=None, description="Empty = the design of `base`")
    base: str = TemplateId
    use: bool = Field(default=False, description="Print with it from now on")

    @field_validator("name")
    @classmethod
    def _one_line(cls, v: str) -> str:
        v = re.sub(r"\s+", " ", v).strip()
        if not v:
            raise ValueError("Give the template a name.")
        return v


class TemplateChange(BaseModel):
    version: int = Field(ge=1)
    name: str = Field(default="", max_length=60)
    design: Optional[Dict] = None


class UseIn(BaseModel):
    template: str = Field(max_length=40, pattern=r"^[a-z0-9]+$")


class MediaIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    video: str = Field(default="", max_length=300)
    image: str = Field(default="", max_length=200_000, description="From /exercises/prepare; empty = keep the picture there is")
    remove_image: bool = False

    @field_validator("video")
    @classmethod
    def _link(cls, v: str) -> str:
        v = v.strip()
        if v and not re.match(r"^https://[^\s/$.?#][^\s]*\.[^\s]+$", v):
            raise ValueError("Paste the full link of the video. It starts with https://")
        return v


def _store(ctx: Context) -> DocumentStore:
    return DocumentStore(ctx.repo)


def _err(status_: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_, {"code": code, "message": message})


def _design(kind: str, design: dict) -> dict:
    """Checked and complete, or an error that says what to change."""
    from pydantic import ValidationError

    try:
        return catalog.complete(kind, design, strict=True)
    except catalog.BadDesign as exc:
        raise _err(422, "bad_design", str(exc)) from None
    except ValidationError as exc:
        where = " > ".join(str(p) for p in exc.errors()[0]["loc"])
        raise _err(422, "bad_design", f"One of the values can't be used ({where}). Please change it and try again.") from None


STALE = "Someone else changed this at the same time. Reload it, then make your change again."


def _guard(action):
    """Runs a change of the store and turns its answers into messages."""
    try:
        return action()
    except StaleVersion:
        raise _err(409, "stale", STALE) from None
    except NotFound as exc:
        raise _err(404, "not_found", str(exc)) from None
    except TooMany as exc:
        raise _err(409, "too_many", str(exc)) from None


def _named(ctx: Context, rows: List[dict]) -> List[dict]:
    people = {m["user_id"]: m.get("full_name") or "" for m in ctx.repo.list_staff() if m.get("user_id")}
    return [
        {**r, "updated_by": people.get(r.get("updated_by") or "", ""), "created_by": people.get(r.get("created_by") or "", "")}
        for r in rows
    ]


# ---------- everything the designer needs ----------


def _spec(kind: catalog.Kind) -> dict:
    return {
        "id": kind.id,
        "name": kind.name,
        "fields": fields.library(kind.id),
        "headings": kind.headings,
        "dates": kind.dates,
        "sections": [
            {
                "id": s.id,
                "name": s.name,
                "title": s.title,
                "headed": s.headed and bool(s.title),
                "text": s.text,
                "why": s.why,
                "options": [
                    {"id": o.id, "label": o.label, "default": o.default, "choices": [list(c) for c in o.choices]} for o in s.options
                ],
            }
            for s in kind.sections.values()
        ],
    }


CHOICES = {
    "fonts": model.FONTS,
    "headers": model.HEADERS,
    "footers": model.FOOTERS,
    "headings": model.HEADINGS,
    "languages": model.LANGUAGES,
    "dates": model.DATES,
    "times": model.TIMES,
    "rows": model.ROWS,
}


@router.get("")
def overview(ctx: Context = Depends(reader)):
    st, billing = _store(ctx), BillingStore(ctx.repo)
    pad, settings, mine = letterhead.pad(ctx.repo), billing.settings(), st.signature(ctx.user_id)
    catalog.standard("invoice")  # fills the list of sections
    return {
        "can_edit": ctx.can("documents.design"),
        "is_owner": ctx.role == "owner",
        "active": st.active(),
        "choices": CHOICES,
        "kinds": [_spec(k) for k in catalog.KINDS.values()],
        "templates": {k: _named(ctx, st.templates(k)) for k in catalog.KINDS},
        "branding": st.branding(),
        "theme": {
            "primary": "#%02X%02X%02X" % pad["colours"].get("dark", (16, 63, 99)),
            "secondary": "#%02X%02X%02X" % pad["colours"].get("sky", (79, 183, 217)),
            "accent": "#%02X%02X%02X" % pad["colours"].get("accent", (68, 114, 196)),
        },
        "clinic": {
            k: pad[k] for k in ("clinic", "address", "phone", "email", "website", "gstin", "registration", "doctor", "qualification")
        },
        "has": {
            "logo": bool(pad["logo"] or pad["own_mark"]),
            "letterpad": bool(pad["letterpad"]),
            "alt_logo": bool(st.picture("alt_logo")),
            "stamp": bool(st.picture("stamp")),
            "signature": bool(mine),
            "signature_on_bills": bool(mine and mine["bills"]),
            "upi": bool(settings.get("upi_id")),
            "review": bool(pad["review_url"]),
        },
    }


@router.get("/{kind}/templates/{template}")
def read_template(kind: Kind, template: str, ctx: Context = Depends(reader)):
    return _guard(lambda: _named(ctx, [_store(ctx).template(kind, template)])[0])


def _sample_page(ctx: Context, kind: str, design: dict, branding: Optional[model.Branding] = None):
    """The sample records in a design. Only your own signature is shown to you."""
    st, billing = _store(ctx), BillingStore(ctx.repo)
    pad = letterhead.pad(ctx.repo)
    pad.update(st.for_printing(kind, ctx.user_id, ctx.user_id, ["Mini squat", "Heel slide"], design), me=ctx.user_id)
    if branding:
        saved = branding.model_dump()
        pad.update(branding=saved, tagline=saved["tagline"])
        other = st.picture("alt_logo") if saved["use_alt_logo"] else None
        pad.pop("alt_logo", None)
        if other:
            pad.update(alt_logo=True, other_logo=other)
    if pad.pop("alt_logo", None):
        pad.update(logo=pad.pop("other_logo"), own_mark=False)
    mine = st.signature(ctx.user_id)
    pad["bill_signature"] = pad["doctor_signature"] = mine["image"] if mine else ink.sample_signature()
    return sample.page(kind, pad, billing.settings())


@router.post("/{kind}/preview", response_model=PreviewOut)
def preview(kind: Kind, body: PreviewIn, ctx: Context = Depends(reader)):
    """The PDF of made-up records in a design that doesn't have to be saved. Saves nothing."""
    design = body.design if body.design is not None else _guard(lambda: _store(ctx).template(kind, body.template)["design"])
    page = _sample_page(ctx, kind, _design(kind, design), body.branding)
    data = bytes(page.output())
    return {"pdf": base64.b64encode(data).decode(), "pages": len(page.pages), "boxes": page.boxes, "header": page.head}


# ---------- templates ----------


@router.post("/{kind}/templates", status_code=201)
def create_template(kind: Kind, body: TemplateIn, ctx: Context = Depends(manager)):
    st = _store(ctx)

    def make() -> dict:
        design = _design(kind, body.design if body.design is not None else st.template(kind, body.base or "standard")["design"])
        made = st.create(kind, body.name, design, body.base or "standard", ctx.user_id)
        if body.use:
            st.set_active(kind, made["id"], ctx.user_id)
        return made

    made = _guard(make)
    ctx.audit("documents.template_created", "clinic", ctx.clinic_id, document=kind, template=made["id"], used=body.use)
    return _named(ctx, [made])[0]


@router.put("/{kind}/templates/{template}")
def save_template(kind: Kind, template: str, body: TemplateChange, ctx: Context = Depends(manager)):
    changes = {"name": re.sub(r"\s+", " ", body.name).strip(), "design": _design(kind, body.design) if body.design is not None else None}
    saved = _guard(lambda: _store(ctx).save(kind, template, changes, body.version, ctx.user_id))
    ctx.audit("documents.template_saved", "clinic", ctx.clinic_id, document=kind, template=template)
    return _named(ctx, [saved])[0]


@router.delete("/{kind}/templates/{template}", status_code=204)
def delete_template(kind: Kind, template: str, ctx: Context = Depends(manager)):
    """A deleted template can be brought back from the history."""
    _guard(lambda: _store(ctx).delete(kind, template, ctx.user_id))
    ctx.audit("documents.template_deleted", "clinic", ctx.clinic_id, document=kind, template=template)


@router.put("/{kind}/active")
def use_template(kind: Kind, body: UseIn, ctx: Context = Depends(manager)):
    """Every PDF of this kind is printed with it from now on. "standard" is the reset: nothing is deleted."""
    st = _store(ctx)
    _guard(lambda: st.set_active(kind, body.template, ctx.user_id))
    ctx.audit("documents.template_used", "clinic", ctx.clinic_id, document=kind, template=body.template)
    return {"active": st.active()}


# ---------- history ----------


@router.get("/{kind}/history")
def read_history(kind: Kind, ctx: Context = Depends(manager)) -> List[dict]:
    return _named(ctx, _store(ctx).history(kind))


@router.get("/{kind}/history/{version}")
def read_version(kind: Kind, version: str, ctx: Context = Depends(manager)):
    return _guard(lambda: _named(ctx, [_store(ctx).version(kind, version)])[0])


@router.post("/{kind}/history/{version}/restore")
def restore_version(kind: Kind, version: str, ctx: Context = Depends(manager)):
    restored = _guard(lambda: _store(ctx).restore(kind, version, ctx.user_id))
    ctx.audit("documents.version_restored", "clinic", ctx.clinic_id, document=kind, template=restored["id"])
    return _named(ctx, [restored])[0]


# ---------- branding ----------


@router.put("/branding")
def save_branding(body: model.Branding, ctx: Context = Depends(manager)):
    saved = _guard(lambda: _store(ctx).save_branding(body.model_dump(exclude={"version"}), body.version or 0, ctx.user_id))
    ctx.audit("documents.branding_saved", "clinic", ctx.clinic_id)
    return saved


@router.post("/branding/apply")
def apply_branding(ctx: Context = Depends(manager)):
    """Colours, letters, header and footer of all designs follow Branding again. Layouts stay."""
    st = _store(ctx)
    changed = _guard(lambda: st.apply_branding(ctx.user_id))
    ctx.audit("documents.branding_applied", "clinic", ctx.clinic_id, designs=changed)
    return {"changed": changed, "active": st.active()}


# ---------- pictures ----------


def _bad(exc: brand.BadPicture) -> HTTPException:
    return _err(415, "bad_picture", str(exc))


@router.get("/pictures/{name}", response_class=Response)
def read_picture(name: Literal["alt_logo", "stamp"], ctx: Context = Depends(reader)):
    return _image(_store(ctx).picture(name))


@router.put("/pictures/{name}", status_code=204, openapi_extra=PICTURE)
async def save_picture(name: Literal["alt_logo", "stamp"], request: Request, ctx: Context = Depends(manager)):
    try:
        data = await _upload(request)
        image = brand.logo_picture(data) if name == "alt_logo" else ink.without_paper(data)
    except brand.BadPicture as exc:
        raise _bad(exc) from None
    _store(ctx).save_picture(name, image, ctx.user_id)
    ctx.audit(f"documents.{name}_saved", "clinic", ctx.clinic_id)


@router.delete("/pictures/{name}", status_code=204)
def delete_picture(name: Literal["alt_logo", "stamp"], ctx: Context = Depends(manager)):
    _store(ctx).save_picture(name, None, ctx.user_id)
    ctx.audit(f"documents.{name}_removed", "clinic", ctx.clinic_id)


@router.get("/signature", response_class=Response)
def read_signature(ctx: Context = Depends(reader)):
    """Your own. Nobody can open somebody else's."""
    saved = _store(ctx).signature(ctx.user_id)
    return _image(saved["image"] if saved else None)


@router.put("/signature", status_code=204, openapi_extra=PICTURE)
async def save_signature(request: Request, bills: bool = False, ctx: Context = Depends(reader)):
    """Your own signature, printed on the plans you approve. `bills`: the owner's is printed on invoices and receipts too."""
    try:
        image = ink.without_paper(await _upload(request))
    except brand.BadPicture as exc:
        raise _bad(exc) from None
    _store(ctx).save_signature(ctx.user_id, image, bills and ctx.role == "owner")
    ctx.audit("documents.signature_saved", "user", ctx.user_id, bills=bills)


class SignatureUse(BaseModel):
    bills: bool


@router.patch("/signature", status_code=204)
def use_signature(body: SignatureUse, ctx: Context = Depends(reader)):
    st = _store(ctx)
    saved = st.signature(ctx.user_id)
    if not saved:
        raise _err(404, "not_found", "Save your signature first.")
    st.save_signature(ctx.user_id, saved["image"], body.bills and ctx.role == "owner")
    ctx.audit("documents.signature_use", "user", ctx.user_id, bills=body.bills)


@router.delete("/signature", status_code=204)
def delete_signature(ctx: Context = Depends(reader)):
    _store(ctx).save_signature(ctx.user_id, None)
    ctx.audit("documents.signature_removed", "user", ctx.user_id)


# ---------- pictures and videos of exercises ----------


@router.get("/exercises")
def list_exercises(ctx: Context = Depends(reader)) -> List[dict]:
    return _store(ctx).media()


@router.get("/exercises/{slug}/picture", response_class=Response)
def exercise_picture(slug: str, ctx: Context = Depends(reader)):
    return _image(_store(ctx).picture(f"exercise-{slug[:100]}"))


@router.post("/exercises/prepare", openapi_extra=PICTURE)
async def prepare_exercise(request: Request, ctx: Context = Depends(manager)) -> Dict[str, str]:
    try:
        return {"image": brand.as_data_url(ink.exercise_picture(await _upload(request)))}
    except brand.BadPicture as exc:
        raise _bad(exc) from None


@router.put("/exercises")
def save_exercise(body: MediaIn, ctx: Context = Depends(manager)) -> List[dict]:
    """Printed next to every exercise with this name, in every treatment plan."""
    image = None
    if body.image:
        try:
            image = ink.exercise_picture(brand.from_data_url(body.image))
        except brand.BadPicture as exc:
            raise _bad(exc) from None
    st = _store(ctx)
    _guard(lambda: st.save_media(" ".join(body.name.split()), body.video, image, not body.remove_image, ctx.user_id))
    ctx.audit("documents.exercise_saved", "clinic", ctx.clinic_id)
    return st.media()


@router.delete("/exercises/{slug}")
def delete_exercise(slug: str, ctx: Context = Depends(manager)) -> List[dict]:
    st = _store(ctx)
    st.delete_media(slug[:100])
    ctx.audit("documents.exercise_deleted", "clinic", ctx.clinic_id)
    return st.media()
