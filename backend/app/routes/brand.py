"""The clinic's own look: name, logo, colours and letterpad (backend/app/brand.py). Everyone reads it; the owner and admins
change it on the clinic details page."""

from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, model_validator

from .. import brand, letterhead
from ..billing.store import BillingStore
from ..security import Context, get_context, require

router = APIRouter()
manager = require("clinic.edit")
MAX_UPLOAD = 4 * 1024 * 1024
PICTURE = {"requestBody": {"required": True, "content": {"image/*": {"schema": {"type": "string", "format": "binary"}}}}}


Detail = Literal["logo", "letterpad"]


class PadArea(BaseModel):
    """The part of the letterpad to write on, as parts of the page height."""
    top: float = Field(ge=0, le=0.6)
    bottom: float = Field(ge=0.4, le=1)

    @model_validator(mode="after")
    def _room(self):
        if self.bottom - self.top < 0.3:
            raise ValueError("Leave at least a third of the page free for the text.")
        return self


class BrandOut(BaseModel):
    name: str
    version: str = Field(description="Changes with the name, the logo or the letterpad")
    logo_id: str = Field(description="Empty = no logo uploaded")
    own_mark: bool = Field(description="No upload, but the clinic is Move Better: the app shows its mark")
    theme: Dict[str, str] = Field(description="CSS variables; empty = the app's standard colours")
    pad_id: str
    pad_area: Optional[PadArea] = None
    todo: List[Detail] = Field(default=[], description="For a clinic from before these details: what it has neither added nor skipped")


class SkipIn(BaseModel):
    what: Detail
    skip: bool = Field(default=True, description="true = this clinic does not use it, so the app stops asking")


class LogoPreview(BaseModel):
    image: str
    theme: Dict[str, str]


class PadPreview(BaseModel):
    image: str
    area: PadArea


class PadIn(BaseModel):
    image: str = Field(max_length=500_000, description="The picture from /letterpad/prepare; empty = only move the lines")
    area: PadArea


def _open(ctx: Context) -> tuple:
    """(store, clinic name, brand record, whether the clinic was set up before it was asked for a logo and a letterpad)"""
    profile = ctx.repo.get_clinic_profile(ctx.role) or {}
    name = (profile.get("clinic") or {}).get("name") or ""
    st = BillingStore(ctx.repo)
    return st, name, brand.read(st, name), "" < (profile.get("completed_at") or "") < brand.ASKED_SINCE


def _out(name: str, record: dict, old: bool) -> dict:
    own = not record.get("logo_id") and letterhead.is_move_better(name)
    has = {"logo": bool(record.get("logo_id")) or own, "letterpad": bool(record.get("pad_id"))}
    return {"todo": [k for k, there in has.items() if old and not there and k not in (record.get("skipped") or [])],
            "name": name, "version": brand.version(name, record), "logo_id": record.get("logo_id") or "",
            "own_mark": own, "theme": record.get("theme") or {},
            "pad_id": record.get("pad_id") or "", "pad_area": record.get("pad_area") if record.get("pad_id") else None}


def _bad(exc: brand.BadPicture) -> HTTPException:
    return HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, {"code": "bad_picture", "message": str(exc)})


async def _upload(request: Request) -> bytes:
    data = await request.body()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, {"code": "picture_too_large", "message": "This picture is too large (limit 4 MB)."})
    return data


def _image(data: Optional[bytes]) -> Response:
    if data is None:
        raise HTTPException(404, {"code": "not_found", "message": "No picture saved."})
    kind = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
    return Response(data, media_type=kind, headers={"Cache-Control": "private, no-store"})


@router.get("", response_model=BrandOut)
def read_brand(ctx: Context = Depends(get_context)):
    _, name, record, old = _open(ctx)
    return _out(name, record, old)


@router.put("/skip", response_model=BrandOut)
def skip_detail(body: SkipIn, ctx: Context = Depends(manager)):
    """"We don't use a letterhead": clinics from before logos and letterpads are asked for them until they add or skip them."""
    st, name, record, old = _open(ctx)
    skipped = set(record.get("skipped") or []) - {body.what} | ({body.what} if body.skip else set())
    return _out(name, brand.save(st, record, {"skipped": sorted(skipped)}), old)


@router.get("/logo", response_class=Response)
def read_logo(ctx: Context = Depends(get_context)):
    return _image(BillingStore(ctx.repo).logo())


@router.post("/logo/prepare", response_model=LogoPreview, openapi_extra=PICTURE)
async def prepare_logo(request: Request, name: str = "", ctx: Context = Depends(manager)):
    """The cleaned logo and its colours, to look at before saving. `name` is the clinic name being typed. Saves nothing."""
    try:
        image = brand.logo_picture(await _upload(request))
    except brand.BadPicture as exc:
        raise _bad(exc) from None
    return {"image": brand.as_data_url(image), "theme": brand.logo_fields(image, name)["theme"]}


@router.put("/logo", response_model=BrandOut, openapi_extra=PICTURE)
async def save_logo(request: Request, ctx: Context = Depends(manager)):
    """Send a picture as the request body. The clinic's colours are made from it."""
    try:
        image = brand.logo_picture(await _upload(request))
    except brand.BadPicture as exc:
        raise _bad(exc) from None
    st, name, record, old = _open(ctx)
    st.save_picture("LOGO", image)
    record = brand.save(st, record, brand.logo_fields(image, name))
    ctx.audit("clinic.logo_saved", "clinic", ctx.clinic_id)
    return _out(name, record, old)


@router.delete("/logo", response_model=BrandOut)
def delete_logo(ctx: Context = Depends(manager)):
    st, name, record, old = _open(ctx)
    st.save_picture("LOGO", None)
    record = brand.save(st, record, brand.logo_fields(None, name))
    ctx.audit("clinic.logo_removed", "clinic", ctx.clinic_id)
    return _out(name, record, old)


@router.get("/letterpad", response_class=Response)
def read_letterpad(ctx: Context = Depends(get_context)):
    st, _, record, _ = _open(ctx)
    return _image(brand.letterpad(st, record))


@router.post("/letterpad/prepare", response_model=PadPreview, openapi_extra=PICTURE)
async def prepare_letterpad(request: Request, ctx: Context = Depends(manager)):
    """Cleans a photo of a blank letterpad and measures where it is empty. Saves nothing."""
    try:
        image, area = brand.letterpad_picture(await _upload(request))
    except brand.BadPicture as exc:
        raise _bad(exc) from None
    return {"image": brand.as_data_url(image), "area": area}


@router.put("/letterpad", response_model=BrandOut)
def save_letterpad(body: PadIn, ctx: Context = Depends(manager)):
    st, name, record, old = _open(ctx)
    changes: dict = {"pad_area": body.area.model_dump()}
    if body.image:
        try:
            image = brand.from_data_url(body.image)
            brand.check_letterpad(image)
        except brand.BadPicture as exc:
            raise _bad(exc) from None
        st.save_picture("LETTERPAD", image)
        changes["pad_id"] = brand.digest(image)
    elif not record.get("pad_id"):
        raise HTTPException(404, {"code": "not_found", "message": "Choose a picture of the letterpad first."})
    record = brand.save(st, record, changes)
    ctx.audit("clinic.letterpad_saved", "clinic", ctx.clinic_id)
    return _out(name, record, old)


@router.delete("/letterpad", response_model=BrandOut)
def delete_letterpad(ctx: Context = Depends(manager)):
    st, name, record, old = _open(ctx)
    st.save_picture("LETTERPAD", None)
    record = brand.save(st, record, {"pad_id": "", "pad_area": None})
    ctx.audit("clinic.letterpad_removed", "clinic", ctx.clinic_id)
    return _out(name, record, old)
