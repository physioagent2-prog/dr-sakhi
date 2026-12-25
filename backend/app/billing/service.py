"""The billing workflow: draft -> review -> issued -> payments, or cancelled with a credit note.

A draft can be edited freely. Issuing gives it the next number and freezes its lines, parties and terms for good.
From then on only the paid amount moves. A mistake is corrected by cancelling (which keeps the invoice, its number
and a credit note) and issuing a corrected copy.
"""

from datetime import date, datetime, timedelta
from typing import List, Optional

from ..repository import StaleVersion, now_iso
from . import calc, family, gst
from .calc import BillingError
from .store import BillingStore, ConditionFailed, Contention, derived_id

PAYMENT_METHODS = {"cash": "Cash", "upi": "UPI", "card": "Card", "bank_transfer": "Bank transfer", "cheque": "Cheque", "other": "Other"}
REVERSAL_REASONS = {"entry_error": "Entered by mistake", "bounced": "Payment failed or bounced",
                    "refunded": "Refunded to the patient", "moved": "Moved to another invoice"}


def not_found(what: str = "Invoice") -> BillingError:
    return BillingError("not_found", f"{what} not found", 404)


def require_head(st: BillingStore, invoice_id: str) -> dict:
    head = st.head(invoice_id)
    if head is None:
        raise not_found()
    return head


# ---------- sessions that can be billed ----------

def _session_title(session_type: Optional[str]) -> str:
    return "Assessment" if session_type == "Initial Assessment" else session_type or "Physiotherapy session"


def billable_sessions(st: BillingStore, patient_id: str) -> List[dict]:
    """Past appointments and completed treatment sessions, oldest first. One visit recorded in both places is
    listed once; `keys` are all the records it stands for, and all of them are locked when it is invoiced."""
    today = calc.today_ist().isoformat()
    rows, by_appt, by_date = [], {}, {}
    for a in st.r.list_patient_appointments(patient_id):
        if a["date"] and a["date"] <= today and a["status"] in ("Confirmed", "Completed"):
            row = {"ref": f"appt:{a['id']}", "keys": [f"appt:{a['id']}"], "date": a["date"], "time": a["time"],
                   "title": _session_title(a.get("session_type")), "assessment": _session_title(a.get("session_type")) == "Assessment",
                   "session_number": a.get("session_number"),
                   "completed": a["status"] == "Completed"}
            rows.append(row)
            by_appt[a["id"]] = row
            by_date.setdefault(a["date"], []).append(row)
    for s in st.treatment_sessions(patient_id):
        if s.get("status") != "completed":
            continue
        day = s.get("date") or _ist_day(s.get("completed_at"))
        same_day = [r for r in by_date.get(day, []) if len(r["keys"]) == 1]
        row = by_appt.get(s.get("appointment_id")) or (same_day[0] if same_day else None)
        key = f"tx:{s['id']}"
        if row:
            row["keys"].append(key)
            row["completed"] = True
        else:
            rows.append({"ref": key, "keys": [key], "date": day, "time": "", "title": "Treatment session",
                         "assessment": False, "session_number": s["number"], "completed": True})
    billed = st.billed_sessions(patient_id)
    for row in rows:
        hit = next((billed[k] for k in row["keys"] if k in billed), None)
        row["invoice_id"], row["invoice_number"] = (hit["invoice_id"], hit["invoice_number"]) if hit else ("", "")
    return sorted(rows, key=lambda r: (r["date"], r["time"]))


def _ist_day(stamp: Optional[str]) -> str:
    return datetime.fromisoformat(stamp).astimezone(calc.IST).date().isoformat() if stamp else ""


# ---------- drafts ----------

def work_out(settings: dict, data: dict) -> dict:
    """The amounts for a draft with the clinic's current settings."""
    clinic_state = settings.get("state_code", "")
    supply = data.get("place_of_supply") or clinic_state
    result = calc.calculate(data["lines"], data.get("discount"), charges_tax=settings.get("gst_mode") == "registered",
                            inter_state=bool(clinic_state) and supply != clinic_state,
                            round_to_rupee=settings.get("round_to_rupee", True))
    return {**result, "place_of_supply": supply, "state_tax_name": gst.state_tax_name(clinic_state),
            "title": gst.document_title(settings.get("gst_mode", "not_set"), [ln["tax_treatment"] for ln in data["lines"]])}


def blockers(settings: dict, clinic: dict, data: dict, worked: dict) -> List[dict]:
    """Everything that must be fixed before this draft can become an invoice."""
    out = []

    def need(ok, code: str, message: str) -> None:
        if not ok:
            out.append({"code": code, "message": message})

    mode, lines = settings.get("gst_mode", "not_set"), data["lines"]
    need(mode != "not_set", "gst_mode", "Choose the clinic's GST status in Billing settings.")
    need(clinic.get("name") and clinic.get("address") and clinic.get("phone"), "clinic", "Fill in the clinic's name, address and phone "
         "in Clinic Profile.")
    need(lines, "lines", "Add at least one session or charge.")
    problem = family.line_problem(lines)
    need(not problem, "family", problem)
    if mode == "registered":
        for n, ln in enumerate(lines, 1):
            need(ln["tax_treatment"] != "not_set", "tax", f"Line {n}: choose whether it is taxable or exempt.")
            need(ln["tax_treatment"] != "taxable" or ln["tax_rate_bp"], "tax_rate", f"Line {n}: enter the GST rate.")
            need(ln["sac"], "sac", f"Line {n}: enter the SAC or HSN code.")
        kinds = {ln["tax_treatment"] == "taxable" for ln in lines}
        need(not (data.get("buyer_gstin") and len(kinds) == 2), "mixed", "The bill-to party has a GSTIN, so taxable and exempt "
             "services need separate invoices.")
        taxed = sum(r["taxable_paise"] for r in worked["totals"]["tax_rows"])
        need(taxed < 50_000_00 or data.get("billing_address"), "address", "Taxable services of ₹50,000 or more need the patient's address.")
    return out


def _head_totals(worked: dict) -> dict:
    total = worked["totals"]["total_paise"]
    return {"title": worked["title"], "total_paise": total, "paid_paise": 0, "balance_paise": total,
            "tax_paise": worked["totals"]["tax_paise"], "payment_status": calc.payment_status(total, 0)}


def _prepared(st: BillingStore, patient: dict, data: dict) -> tuple:
    data = {**data, "billing_name": data.get("billing_name") or patient["full_name"],
            "billing_address": data.get("billing_address") or patient.get("address", "")}
    settings = st.settings()
    return data, work_out(settings, data)


def create_draft(st: BillingStore, patient: dict, data: dict, request_id: str, actor: dict, replaces: Optional[dict] = None) -> dict:
    data, worked = _prepared(st, patient, data)
    now, invoice_id = now_iso(), derived_id("invoice", request_id)
    head = {"id": invoice_id, "clinic_id": st.r.clinic_id, "patient_id": patient["id"], "patient_name": patient["full_name"],
            "status": "draft", "number": "", "invoice_date": "", "due_date": "", "replaces_id": (replaces or {}).get("id", ""),
            "replaces_number": (replaces or {}).get("number", ""), "created_at": now, "created_by": actor["user_id"],
            "updated_at": now, "version": 1, **_head_totals(worked)}
    ops = [("new", st.op_put(st.head_item(head), "attribute_not_exists(PK)")),
           ("body", st.op_put(st.body_item(invoice_id, data))),
           ("marker", st.op_put({"PK": st.patient_pk(patient["id"]), "SK": "BILLING", "type": "patient_billing"})),
           st.op_log(invoice_id, actor, "draft_created", replaces=head["replaces_number"])]

    def attempt() -> dict:
        try:
            st.transact(ops)
            return head
        except ConditionFailed:
            existing = st.head(invoice_id)
            if existing and existing["patient_id"] == patient["id"]:
                return existing  # the same request again
            raise BillingError("request_reused", "Please reload the page and try again.", 409) from None

    head = st.retry(attempt)
    st.r.keep_patient(patient["id"])
    return head


def _draft_only(head: dict) -> None:
    if head["status"] != "draft":
        raise BillingError("not_draft", "This invoice has been issued, so it can't be edited. Cancel it and make a corrected copy.", 409)


def save_draft(st: BillingStore, invoice_id: str, patient: dict, data: dict, expected: int, actor: dict) -> dict:
    old = require_head(st, invoice_id)
    _draft_only(old)
    if old["version"] != expected:
        raise StaleVersion(old)
    data, worked = _prepared(st, patient, data)
    head = {**old, **_head_totals(worked), "patient_name": patient["full_name"], "updated_at": now_iso(), "version": old["version"] + 1}
    try:
        st.transact([st.op_head(head, old), ("body", st.op_put(st.body_item(invoice_id, data))),
                     st.op_log(invoice_id, actor, "draft_saved", total_paise=head["total_paise"])])
    except (ConditionFailed, Contention):
        raise StaleVersion() from None
    return head


def delete_draft(st: BillingStore, invoice_id: str) -> dict:
    head = require_head(st, invoice_id)
    _draft_only(head)
    pk = st.inv_pk(invoice_id)
    try:
        st.transact([("head", st.op_delete(pk, "HEAD", "version = :v", {":v": head["version"]})), ("body", st.op_delete(pk, "BODY"))])
    except (ConditionFailed, Contention):
        raise StaleVersion() from None
    for item in st.t.query_partition("PK", pk, ProjectionExpression="PK, SK"):
        st.t.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})
    return head


# ---------- issue ----------

def _seller(settings: dict, profile: dict) -> dict:
    clinic, creds = profile.get("clinic") or {}, profile.get("credentials") or {}
    return {**{k: clinic.get(k, "") for k in ("name", "address", "city", "state", "pincode", "phone", "email", "website")},
            "legal_name": settings.get("legal_name", ""), "gstin": settings.get("gstin", ""),
            "gst_mode": settings.get("gst_mode"), "state_code": settings.get("state_code", ""),
            "registration_number": creds.get("registration_number", "")}


TERMS_KEYS = ("upi_id", "bank_details", "payment_instructions", "terms", "signatory_name")


def with_parties(settings: dict, profile: dict, patient: dict, data: dict, worked: dict) -> dict:
    """The full content of the document: what a preview shows, and what is frozen when it is issued."""
    return {**data, **{k: worked[k] for k in ("lines", "totals", "place_of_supply", "state_tax_name", "title")},
            "seller": _seller(settings, profile), "payment_terms": {k: settings.get(k, "") for k in TERMS_KEYS},
            "patient": {"id": patient["id"], "name": patient["full_name"], "phone": patient.get("phone", ""),
                        "email": patient.get("email") or ""}}


def issue(st: BillingStore, invoice_id: str, patient: dict, profile: dict, expected: int, actor: dict) -> dict:
    def attempt() -> dict:
        old = require_head(st, invoice_id)
        if old["status"] == "issued":
            return old  # pressed twice: the first press already issued it
        _draft_only(old)
        if old["version"] != expected:
            raise StaleVersion(old)
        settings, data = st.settings(), st.body(invoice_id)
        worked = work_out(settings, data)
        problems = blockers(settings, profile.get("clinic") or {}, data, worked)
        if problems:
            raise BillingError("not_ready", problems[0]["message"], problems=problems)
        if worked["totals"]["total_paise"] != old["total_paise"] or worked["title"] != old["title"]:
            # Billing settings changed after the review: never issue amounts nobody has seen.
            raise BillingError("review_again", "Billing settings changed since this draft was saved. Check the new amounts, "
                               "save the draft, then generate the invoice.", 409)

        today = calc.today_ist()
        number, number_ops = st.number_ops("invoice", settings["invoice_prefix"], calc.financial_year(today),
                                           settings["first_invoice_number"], invoice_id)
        sessions = {s["ref"]: s for s in billable_sessions(st, patient["id"])}
        keys = []
        for n, ln in enumerate(data["lines"], 1):
            if not ln["session_ref"]:
                continue
            session = sessions.get(ln["session_ref"])
            if session is None:
                raise BillingError("session_gone", f"Line {n}: this session is no longer on the patient's record. Remove the line "
                                   "or add it as a charge.", 409)
            if session["invoice_id"]:
                raise BillingError("session_billed", f"Line {n}: this session is already on invoice {session['invoice_number']}.", 409)
            keys += session["keys"]

        now = now_iso()
        body = {**with_parties(settings, profile, patient, data, worked), "session_keys": keys}
        head = {**old, **_head_totals(worked), "patient_name": patient["full_name"], "status": "issued", "number": number,
                "invoice_date": today.isoformat(), "due_date": (today + timedelta(days=settings.get("due_days", 0))).isoformat(),
                "issued_at": now, "issued_by": actor["user_id"], "updated_at": now, "version": old["version"] + 1}
        ops = [*number_ops, st.op_head(head, old), ("body", st.op_put(st.body_item(invoice_id, body))),
               st.op_log(invoice_id, actor, "issued", number=number, total_paise=head["total_paise"])]
        ops += [("session", st.op_put({"PK": st.patient_pk(patient["id"]), "SK": f"BILLED#{k}", "type": "billed_session",
                                       "invoice_id": invoice_id, "invoice_number": number}, "attribute_not_exists(PK)")) for k in keys]
        ops += family.start_ops(st, head, data["lines"])
        try:
            st.transact(ops)
        except ConditionFailed:
            raise Contention() from None  # someone else moved the counter, the draft or a session: look again
        return head

    return st.retry(attempt)


# ---------- payments ----------

def record_payment(st: BillingStore, invoice_id: str, data: dict, actor: dict, source: str = "manual") -> dict:
    payment_id = derived_id("payment", invoice_id, data["request_id"])
    today = calc.today_ist()
    paid_on = data.get("paid_on") or today.isoformat()
    method, reference, amount = data["method"], data.get("reference", ""), data["amount_paise"]
    if paid_on > today.isoformat():
        raise BillingError("future_date", "The payment date can't be in the future.")

    def attempt() -> dict:
        found = st.everything(invoice_id)
        if found is None:
            raise not_found()
        existing = next((p for p in found["payments"] if p["id"] == payment_id), None)
        if existing:
            if (existing["amount_paise"], existing["method"]) != (amount, method):
                raise BillingError("request_reused", "Please reload the page and enter the payment again.", 409)
            return existing  # the same request again
        old = found["head"]
        if old["status"] != "issued":
            raise BillingError("not_issued", "Payments can only be recorded on an issued invoice.", 409)
        if amount > old["balance_paise"]:
            raise BillingError("too_much", f"The balance is {calc.rupees(old['balance_paise'])}. A payment can't be more than that.", 409)
        live = [p for p in found["payments"] if p["status"] == "received"]
        if reference:
            uses = st.reference_uses(method, reference)
            if any(u["invoice_id"] == invoice_id for u in uses):
                raise BillingError("duplicate_reference", f"Reference {reference} is already recorded on this invoice.", 409)
            if uses and not data.get("confirm_duplicate"):
                raise BillingError("possible_duplicate", f"Reference {reference} is already recorded on invoice "
                                   f"{uses[0]['invoice_number']}. Record it here too only if one payment covered both.", 409)
        elif not data.get("confirm_duplicate") and any(
                (p["amount_paise"], p["method"], p["paid_on"]) == (amount, method, paid_on) for p in live):
            raise BillingError("possible_duplicate", f"A {PAYMENT_METHODS[method]} payment of {calc.rupees(amount)} on this date is "
                               "already recorded. Is this a second payment?", 409)

        settings, now = st.settings(), now_iso()
        number, ops = st.number_ops("receipt", settings["receipt_prefix"], calc.financial_year(today), 1, payment_id)
        paid = old["paid_paise"] + amount
        head = {**old, "paid_paise": paid, "balance_paise": old["total_paise"] - paid,
                "payment_status": calc.payment_status(old["total_paise"], paid), "updated_at": now, "version": old["version"] + 1}
        payment = {"id": payment_id, "invoice_id": invoice_id, "invoice_number": old["number"], "patient_id": old["patient_id"],
                   "patient_name": old["patient_name"], "receipt_number": number, "receipt_date": today.isoformat(),
                   "amount_paise": amount, "method": method, "reference": reference, "paid_on": paid_on, "note": data.get("note", ""),
                   "balance_after_paise": head["balance_paise"], "source": source, "status": "received",
                   "created_at": now, "created_by": actor["user_id"]}
        ops += [st.op_head(head, old), ("payment", st.op_put(st.payment_item(payment), "attribute_not_exists(PK)")),
                st.op_log(invoice_id, actor, "payment_recorded", receipt=number, amount_paise=amount, method=method, reference=reference)]
        if reference:
            ops.append(("reference", st.op_put({"PK": st.clinic_pk, "SK": st.reference_sk(method, reference, invoice_id),
                                                "type": "payment_reference", "invoice_id": invoice_id, "invoice_number": old["number"],
                                                "payment_id": payment_id}, "attribute_not_exists(PK)")))
        try:
            st.transact(ops)
        except ConditionFailed:
            raise Contention() from None
        return payment

    return st.retry(attempt)


def reverse_payment(st: BillingStore, invoice_id: str, payment_id: str, reason: str, note: str, actor: dict) -> dict:
    """Takes a payment off the balance. The payment and its receipt number stay in the history, marked reversed."""
    def attempt() -> dict:
        old, payment = require_head(st, invoice_id), st.payment(invoice_id, payment_id)
        if payment is None:
            raise not_found("Payment")
        if payment["status"] == "reversed":
            return payment
        now, paid = now_iso(), old["paid_paise"] - payment["amount_paise"]
        head = {**old, "paid_paise": paid, "balance_paise": old["total_paise"] - paid,
                "payment_status": calc.payment_status(old["total_paise"], paid), "updated_at": now, "version": old["version"] + 1}
        changed = {**payment, "status": "reversed", "reversed_at": now, "reversed_by": actor["user_id"], "reversal_reason": reason,
                   "reversal_note": note}
        ops = [st.op_head(head, old),
               ("payment", st.op_put(st.payment_item(changed), "attribute_exists(PK) AND #s = :r", {":r": "received"})),
               st.op_log(invoice_id, actor, "payment_reversed", receipt=payment["receipt_number"],
                         amount_paise=payment["amount_paise"], reason=REVERSAL_REASONS[reason], note=note)]
        ops[1][1]["Put"]["ExpressionAttributeNames"] = {"#s": "status"}
        if payment["reference"]:
            ops.append(("reference", st.op_delete(st.clinic_pk, st.reference_sk(payment["method"], payment["reference"], invoice_id))))
        try:
            st.transact(ops)
        except ConditionFailed:
            raise Contention() from None
        return changed

    return st.retry(attempt)


# ---------- cancel and correct ----------

def cancel(st: BillingStore, invoice_id: str, reason: str, expected: int, actor: dict) -> dict:
    def attempt() -> dict:
        old = require_head(st, invoice_id)
        if old["status"] == "cancelled":
            return old
        if old["status"] != "issued":
            raise BillingError("not_issued", "Only an issued invoice can be cancelled. Delete the draft instead.", 409)
        if old["paid_paise"]:
            raise BillingError("has_payments", "This invoice has payments. Reverse each payment first (refunded, or moved to the "
                               "corrected invoice), then cancel.", 409)
        if old["version"] != expected:
            raise StaleVersion(old)
        settings, body, today, now = st.settings(), st.body(invoice_id), calc.today_ist(), now_iso()
        number, ops = st.number_ops("credit_note", settings["credit_note_prefix"], calc.financial_year(today), 1, invoice_id)
        note = {"number": number, "date": today.isoformat(), "reason": reason, "invoice_id": invoice_id, "invoice_number": old["number"],
                "invoice_date": old["invoice_date"], "total_paise": old["total_paise"], "created_at": now, "created_by": actor["user_id"]}
        head = {**old, "status": "cancelled", "balance_paise": 0, "payment_status": "cancelled", "cancelled_at": now,
                "cancelled_by": actor["user_id"], "cancel_reason": reason, "credit_note_number": number, "updated_at": now,
                "version": old["version"] + 1}
        ops += [st.op_head(head, old),
                ("note", st.op_put({"PK": st.inv_pk(invoice_id), "SK": "CREDITNOTE", "type": "credit_note", **note},
                                   "attribute_not_exists(PK)")),
                st.op_log(invoice_id, actor, "cancelled", credit_note=number, reason=reason)]
        ops += [("session", st.op_delete(st.patient_pk(old["patient_id"]), f"BILLED#{k}", "attribute_not_exists(PK) OR invoice_id = :i",
                                         {":i": invoice_id})) for k in body.get("session_keys", [])]
        ops += family.cancel_ops(st, invoice_id)
        try:
            st.transact(ops)
        except ConditionFailed:
            raise Contention() from None
        return head

    return st.retry(attempt)


DRAFT_KEYS = ("discount", "place_of_supply", "billing_name", "billing_address", "buyer_gstin", "notes")
LINE_KEYS = ("service_id", "description", "category", "kind", "date", "session_ref", "sac", "quantity", "rate_paise",
             "discount_paise", "tax_treatment")


def corrected_copy(st: BillingStore, invoice_id: str, patient: dict, actor: dict) -> dict:
    """A new draft with the cancelled invoice's lines. Asking twice opens the same draft."""
    head = require_head(st, invoice_id)
    if head["status"] != "cancelled":
        raise BillingError("not_cancelled", "Cancel the invoice first, then make a corrected copy.", 409)
    body, live = st.body(invoice_id), {s["id"]: s for s in st.services()}
    lines = [{**{k: ln.get(k) for k in LINE_KEYS},
              "tax_rate_bp": ln.get("tax_rate_bp") or live.get(ln.get("service_id"), {}).get("tax_rate_bp", 0)} for ln in body["lines"]]
    data = {**{k: body.get(k) for k in DRAFT_KEYS}, "lines": lines}
    return create_draft(st, patient, data, f"correct-{invoice_id}", actor, replaces=head)


# ---------- reading ----------

def other_dues(st: BillingStore, patient_id: str, invoice_id: str = "") -> List[dict]:
    return [{k: h[k] for k in ("id", "number", "invoice_date", "total_paise", "paid_paise", "balance_paise")}
            for h in st.list_patient_heads(patient_id) if h["status"] == "issued" and h["balance_paise"] > 0 and h["id"] != invoice_id]


def document(st: BillingStore, found: dict, patient: dict, profile: dict) -> dict:
    """Everything a screen or a PDF needs. A draft uses today's settings, an issued invoice its frozen copy."""
    head, body = found["head"], found["body"]
    if head["status"] == "draft":
        settings = st.settings()
        worked = work_out(settings, body)
        body = {**with_parties(settings, profile, patient, body, worked),
                "blockers": blockers(settings, profile.get("clinic") or {}, body, worked)}
    dues = other_dues(st, head["patient_id"], head["id"]) if head["status"] != "cancelled" else []
    return {**body, "head": head, "payments": found["payments"], "credit_note": found["credit_note"], "other_dues": dues,
            "other_dues_paise": sum(d["balance_paise"] for d in dues),
            "payable_paise": head["balance_paise"] + sum(d["balance_paise"] for d in dues)}


def summary(st: BillingStore) -> dict:
    today: date = calc.today_ist()
    week, month = today - timedelta(days=today.weekday()), today.replace(day=1)
    received = [p for p in st.list_payments(min(week, month).isoformat()) if p["status"] == "received"]
    heads = st.list_heads()
    issued = [h for h in heads if h["status"] == "issued"]

    def since(day: date) -> int:
        return sum(p["amount_paise"] for p in received if p["paid_on"] >= day.isoformat())

    def count(rows: List[dict], key: str, value: str) -> int:
        return sum(1 for h in rows if h[key] == value)

    return {"received_today_paise": since(today), "received_week_paise": since(week), "received_month_paise": since(month),
            "outstanding_paise": sum(h["balance_paise"] for h in issued),
            "invoices": len(issued), "paid": count(issued, "payment_status", "paid"),
            "partially_paid": count(issued, "payment_status", "partially_paid"), "unpaid": count(issued, "payment_status", "unpaid"),
            "overdue": sum(1 for h in issued if h["balance_paise"] > 0 and h["due_date"] < today.isoformat()),
            "drafts": count(heads, "status", "draft"), "cancelled": count(heads, "status", "cancelled")}
