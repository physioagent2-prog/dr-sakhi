"""Sends billing documents with Amazon SES and records what really happened to each email.

Status of an email: sending -> sent (SES accepted it) -> delivered, or delayed, bounced, complained; failed (SES
refused it, nothing was sent); unconfirmed (the connection broke, so it may or may not have gone out).
SES reports delivered/bounced/complained later through an SNS topic, which calls this Lambda (see lambda_handler).

The sender is always an identity the AWS account owner has verified. A clinic can choose its display name and
reply-to address, but not the From address: with open sign-up, that would let one clinic send as another.
"""

import json
import logging
import time
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr
from functools import lru_cache
from html import escape
from typing import List, Optional

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from .. import repository
from ..config import get_settings
from ..repository import Conflict, now_iso
from . import pdf, service
from .calc import BillingError, rupees
from .store import BillingStore, derived_id

logger = logging.getLogger("drsakhi.billing.mail")

THROTTLED = {"TooManyRequestsException", "ThrottlingException", "Throttling"}
SEND_ATTEMPTS = 3
QR_ID = "google-review"
STUCK_AFTER = 300  # seconds after which "sending" means the server stopped before it heard back
FAILURES = {
    "sender_not_verified": "The clinic's sender address is not verified in Amazon SES yet.",
    "recipient_not_verified": "Amazon SES is still in test (sandbox) mode, so it only delivers to verified addresses. "
                              "Production access must be approved by AWS first.",
    "paused": "Email sending is paused on the AWS account. Check the Amazon SES console.",
    "quota": "The Amazon SES sending limit was reached. Please try again later.",
    "not_allowed": "The server is not allowed to send email. Check the Amazon SES permissions.",
    "rejected": "Amazon SES did not accept this email.",
    "unconfirmed": "The connection to Amazon SES broke, so this email may or may not have been sent. Check with the patient before "
                   "sending it again.",
    "bounced": "The patient's mail server refused this email. Check the address.",
    "complained": "The patient marked this email as spam. Please don't email them again without asking.",
}


@lru_cache
def _client():
    s = get_settings()
    # No automatic retries: after a broken connection boto3 can't know if the email went out and would send it twice.
    return boto3.client("sesv2", region_name=s.SES_REGION or s.AWS_REGION,
                        config=Config(connect_timeout=5, read_timeout=20, retries={"total_max_attempts": 1}))


def sender_address(clinic_id: str) -> str:
    s = get_settings()
    return s.SES_CLINIC_SENDERS.get(clinic_id) or s.SES_FROM_EMAIL


_status_cache: dict = {}


def status(clinic_id: str) -> dict:
    """What the Billing settings screen shows about email: checked with SES, remembered for five minutes."""
    address = sender_address(clinic_id)
    if not address:
        return {"enabled": False, "from_email": "", "verified": False, "production": False}
    hit = _status_cache.get(address)
    if hit and hit[0] > time.time():
        return hit[1]
    out = {"enabled": True, "from_email": address, "verified": None, "production": None}  # None = could not check
    try:
        out["production"] = bool(_client().get_account().get("ProductionAccessEnabled"))
        out["verified"] = any(_verified(i) for i in (address, address.split("@")[1]))
    except Exception as exc:  # noqa: BLE001 (this only informs: whatever goes wrong, the settings screen must open)
        logger.warning("SES status check failed: %s", exc)
    _status_cache[address] = (time.time() + 300, out)
    return out


def _verified(identity: str) -> bool:
    try:
        return bool(_client().get_email_identity(EmailIdentity=identity).get("VerifiedForSendingStatus"))
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "NotFoundException":
            return False
        raise


# ---------- the message ----------

def compose(d: dict, kind: str, payment: Optional[dict], pad: Optional[dict] = None) -> dict:
    """Subject, text and HTML. The itemised treatment stays in the attached PDF, not in the email itself."""
    head, clinic, terms = d["head"], d["seller"]["name"], d["payment_terms"]
    status_text = {"paid": "Paid", "partially_paid": "Partially paid", "unpaid": "Unpaid", "cancelled": "Cancelled"}[head["payment_status"]]
    look = (pad or {}).get("mail_colours") or {"dark": "#0F628A", "tint": "#EEF8FD"}
    review_url = (pad or {}).get("review_url") or ""
    after = "If anything looks wrong, just reply to this email."
    if kind == "receipt":
        subject = f"Payment receipt {payment['receipt_number']} from {clinic}"
        intro = (f"Thank you. We have received your payment of {rupees(payment['amount_paise'])} for invoice {head['number']}. "
                 "Your receipt is attached.")
        rows = [("Amount received", rupees(payment["amount_paise"])), ("Payment method", service.PAYMENT_METHODS[payment["method"]]),
                ("Payment date", pdf.day(payment["paid_on"])), ("Reference", payment["reference"]),
                ("Balance after this payment", rupees(payment["balance_after_paise"]))]
    elif kind == "credit_note":
        note = d["credit_note"]
        subject = f"Credit note {note['number']} from {clinic}"
        intro = f"Invoice {head['number']} has been cancelled, and nothing is due on it. The credit note is attached."
        rows = [("Invoice", head["number"]), ("Amount credited", rupees(note["total_paise"])), ("Reason", note["reason"])]
    else:
        sessions = sum(ln["quantity"] for ln in d["lines"] if ln["kind"] == "service")
        extras = sum(1 for ln in d["lines"] if ln["kind"] == "charge")
        covers = " and ".join(v for v in (f"{sessions} treatment session{'s' if sessions != 1 else ''}" if sessions else "",
                                          f"{extras} other charge{'s' if extras != 1 else ''}" if extras else "") if v)
        subject = f"Invoice {head['number']} from {clinic}"
        intro = f"Please find attached your invoice for {covers} at {clinic}. The dates, rates and amounts are listed in the PDF."
        t = d["totals"]
        rows = [("Treatment charges", rupees(t["gross_paise"])),
                ("Discount", f"-{rupees(t['discount_paise'])}" if t["discount_paise"] else ""),
                ("GST", rupees(t["tax_paise"]) if t["tax_paise"] else ""), ("Invoice total", rupees(head["total_paise"])),
                ("Amount paid", rupees(head["paid_paise"])), ("Balance due", rupees(head["balance_paise"])),
                ("Payment status", status_text),
                ("Due date", pdf.day(head["due_date"]) if head["balance_paise"] else ""),
                ("Earlier unpaid invoices", rupees(d["other_dues_paise"]) if d["other_dues_paise"] else ""),
                ("Total payable", rupees(d["payable_paise"]) if d["other_dues_paise"] else "")]
    rows = [(k, v) for k, v in rows if v]
    pay = [f"UPI: {terms['upi_id']}" if terms["upi_id"] else "", terms["bank_details"], terms["payment_instructions"]]
    pay = "\n".join(v for v in pay if v) if kind == "invoice" and head["balance_paise"] > 0 else ""
    contact = " | ".join(v for v in (clinic, d["seller"]["phone"]) if v)
    hello = f"Dear {d['billing_name']},"
    text = "\n".join([hello, "", intro, "", *[f"{k}: {v}" for k, v in rows], "", *(["How to pay", pay, ""] if pay else []),
                      *(["Rate us on Google: " + review_url, ""] if review_url else []), after, "", contact])
    cells = "".join(f'<tr><td style="padding:6px 0;color:#445A70">{escape(k)}</td>'
                    f'<td style="padding:6px 0;text-align:right;font-weight:600">{escape(v)}</td></tr>' for k, v in rows)
    how = ('<p style="margin:18px 0 4px;font-weight:600">How to pay</p>'
           f'<p style="margin:0">{escape(pay).replace(chr(10), "<br>")}</p>') if pay else ""
    review = (f'<table role="presentation" style="width:100%;margin:20px 0 0;background:{look["tint"]};border-radius:10px"><tr>'
              f'<td style="width:112px;padding:12px"><a href="{escape(review_url)}"><img src="cid:{QR_ID}" width="104" height="104" '
              'alt="QR code of our Google review page" style="display:block;border:0"></a></td>'
              '<td style="padding:12px 14px 12px 4px"><div style="color:#F5B014;font-size:18px;letter-spacing:2px">'
              '&#9733;&#9733;&#9733;&#9733;&#9733;</div>'
              '<p style="margin:2px 0 10px">How was your visit? Your feedback helps us and other patients.</p>'
              f'<a href="{escape(review_url)}" style="display:inline-block;background:{look["dark"]};color:#fff;text-decoration:none;'
              'font-weight:600;padding:9px 16px;border-radius:8px">Rate us on Google</a></td></tr></table>') if review_url else ""
    html = ('<div style="background:#F3F8FC;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;font-size:14px;'
            'line-height:1.5;color:#0E2338">'
            f'<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden">'
            f'<div style="background:{look["dark"]};color:#fff;padding:16px 24px;font-size:18px;font-weight:700">{escape(clinic)}</div>'
            f'<div style="padding:22px 24px"><p style="margin:0 0 12px">{escape(hello)}</p><p style="margin:0 0 14px">{escape(intro)}</p>'
            '<table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #DDE7F0;'
            'border-bottom:1px solid #DDE7F0">'
            f"{cells}</table>{how}{review}<p style=\"margin:18px 0 0\">{escape(after)}</p>"
            f'<p style="margin:18px 0 0;color:#5F7489;font-size:12px">{escape(contact)}</p></div></div></div>')
    return {"subject": subject, "text": text, "html": html, "qr": pdf.qr_png(review_url, 6) if review_url else None}


def _mime(sender: str, name: str, reply_to: str, to: str, content: dict, attachment: bytes, file_name: str) -> bytes:
    msg = EmailMessage()
    msg["Subject"], msg["To"] = " ".join(content["subject"].split()), to
    msg["From"] = formataddr((" ".join(name.split()), sender))
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(content["text"])
    msg.add_alternative(content["html"], subtype="html")
    if content["qr"]:
        # Travels inside the email: mail apps hide pictures that have to be fetched from the internet.
        msg.get_payload()[1].add_related(content["qr"], maintype="image", subtype="png", cid=f"<{QR_ID}>",
                                         disposition="inline", filename="google-review.png")
    msg.add_attachment(attachment, maintype="application", subtype="pdf", filename=file_name)
    return msg.as_bytes()


# ---------- sending ----------

def _failure(exc: ClientError, sender: str) -> str:
    code, text = exc.response["Error"]["Code"], (exc.response["Error"].get("Message") or "").lower()
    if code == "MessageRejected" and "not verified" in text:
        # SES names the identities that failed the check: the sender, or (only in the sandbox) the recipient.
        return "sender_not_verified" if sender.lower() in text else "recipient_not_verified"
    if code == "MailFromDomainNotVerifiedException":
        return "sender_not_verified"
    if code in ("AccountSuspendedException", "SendingPausedException"):
        return "paused"
    if code in THROTTLED or code == "LimitExceededException":
        return "quota"
    return "not_allowed" if code in ("AccessDeniedException", "AccessDenied") else "rejected"


def _send(raw: bytes, sender: str, to: str, tags: dict) -> dict:
    """Returns the changes for the email record. Only a "slow down" answer is retried: nothing was sent then."""
    s = get_settings()
    kwargs = {"FromEmailAddress": sender, "Destination": {"ToAddresses": [to]}, "Content": {"Raw": {"Data": raw}},
              "EmailTags": [{"Name": k, "Value": v} for k, v in tags.items()]}
    if s.SES_CONFIGURATION_SET:
        kwargs["ConfigurationSetName"] = s.SES_CONFIGURATION_SET
    for attempt in range(1, SEND_ATTEMPTS + 1):
        try:
            return {"status": "sent", "message_id": _client().send_email(**kwargs)["MessageId"], "sent_at": now_iso(), "attempts": attempt}
        except ClientError as exc:
            if exc.response["Error"]["Code"] in THROTTLED and attempt < SEND_ATTEMPTS:
                time.sleep(attempt)
                continue
            logger.warning("SES refused an email: %s", exc.response["Error"]["Code"])
            server_fault = exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 400) >= 500
            failure = "unconfirmed" if server_fault else _failure(exc, sender)
        except BotoCoreError as exc:
            logger.warning("SES connection failed: %s", type(exc).__name__)
            failure = "unconfirmed"
        break
    return {"status": "unconfirmed" if failure == "unconfirmed" else "failed", "failure": failure, "attempts": attempt}


def send_document(st: BillingStore, d: dict, patient: dict, data: dict, settings: dict, pad: Optional[dict], actor: dict) -> dict:
    head, kind, clinic_id = d["head"], data["document"], st.r.clinic_id
    email_id = derived_id("email", head["id"], data["request_id"])
    existing = st.email(head["id"], email_id)
    if existing:
        return existing  # the same request again
    if head["status"] == "draft":
        raise BillingError("not_issued", "Generate the invoice before emailing it.", 409)
    if kind == "invoice" and head["status"] == "cancelled":
        raise BillingError("cancelled", "This invoice is cancelled. Email the credit note instead.", 409)
    payment = next((p for p in d["payments"] if p["id"] == data["payment_id"] and p["status"] == "received"), None)
    if kind == "receipt" and payment is None:
        raise service.not_found("Payment")
    if kind == "credit_note" and not d["credit_note"]:
        raise service.not_found("Credit note")
    sender, to = sender_address(clinic_id), (patient.get("email") or "").strip()
    if not sender:
        raise BillingError("email_not_configured", "Email is not set up on this server yet. Download the PDF and share it for now.", 503)
    if not to:
        raise BillingError("no_email", "This patient has no email address. Add it to their record first.", 409)
    if to.lower() != data["to"].lower():
        raise BillingError("email_changed", f"The patient's email address is now {to}. Check it and send again.", 409)
    s = get_settings()
    if not (repository.hit_rate_limit(f"mail#{clinic_id}", s.EMAIL_DAILY_PER_CLINIC, 86400)
            and repository.hit_rate_limit("mail#all", s.EMAIL_DAILY_LIMIT, 86400)):
        raise BillingError("email_limit", "Today's email limit is used up. Please send it tomorrow, or share the PDF.", 429)
    if not st.lock_email(head["id"], 90):
        raise BillingError("email_busy", "Someone is sending this invoice right now. Please wait a moment.", 409)
    try:
        if kind == "receipt":
            number, attachment = payment["receipt_number"], pdf.receipt_pdf(d, payment, pad)
        elif kind == "credit_note":
            number, attachment = d["credit_note"]["number"], pdf.credit_note_pdf(d, pad)
        else:
            number, attachment = head["number"], pdf.invoice_pdf(d, pad)
        content = compose(d, kind, payment, pad)
        rec = {"id": email_id, "invoice_id": head["id"], "document": kind, "number": number, "payment_id": data["payment_id"], "to": to,
               "from_email": sender, "subject": content["subject"], "status": "sending", "failure": "", "attempts": 0, "message_id": "",
               "created_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "created_by": actor["user_id"]}
        try:
            st.create_email(rec)
        except Conflict:
            return st.email(head["id"], email_id)
        st.save_document(head["id"], email_id, attachment)
        name = pdf.file_name({"receipt": "Receipt", "credit_note": "Credit note"}.get(kind, "Invoice"), number, "")
        raw = _mime(sender, settings.get("sender_name") or d["seller"]["name"], settings.get("reply_to") or d["seller"]["email"],
                    to, content, attachment, name)
        result = _send(raw, sender, to, {"clinic_id": clinic_id, "invoice_id": head["id"], "email_id": email_id})
        if not st.update_email(head["id"], email_id, result, only_from=("sending",)):
            # The delivery event arrived before this line did: keep its status, add the rest.
            st.update_email(head["id"], email_id, {k: v for k, v in result.items() if k != "status"})
        st.transact([st.op_log(head["id"], actor, f"email_{result['status']}", document=kind, number=number, to=to,
                               failure=result.get("failure"))])
        return st.email(head["id"], email_id)
    finally:
        st.unlock_email(head["id"])


def shown(rec: dict) -> dict:
    """An email record for the app, with a sentence for anything that went wrong."""
    rec = dict(rec)
    if rec["status"] == "sending":
        if time.time() - datetime.fromisoformat(rec["created_at"]).timestamp() > STUCK_AFTER:
            rec.update({"status": "unconfirmed", "failure": "unconfirmed"})
    rec["message"] = FAILURES.get(rec.get("failure") or rec["status"], "")
    return rec


# ---------- delivery events ----------

# event -> (new status, the statuses it may replace). Events can arrive twice or out of order.
EVENTS = {
    "Delivery": ("delivered", ("sending", "sent", "delayed", "unconfirmed")),
    "DeliveryDelay": ("delayed", ("sending", "sent", "unconfirmed")),
    "Bounce": ("bounced", ("sending", "sent", "delayed", "delivered", "unconfirmed")),
    "Reject": ("failed", ("sending", "sent", "unconfirmed")),
    "Complaint": ("complained", ("sending", "sent", "delayed", "delivered", "unconfirmed")),
}


def handle_events(records: List[dict]) -> None:
    """SES delivery events, delivered by SNS. The tags are the ones `_send` put on the email."""
    for record in records:
        event = json.loads(record["Sns"]["Message"])
        kind, tags = event.get("eventType"), event.get("mail", {}).get("tags", {})
        ids = [(tags.get(k) or [""])[0] for k in ("clinic_id", "invoice_id", "email_id")]
        if kind not in EVENTS or not all(ids):
            continue
        new, allowed = EVENTS[kind]
        if kind == "Bounce" and event.get("bounce", {}).get("bounceType") == "Transient":
            new = "delayed"  # mailbox full or away: not a wrong address
            allowed = EVENTS["DeliveryDelay"][1]
        st = BillingStore(repository.ClinicRepo(ids[0]))
        failure = {"bounced": "bounced", "failed": "rejected", "complained": "complained"}.get(new, "")
        changes = {"status": new, "status_at": now_iso(), "failure": failure}
        if st.update_email(ids[1], ids[2], changes, only_from=allowed):
            st.transact([st.op_log(ids[1], {"email": "Amazon SES"}, f"email_{new}")])
