"""The page a patient opens from the feedback link. No sign-in, no script and nothing from other websites, so it works on every
phone. It shows the clinic and the patient's first name only, never anything about the treatment."""

import base64
from html import escape
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse

from .. import brand, feedback, letterhead, notices, people, repository, tenancy
from ..billing.store import BillingStore
from ..documents.header import MOVE_BETTER
from ..repository import ClinicRepo, Conflict
from ..security import Context, client_ip

router = APIRouter()
STAR = "M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z"
FACES = {1: "Not good", 2: "Could be better", 3: "Okay", 4: "Good", 5: "Very good"}

CSS = (Path(__file__).parents[1] / "assets" / "feedback.css").read_text("utf-8")


def _page(look: dict, body: str, code: int = 200) -> HTMLResponse:
    logo = f'<img src="{look["logo"]}" alt="">' if look.get("logo") else ""
    name = escape(look.get("name") or "")
    html = (
        f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<meta name="robots" content="noindex"><title>Your feedback{f" for {name}" if name else ""}</title><style>'
        f":root{{--main:{look['main']};--dark:{look['dark']};--bg:{look['bg']}}}{CSS}</style></head><body><main><header>{logo}<p>{name}</p></header>"
        f'<div class="card">{body}</div></main></body></html>'
    )
    return HTMLResponse(
        html,
        code,
        headers={
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
        },
    )


PLAIN = {"main": "#0F628A", "dark": "#103F63", "bg": "#EEF8FD"}


def _look(repo: ClinicRepo) -> dict:
    billing = BillingStore(repo)
    name = ((repo.get_clinic_profile() or {}).get("clinic") or {}).get("name") or repo.clinic_name() or ""
    theme = brand.read(billing, name).get("theme") or {}
    data, kind = billing.logo(), "png"
    if data and data[:4] != b"\x89PNG":
        kind = "jpeg"
    if data is None and letterhead.is_move_better(name):
        data, kind = MOVE_BETTER.read_bytes(), "svg+xml"
    return {
        "name": name,
        "main": theme.get("ds-p-700", PLAIN["main"]),
        "dark": theme.get("ds-p-800", PLAIN["dark"]),
        "bg": theme.get("ds-p-50", PLAIN["bg"]),
        "logo": f"data:image/{kind};base64,{base64.b64encode(data).decode()}" if data else "",
        "google": letterhead.review_url(billing.settings(), name),
    }


def _message(look: dict, title: str, text: str, code: int = 200) -> HTMLResponse:
    return _page(look, f'<div class="center"><h1>{escape(title)}</h1><p class="soft" style="margin:0">{escape(text)}</p></div>', code)


def _open(token: str, request: Request):
    """(clinic id, request, look), or the page that says why it can't be opened."""
    if not repository.hit_rate_limit(f"feedback#{client_ip(request)}", 120, 3600):
        return _message(PLAIN, "Please wait a little", "Too many tries from this connection. Please open the link again in one hour.", 429)
    parts = feedback.read_token(token)
    if parts is None or not (tenancy.valid_id(parts[0]) and tenancy.valid_id(parts[1])):
        return _message(
            PLAIN, "This link does not work", "Please open the link again from the message, or ask the clinic for a new one.", 404
        )
    clinic_id, patient_id, key = parts
    repo = ClinicRepo(clinic_id)
    ask, patient = feedback.asked(repo, patient_id), repo.get_patient(patient_id)
    look = _look(repo)
    if patient is None or ask is None or ask["key"] != key:
        return _message(look, "This link is no longer in use", "Please ask the clinic for a new one.", 410)
    if ask.get("answered_at"):
        return _thanks(look, "You already sent your feedback")
    if not feedback.is_open(ask):
        return _message(look, "This link is too old", "Please ask the clinic for a new one.", 410)
    return clinic_id, ask, look, patient


def _thanks(look: dict, title: str) -> HTMLResponse:
    """Everybody gets the Google link, whatever they wrote: Google does not allow asking only happy patients."""
    google = (
        (
            f'<p class="soft">You can also share your experience on Google. It helps other patients find us.</p>'
            f'<a class="go" rel="noopener noreferrer" href="{escape(look["google"], True)}">Write a Google review</a>'
        )
        if look.get("google")
        else ""
    )
    return _page(
        look,
        f'<div class="center"><div class="tick">&#10003;</div><h1>{escape(title)}</h1>'
        f'<p class="soft">Thank you. The clinic reads every answer.</p>{google}</div>',
    )


def _stars(name: str, title: str, chosen: int, big: bool = False) -> str:
    items = "".join(
        f'<input type="radio" name="{name}" id="{name}{n}" value="{n}"{" checked" if chosen == n else ""}{" required" if big else ""}>'
        f'<label for="{name}{n}" title="{FACES[n]}" aria-label="{n} of 5: {FACES[n]}"><svg viewBox="0 0 24 24" aria-hidden="true">'
        f'<path d="{STAR}"/></svg></label>'
        for n in range(5, 0, -1)
    )
    return f'<fieldset{" class=big" if big else ""}><legend>{escape(title)}</legend><div class="stars">{items}</div></fieldset>'


def _form(look: dict, patient: dict, data: Optional[dict] = None, error: str = "", code: int = 200) -> HTMLResponse:
    d = data or {}
    first = escape(patient["full_name"].split()[0])
    return _page(
        look,
        f'<h1>Hello {first}, how was your treatment?</h1><p class="soft">Only the clinic sees your answer.</p>'
        + (f'<p class="err" role="alert">{escape(error)}</p>' if error else "")
        + '<form method="post">'
        + _stars("rating", "All in all", d.get("rating", 0), True)
        + "".join(_stars(k, q, d.get(k, 0)) for k, q in feedback.QUESTIONS.items())
        + "".join(
            f'<fieldset><label class="q" for="{k}">{q}</label><textarea id="{k}" name="{k}" maxlength="2000">{escape(d.get(k, ""))}'
            "</textarea></fieldset>"
            for k, q in (("comments", "What did you like, or not like?"), ("suggestions", "What can we do better?"))
        )
        + '<button type="submit">Send my feedback</button></form><p class="small">Only the first question is needed.</p>',
        code,
    )


@router.get("/feedback/{token}", include_in_schema=False)
def show(token: str, request: Request):
    found = _open(token, request)
    return found if isinstance(found, HTMLResponse) else _form(found[2], found[3])


@router.post("/feedback/{token}", include_in_schema=False)
async def send(token: str, request: Request):
    return await run_in_threadpool(_save, token, request, (await request.body())[:40_000])


def _save(token: str, request: Request, raw: bytes) -> HTMLResponse:
    found = _open(token, request)
    if isinstance(found, HTMLResponse):
        return found
    clinic_id, ask, look, patient = found
    form = {k: v[0].strip() for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
    data: dict = {k: int(form[k]) for k in ("rating", *feedback.QUESTIONS) if form.get(k) in {"1", "2", "3", "4", "5"}}
    data.update({k: form.get(k, "").replace("\r\n", "\n")[:2000] for k in ("comments", "suggestions")})
    if "rating" not in data:
        return _form(look, patient, data, "Please choose the stars for the first question.", 422)
    try:
        rec = feedback.save(clinic_id, ask, data)
    except Conflict:
        return _thanks(look, "You already sent your feedback")
    ctx = Context(user_id="", email="", clinic_id=clinic_id, role="", session_id="", auth_ts=0, member={"full_name": patient["full_name"]})
    bad = rec["rating"] <= feedback.NEGATIVE
    notices.send(
        ctx,
        people.with_permission(ctx, "monitoring.feedback"),
        "patient_feedback",
        f"{rec['rating']} of 5 stars from {patient['full_name']}",
        rec["comments"],
        patient["id"],
        rec["id"],
        urgent=bad,
    )
    return _thanks(look, "Your feedback was sent")
