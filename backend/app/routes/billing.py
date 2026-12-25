"""Billing: price list, invoices, payments, documents and invoice emails.

Everyone in the clinic (front desk included) can prepare and issue invoices, record payments and email documents.
Only the owner and admins change billing settings and prices, reverse a payment or cancel an invoice.
Every amount in requests and answers is in whole paise.
"""

import io
from typing import List, Literal, Optional

from botocore.exceptions import ClientError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.routing import APIRoute
from PIL import Image

from .. import letterhead, repository
from ..billing import calc, family, gst, mailer, pdf, service
from ..billing.calc import BillingError
from ..billing.models import BillingSettingsIn, CancelIn, DraftIn, EmailIn, FamilyIn, IssueIn, NewDraftIn, PaymentIn, ReverseIn, ServiceIn
from ..billing.store import BillingStore
from ..config import get_settings
from ..security import Context, get_context, require_roles
from .patients import require_patient, stale
from .scans import BUSY


class BillingRoute(APIRoute):
    """Turns billing errors into answers the app understands, and keeps financial data out of every cache."""

    def get_route_handler(self):
        run = super().get_route_handler()

        async def handler(request: Request) -> Response:
            try:
                response = await run(request)
            except BillingError as exc:
                raise HTTPException(exc.status, {"code": exc.code, "message": exc.message, **exc.extra}) from None
            except repository.StaleVersion as exc:
                raise stale(exc) from None
            except ClientError as exc:
                if exc.response["Error"]["Code"] in BUSY:
                    raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The server is busy. Please try again in a minute.",
                                        headers={"Retry-After": "20"}) from None
                raise
            response.headers["Cache-Control"] = "private, no-store"
            return response

        return handler


router = APIRouter(route_class=BillingRoute)
manager = require_roles(*repository.CLINIC_EDIT_ROLES)


def _profile(ctx: Context) -> dict:
    return ctx.repo.get_clinic_profile(ctx.role) or {}


def _full(ctx: Context, invoice_id: str) -> tuple:
    """(store, document, patient): the invoice with its parties, payments, emails and history."""
    st = BillingStore(ctx.repo)
    found = st.everything(invoice_id)
    if found is None:
        raise service.not_found()
    patient = ctx.repo.get_patient(found["head"]["patient_id"], consistent=True)
    if patient is None:
        raise service.not_found("Patient")
    d = service.document(st, found, patient, _profile(ctx))
    return st, {**d, "emails": [mailer.shown(e) for e in found["emails"]], "log": found["log"],
                "patient_now": {"id": patient["id"], "email": patient.get("email") or "", "version": patient.get("version", 0)}}, patient


def _answer(ctx: Context, invoice_id: str) -> dict:
    return _full(ctx, invoice_id)[1]


def _pdf(data: bytes, name: str) -> Response:
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---------- settings, logo and price list ----------

@router.get("/settings")
def read_settings(ctx: Context = Depends(get_context)):
    st, profile = BillingStore(ctx.repo), _profile(ctx)
    saved, clinic, offered = st.settings(), profile.get("clinic") or {}, profile.get("services") or {}
    return {"settings": {**BillingSettingsIn().model_dump(mode="json"), "version": 0, **saved,
                         "review_url": letterhead.review_url(saved, clinic.get("name"))}, "saved": bool(saved),
            "has_logo": st.logo() is not None, "can_edit": ctx.role in repository.CLINIC_EDIT_ROLES,
            "email": mailer.status(ctx.clinic_id), "states": gst.STATES, "today": calc.today_ist().isoformat(),
            "clinic": {"gst_number": (profile.get("credentials") or {}).get("gst_number", ""), "name": clinic.get("name", ""),
                       "state": clinic.get("state", ""), "services": [*offered.get("selected", []), *offered.get("custom", [])]}}


@router.put("/settings")
def save_settings(body: BillingSettingsIn, ctx: Context = Depends(manager)):
    st = BillingStore(ctx.repo)
    data = body.model_dump(mode="json", exclude={"version"})
    if data["review_url"] == letterhead.review_url({}, (_profile(ctx).get("clinic") or {}).get("name")):
        data["review_url"] = None   # the form sent back the clinic's standard link: nothing was chosen
    old = st.settings()
    saved = st.save_settings(data, body.version, ctx.user_id)
    ctx.audit("billing.settings_saved", "clinic", ctx.clinic_id, fields=sorted(k for k, v in data.items() if old.get(k) != v))
    return saved


@router.get("/logo", response_class=Response)
def read_logo(ctx: Context = Depends(get_context)):
    image = BillingStore(ctx.repo).logo()
    if image is None:
        raise service.not_found("Logo")
    return Response(image, media_type="image/png" if image[:4] == b"\x89PNG" else "image/jpeg")


@router.put("/logo", status_code=status.HTTP_204_NO_CONTENT, openapi_extra={
    "requestBody": {"required": True, "content": {"image/*": {"schema": {"type": "string", "format": "binary"}}}}})
async def save_logo(request: Request, ctx: Context = Depends(manager)):
    """Send a PNG or JPEG as the request body."""
    image, limit = await request.body(), get_settings().BILLING_LOGO_MAX_KB
    if len(image) > limit * 1024:
        raise BillingError("logo_too_large", f"The logo is too large (limit {limit} KB).", 413)
    try:
        with Image.open(io.BytesIO(image), formats=("PNG", "JPEG")) as picture:
            if max(picture.size) > 2000:
                raise ValueError("too many pixels")
            picture.load()
    except Exception:  # noqa: BLE001 (Pillow raises many kinds of error for a broken file)
        raise BillingError("logo_invalid", "Please choose a PNG or JPEG picture.", 415) from None
    BillingStore(ctx.repo).save_logo(image)
    ctx.audit("billing.logo_saved", "clinic", ctx.clinic_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/logo", status_code=status.HTTP_204_NO_CONTENT)
def delete_logo(ctx: Context = Depends(manager)):
    BillingStore(ctx.repo).save_logo(None)
    ctx.audit("billing.logo_removed", "clinic", ctx.clinic_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/services")
def list_services(ctx: Context = Depends(get_context)) -> List[dict]:
    return family.prices(BillingStore(ctx.repo), (_profile(ctx).get("clinic") or {}).get("name"))


def _save_service(ctx: Context, service_id: Optional[str], body: ServiceIn) -> dict:
    saved = BillingStore(ctx.repo).save_service(service_id, body.model_dump(mode="json", exclude={"version"}), body.version, ctx.user_id)
    ctx.audit("billing.service_saved", "service", saved["id"], name=saved["name"], rate_paise=saved["rate_paise"],
              tax=saved["tax_treatment"], tax_rate_bp=saved["tax_rate_bp"], active=saved["active"])
    return saved


@router.post("/services", status_code=status.HTTP_201_CREATED)
def add_service(body: ServiceIn, ctx: Context = Depends(manager)) -> dict:
    body.version = None
    return _save_service(ctx, None, body)


@router.put("/services/{service_id}", description="Send `active: false` to retire a service. Invoices already made keep their prices.")
def update_service(service_id: str, body: ServiceIn, ctx: Context = Depends(manager)) -> dict:
    if not body.version and service_id not in family.FEE_IDS:   # a standard fee has no version until it is first saved
        raise repository.StaleVersion()
    return _save_service(ctx, service_id, body)


# ---------- lists ----------

@router.get("/summary")
def summary(ctx: Context = Depends(get_context)):
    return service.summary(BillingStore(ctx.repo))


@router.get("/invoices")
def list_invoices(q: str = Query("", max_length=100, description="Patient name or invoice number"),
                  state: Literal["", "draft", "unpaid", "partially_paid", "paid", "overdue", "cancelled"] = "",
                  limit: int = Query(100, ge=1, le=500), ctx: Context = Depends(get_context)):
    today, words = calc.today_ist().isoformat(), q.lower().split()

    def wanted(h: dict) -> bool:
        if not all(w in f"{h['patient_name']} {h['number']}".lower() for w in words):
            return False
        if state == "overdue":
            return h["status"] == "issued" and h["balance_paise"] > 0 and h["due_date"] < today
        if state in ("draft", "cancelled"):
            return h["status"] == state
        return not state or (h["status"] == "issued" and h["payment_status"] == state)

    rows = [h for h in BillingStore(ctx.repo).list_heads() if wanted(h)]
    rows.sort(key=lambda h: (h["status"] == "draft", h.get("issued_at") or h["created_at"]), reverse=True)
    return {"total": len(rows), "invoices": rows[:limit]}


@router.get("/payments")
def list_payments(limit: int = Query(100, ge=1, le=500), ctx: Context = Depends(get_context)) -> List[dict]:
    return BillingStore(ctx.repo).list_payments(limit=limit)[:limit]


@router.get("/family-plans", description="Yearly family plans that are running now or start later, the first to end first")
def list_family_plans(ctx: Context = Depends(get_context)) -> List[dict]:
    plans = [p for p in BillingStore(ctx.repo).family_plans() if family.running(p)]
    return sorted(plans, key=lambda p: p["ends_on"])


@router.put("/family-plans/{plan_id}/members")
def save_family(plan_id: str, body: FamilyIn, ctx: Context = Depends(get_context)) -> dict:
    st = BillingStore(ctx.repo)
    plan = family.set_members(st, plan_id, body.members, body.version)
    ctx.audit("billing.family_members", "family_plan", plan_id, patient_id=plan["holder_id"], members=len(plan["members"]))
    return family.with_names(st, plan)


@router.get("/patients/{patient_id}", description="Sessions that can be billed, and the patient's invoices")
def patient_billing(patient_id: str, ctx: Context = Depends(get_context)):
    patient, st = require_patient(ctx, patient_id), BillingStore(ctx.repo)
    heads = st.list_patient_heads(patient_id)
    ctx.audit("billing.patient_view", "patient", patient_id)
    shown = {k: patient.get(k) or "" for k in ("id", "full_name", "phone", "email", "address")}
    sessions, plans = service.billable_sessions(st, patient_id), family.of_patient(st, patient_id)
    for s in sessions:
        s["covered"] = any(family.covers(p, s["date"], s["assessment"]) for p in plans)
    return {"patient": {**shown, "version": patient.get("version", 0)}, "sessions": sessions, "invoices": heads,
            "agreed_fee_paise": st.agreed_fee(patient_id), "family_plans": [family.with_names(st, p) for p in plans[:2]],
            "due_paise": sum(h["balance_paise"] for h in heads if h["status"] == "issued")}


# ---------- invoices ----------

@router.post("/preview", description="Works out a bill without saving anything")
def preview(body: DraftIn, ctx: Context = Depends(get_context)):
    st, data = BillingStore(ctx.repo), body.model_dump(mode="json", exclude={"version"})
    settings = st.settings()
    worked = service.work_out(settings, data)
    return {**worked, "blockers": service.blockers(settings, _profile(ctx).get("clinic") or {}, data, worked)}


@router.post("/invoices", status_code=status.HTTP_201_CREATED)
def create_invoice(body: NewDraftIn, ctx: Context = Depends(get_context)):
    """Starts a draft. Nothing is numbered or sent until it is issued."""
    patient = require_patient(ctx, body.patient_id, consistent=True)
    data = body.model_dump(mode="json", exclude={"version", "patient_id", "request_id"})
    head = service.create_draft(BillingStore(ctx.repo), patient, data, body.request_id, ctx.actor)
    ctx.audit("invoice.draft", "invoice", head["id"], patient_id=patient["id"])
    return _answer(ctx, head["id"])


@router.get("/invoices/{invoice_id}")
def read_invoice(invoice_id: str, ctx: Context = Depends(get_context)):
    answer = _answer(ctx, invoice_id)
    ctx.audit("invoice.view", "invoice", invoice_id, patient_id=answer["head"]["patient_id"])
    return answer


@router.put("/invoices/{invoice_id}", description="Changes a draft. Send the `version` you loaded.")
def save_invoice(invoice_id: str, body: DraftIn, ctx: Context = Depends(get_context)):
    st = BillingStore(ctx.repo)
    patient = require_patient(ctx, service.require_head(st, invoice_id)["patient_id"], consistent=True)
    service.save_draft(st, invoice_id, patient, body.model_dump(mode="json", exclude={"version"}), body.version or 0, ctx.actor)
    ctx.audit("invoice.draft_saved", "invoice", invoice_id, patient_id=patient["id"])
    return _answer(ctx, invoice_id)


@router.delete("/invoices/{invoice_id}", status_code=status.HTTP_204_NO_CONTENT, description="Drafts only")
def delete_invoice(invoice_id: str, ctx: Context = Depends(get_context)):
    head = service.delete_draft(BillingStore(ctx.repo), invoice_id)
    ctx.audit("invoice.draft_deleted", "invoice", invoice_id, patient_id=head["patient_id"], total_paise=head["total_paise"])
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/invoices/{invoice_id}/issue")
def issue_invoice(invoice_id: str, body: IssueIn, ctx: Context = Depends(get_context)):
    """Gives a reviewed draft its number and freezes it. Pressing twice makes one invoice."""
    st = BillingStore(ctx.repo)
    patient = require_patient(ctx, service.require_head(st, invoice_id)["patient_id"], consistent=True)
    head = service.issue(st, invoice_id, patient, _profile(ctx), body.version, ctx.actor)
    ctx.audit("invoice.issue", "invoice", invoice_id, patient_id=patient["id"], number=head["number"], total_paise=head["total_paise"])
    return _answer(ctx, invoice_id)


@router.post("/invoices/{invoice_id}/cancel")
def cancel_invoice(invoice_id: str, body: CancelIn, ctx: Context = Depends(manager)):
    """Keeps the invoice and its number, makes a credit note, and frees its sessions to be billed again."""
    head = service.cancel(BillingStore(ctx.repo), invoice_id, body.reason, body.version, ctx.actor)
    ctx.audit("invoice.cancel", "invoice", invoice_id, patient_id=head["patient_id"], number=head["number"], reason=body.reason)
    return _answer(ctx, invoice_id)


@router.post("/invoices/{invoice_id}/correct", status_code=status.HTTP_201_CREATED)
def correct_invoice(invoice_id: str, ctx: Context = Depends(get_context)):
    """A new draft with a cancelled invoice's lines, ready to be corrected and issued."""
    st = BillingStore(ctx.repo)
    patient = require_patient(ctx, service.require_head(st, invoice_id)["patient_id"], consistent=True)
    head = service.corrected_copy(st, invoice_id, patient, ctx.actor)
    ctx.audit("invoice.correct", "invoice", head["id"], patient_id=patient["id"], replaces=head["replaces_number"])
    return _answer(ctx, head["id"])


# ---------- payments ----------

@router.post("/invoices/{invoice_id}/payments", status_code=status.HTTP_201_CREATED)
def add_payment(invoice_id: str, body: PaymentIn, ctx: Context = Depends(get_context)):
    st = BillingStore(ctx.repo)
    payment = service.record_payment(st, invoice_id, body.model_dump(mode="json"), ctx.actor)
    ctx.audit("invoice.payment", "invoice", invoice_id, patient_id=payment["patient_id"], receipt=payment["receipt_number"],
              amount_paise=payment["amount_paise"], method=payment["method"])
    return {"payment": payment, "invoice": _answer(ctx, invoice_id)}


@router.post("/invoices/{invoice_id}/payments/{payment_id}/reverse")
def reverse_payment(invoice_id: str, payment_id: str, body: ReverseIn, ctx: Context = Depends(manager)):
    payment = service.reverse_payment(BillingStore(ctx.repo), invoice_id, payment_id, body.reason, body.note, ctx.actor)
    ctx.audit("invoice.payment_reversed", "invoice", invoice_id, patient_id=payment["patient_id"], receipt=payment["receipt_number"],
              amount_paise=payment["amount_paise"], reason=body.reason)
    return {"payment": payment, "invoice": _answer(ctx, invoice_id)}


# ---------- documents ----------

def _document_audit(ctx: Context, d: dict, kind: str) -> None:
    ctx.audit("invoice.pdf", "invoice", d["head"]["id"], patient_id=d["head"]["patient_id"], document=kind)


@router.get("/invoices/{invoice_id}/pdf", response_class=Response, responses={200: {"content": {"application/pdf": {}}}})
def invoice_document(invoice_id: str, ctx: Context = Depends(get_context)):
    """The invoice with its payments up to now. A draft is marked DRAFT and has no number."""
    st, d, _ = _full(ctx, invoice_id)
    _document_audit(ctx, d, "invoice")
    return _pdf(pdf.invoice_pdf(d, letterhead.pad(ctx.repo)),
                pdf.file_name("Invoice", d["head"]["number"] or "draft", d["head"]["patient_name"]))


@router.get("/invoices/{invoice_id}/credit-note", response_class=Response, responses={200: {"content": {"application/pdf": {}}}})
def credit_note_document(invoice_id: str, ctx: Context = Depends(get_context)):
    st, d, _ = _full(ctx, invoice_id)
    if not d["credit_note"]:
        raise service.not_found("Credit note")
    _document_audit(ctx, d, "credit_note")
    return _pdf(pdf.credit_note_pdf(d, letterhead.pad(ctx.repo)),
                pdf.file_name("Credit note", d["credit_note"]["number"], d["head"]["patient_name"]))


@router.get("/invoices/{invoice_id}/payments/{payment_id}/receipt", response_class=Response,
            responses={200: {"content": {"application/pdf": {}}}})
def receipt_document(invoice_id: str, payment_id: str, ctx: Context = Depends(get_context)):
    st, d, _ = _full(ctx, invoice_id)
    payment = next((p for p in d["payments"] if p["id"] == payment_id), None)
    if payment is None:
        raise service.not_found("Payment")
    _document_audit(ctx, d, "receipt")
    return _pdf(pdf.receipt_pdf(d, payment, letterhead.pad(ctx.repo)),
                pdf.file_name("Receipt", payment["receipt_number"], d["head"]["patient_name"]))


# ---------- email ----------

@router.post("/invoices/{invoice_id}/emails")
def email_document(invoice_id: str, body: EmailIn, ctx: Context = Depends(get_context)):
    """Emails a document to the patient's registered address. The answer's `status` says whether Amazon SES took it."""
    st, d, patient = _full(ctx, invoice_id)
    rec = mailer.send_document(st, d, patient, body.model_dump(mode="json"), st.settings(), letterhead.pad(ctx.repo), ctx.actor)
    ctx.audit("invoice.email", "invoice", invoice_id, patient_id=patient["id"], document=body.document, status=rec["status"])
    return mailer.shown(rec)


@router.get("/invoices/{invoice_id}/emails/{email_id}/pdf", response_class=Response, responses={200: {"content": {"application/pdf": {}}}})
def emailed_document(invoice_id: str, email_id: str, ctx: Context = Depends(get_context)):
    """The exact PDF that was attached to this email."""
    st = BillingStore(ctx.repo)
    rec, data = st.email(invoice_id, email_id), st.document(invoice_id, email_id)
    if rec is None or data is None:
        raise service.not_found("Email")
    return _pdf(data, pdf.file_name("Emailed", rec["number"], ""))
