"""The clinic's letterhead, at the top of every page of every PDF: logo in a box, doctor and qualification, clinic, address
and phone. All of it comes from the clinic profile, so a change there is on the next PDF. A clinic with its own letterpad gets
that instead. Also the Google review link that ends every PDF and every email to a patient."""

from typing import Optional, Sequence

MOVE_BETTER_REVIEW = "https://q.me-qr.com/X6662k3y"   # the QR code on the clinic's own review poster
COLOURS = {"dark": "ds-p-800", "sky": "ds-p-600", "accent": "ds-p-700", "tint": "ds-p-50"}   # from the clinic's theme (brand.py)


def is_move_better(name: Optional[str]) -> bool:
    return "move better" in (name or "").lower()


def review_url(settings: dict, clinic_name: Optional[str]) -> str:
    """The Google review link from Billing settings. Move Better's own is used until someone changes or empties it there."""
    saved = settings.get("review_url")
    return saved if saved is not None else MOVE_BETTER_REVIEW if is_move_better(clinic_name) else ""


def pad(repo, kind: str = "", doctor: str = "", exercises: Sequence[str] = ()) -> dict:
    """What is on the letterhead of this clinic, and with `kind` ("invoice", ...) its design for that document (documents/).
    `doctor` = the user whose saved signature may be printed, `exercises` = the names to find pictures and videos for. The logo is
    the picture on the clinic details page; without one, the Move Better clinic gets its own mark and other clinics get none."""
    from . import brand
    from .billing.store import BillingStore

    profile = repo.get_clinic_profile() or {}
    clinic, credentials = profile.get("clinic") or {}, profile.get("credentials") or {}
    people = repo.list_staff()
    owner = next((m for m in people if m.get("role") == "owner" and m.get("status", "active") == "active"), {})
    name = clinic.get("name") or "Physiotherapy clinic"
    billing = BillingStore(repo)
    look = brand.read(billing, clinic.get("name") or "")
    logo, colours = billing.logo(), look.get("theme") or {}
    rgb = {k: tuple(int(colours[v][i:i + 2], 16) for i in (1, 3, 5)) for k, v in COLOURS.items() if v in colours}
    settings = billing.settings()
    out = {"doctor": owner.get("full_name") or "", "qualification": credentials.get("owner_qualification") or "",
            "clinic": name, "address": address(clinic), "phone": clinic.get("phone") or "", "logo": logo,
            "letterpad": brand.letterpad(billing, look), "pad_area": look.get("pad_area") or brand.PAD_AREA, "colours": rgb,
            "mail_colours": {"dark": colours.get("ds-p-700", "#0F628A"), "tint": colours.get("ds-p-50", "#EEF8FD")},
            "own_mark": logo is None and is_move_better(name), "review_url": review_url(settings, clinic.get("name")),
            "email": clinic.get("email") or "", "website": clinic.get("website") or "",
            "gstin": settings.get("gstin") or credentials.get("gst_number") or "",
            "registration": credentials.get("registration_number") or "",
            "people": {m["user_id"]: m.get("full_name") or "" for m in people if m.get("user_id")}}
    if kind:
        from .documents.store import DocumentStore
        out.update(DocumentStore(repo).for_printing(kind, owner.get("user_id") or "", doctor, exercises))
        if out.pop("alt_logo", None) is not None:
            out.update(logo=out.pop("other_logo"), own_mark=False)
    return out


def address(c: dict) -> str:
    place = ", ".join(v for v in (c.get("address"), c.get("city"), c.get("state")) if v)
    return f"{place} {c.get('pincode') or ''}".strip()
