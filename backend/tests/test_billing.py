"""Billing: GST arithmetic, invoices, payments, duplicates, cancellation, PDFs, emails and clinic isolation.

The amounts are made up for the tests. Amazon SES is moto's stand-in: no email leaves the machine."""

import io
import json
import threading
import time
from datetime import date, timedelta
from email import message_from_bytes, policy

import boto3
import pytest
from botocore.client import BaseClient
from botocore.exceptions import ClientError, ReadTimeoutError
from PIL import Image
from pypdf import PdfReader

from app import repository
from app.billing import calc, family, gst, mailer
from app.config import get_settings
from app.lambda_handler import handler
from tests.test_security import bearer, device, login, signup

GSTIN = "24AAACC1206D1ZM"  # Gujarat; format and check digit are valid
FROM = "billing@sender.example"
API = "/api/billing"
CLINIC = {
    "clinic": {"name": "Sakhi Physio", "type": "Physiotherapy clinic", "address": "12 MG Road", "city": "Surat", "state": "Gujarat",
               "pincode": "395001", "phone": "+91 98765 43210", "email": "care@sakhi.example", "working_days": ["Mon"],
               "opening_time": "09:00", "closing_time": "19:00"},
    "services": {"selected": ["Orthopaedic"], "custom": []}, "infrastructure": {"treatment_rooms": 1},
    "staff_counts": {"physiotherapists": 1},
}
_n = iter(range(10**6))


def rid() -> str:
    return f"request-{next(_n):06d}"


def line(name="Physiotherapy session", rate=70000, **kw):
    return {"description": name, "rate_paise": rate, "sac": "999314", "tax_treatment": "exempt", **kw}


def taxable(name="Wellness massage", rate=100000, bp=500, **kw):
    return line(name, rate, sac="999723", tax_treatment="taxable", tax_rate_bp=bp, **kw)


class Clinic:
    """One clinic's calls, checked."""

    def __init__(self, c, auth):
        self.c, self.auth = c, auth
        self.ok("PUT", "/api/clinic/profile", CLINIC)

    def call(self, method, path, body=None):
        return self.c.request(method, path if path.startswith("/api") else API + path, headers=self.auth, json=body)

    def ok(self, method, path, body=None):
        r = self.call(method, path, body)
        assert r.status_code < 300, f"{method} {path}: {r.status_code} {r.text}"
        return r.json() if "json" in r.headers.get("content-type", "") else r.content

    def fails(self, code, method, path, body=None):
        r = self.call(method, path, body)
        assert r.status_code >= 400, r.text
        assert r.json()["detail"]["code"] == code, r.text
        return r

    def settings(self, **kw):
        current = self.ok("GET", "/settings")["settings"]
        return self.ok("PUT", "/settings", {**current, "gst_mode": "unregistered", **kw})

    def patient(self, name="Asha Mehta", email="asha@patient.example", **kw):
        return self.ok("POST", "/api/patients", {"full_name": name, "email": email, "phone": "+91 90000 00000", 
                                                "address": "4 Ring Road, Surat", **kw})

    def draft(self, patient, lines, **kw):
        return self.ok("POST", "/invoices", {"patient_id": patient["id"], "request_id": rid(), "lines": lines, **kw})

    def issue(self, d):
        return self.ok("POST", f"/invoices/{d['head']['id']}/issue", {"version": d["head"]["version"]})

    def invoice(self, patient, lines, **kw):
        return self.issue(self.draft(patient, lines, **kw))

    def pay(self, inv, amount, method="cash", **kw):
        body = {"request_id": rid(), "amount_paise": amount, "method": method, **kw}
        return self.ok("POST", f"/invoices/{inv['head']['id']}/payments", body)

    def session(self, patient, days_ago=1, time_="10:00", status="Confirmed", number=1):
        day = (calc.today_ist() - timedelta(days=days_ago)).isoformat()
        a = self.ok("POST", "/api/appointments", {"patient_id": patient["id"], "date": day, "time": time_, "session_number": number,
                                                  "session_type": "Follow-up", "status": "Confirmed"})
        if status != "Confirmed":
            self.ok("PATCH", f"/api/appointments/{a['id']}", {"status": status})
        return a


@pytest.fixture
def clinic(client, auth):
    return Clinic(client, auth)


@pytest.fixture
def ready(clinic):
    clinic.settings()
    return clinic


@pytest.fixture
def ses(ready, monkeypatch):
    """Email switched on, with a verified sender."""
    monkeypatch.setenv("SES_FROM_EMAIL", FROM)
    get_settings.cache_clear()
    mailer._client.cache_clear()
    mailer._status_cache.clear()
    boto3.client("ses", region_name="ap-southeast-2").verify_email_identity(EmailAddress=FROM)
    # moto has no GetAccount: this is the answer of an account that is still in the sandbox.
    monkeypatch.setattr(mailer._client(), "get_account", lambda: {"ProductionAccessEnabled": False}, raising=False)
    yield mailer._client()
    monkeypatch.undo()
    get_settings.cache_clear()
    mailer._client.cache_clear()
    mailer._status_cache.clear()


def text_of(pdf: bytes) -> str:
    return " ".join(" ".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf)).pages).split())


# ---------- arithmetic ----------

def work(lines, discount=None, tax=True, inter=False, rounding=False):
    return calc.calculate(lines, discount, charges_tax=tax, inter_state=inter, round_to_rupee=rounding)["totals"]


def test_gst_is_split_in_two_halves_within_a_state_and_is_one_igst_across_states():
    lines = [{"rate_paise": 100000, "quantity": 2, "tax_treatment": "taxable", "tax_rate_bp": 1800, "sac": "1"},
             {"rate_paise": 70000, "quantity": 1, "tax_treatment": "exempt", "tax_rate_bp": 0, "sac": "2"}]
    t = work(lines)
    assert (t["cgst_paise"], t["sgst_paise"], t["igst_paise"], t["total_paise"]) == (18000, 18000, 0, 306000)
    t = work(lines, inter=True)
    assert (t["cgst_paise"], t["sgst_paise"], t["igst_paise"], t["total_paise"]) == (0, 0, 36000, 306000)
    assert work(lines, tax=False)["total_paise"] == 270000  # a clinic without GST never adds tax


def test_discount_comes_off_before_tax_and_nothing_is_lost_to_rounding():
    lines = [{"rate_paise": r, "quantity": 1, "tax_treatment": "taxable", "tax_rate_bp": 500, "sac": "1"} for r in (33333, 33333, 33334)]
    t = work(lines, {"type": "amount", "value": 10001})
    assert t["invoice_discount_paise"] == 10001 and t["taxable_paise"] == 100000 - 10001
    result = calc.calculate(lines, {"type": "percent", "value": 1000}, charges_tax=True, inter_state=False, round_to_rupee=True)
    assert sum(ln["invoice_discount_paise"] for ln in result["lines"]) == 10000
    t = result["totals"]
    assert t["total_paise"] % 100 == 0 and t["total_paise"] == t["taxable_paise"] + t["tax_paise"] + t["round_off_paise"]


@pytest.mark.parametrize("lines,discount", [
    ([{"rate_paise": 100, "quantity": 1, "discount_paise": 101}], None),
    ([{"rate_paise": 100, "quantity": 1}], {"type": "amount", "value": 101}),
])
def test_discount_can_not_be_more_than_the_amount(lines, discount):
    with pytest.raises(calc.BillingError):
        work(lines, discount)


def test_wording_and_dates():
    assert calc.rupees(1234567890) == "₹1,23,45,678.90" and calc.rupees(-50) == "-₹0.50" and calc.rupees(99900) == "₹999.00"
    assert calc.amount_in_words(12345650) == "Rupees one lakh twenty-three thousand four hundred fifty-six and fifty paise only"
    assert calc.amount_in_words(0) == "Rupees zero only"
    assert calc.financial_year(date(2027, 3, 31)) == "26-27" and calc.financial_year(date(2027, 4, 1)) == "27-28"
    assert calc.financial_year(date(2100, 1, 1)) == "99-00"
    assert calc.percent(250) == "2.5%" and calc.percent(1800) == "18%"


def test_gstin_and_document_titles():
    assert gst.gstin_ok(GSTIN)
    for bad in ("", GSTIN[:-1] + "A", "99" + GSTIN[2:], GSTIN.lower(), GSTIN + "1"):
        assert not gst.gstin_ok(bad), bad
    titles = [gst.document_title("registered", t) for t in (["taxable"], ["exempt", "nil_rated"], ["taxable", "exempt"])]
    assert titles == ["Tax Invoice", "Bill of Supply", "Invoice-cum-Bill of Supply"]
    assert gst.document_title("unregistered", ["taxable"]) == "Invoice"
    assert gst.document_title("composition", ["taxable"]) == "Bill of Supply"


# ---------- settings and prices ----------

def test_gst_status_must_be_chosen_and_is_never_assumed(clinic):
    s = clinic.ok("GET", "/settings")
    assert s["settings"]["gst_mode"] == "not_set" and not s["saved"] and not s["email"]["enabled"]
    d = clinic.draft(clinic.patient(), [line()])
    assert [b["code"] for b in d["blockers"]] == ["gst_mode"]
    clinic.fails("not_ready", "POST", f"/invoices/{d['head']['id']}/issue", {"version": 1})


def test_settings_are_checked(clinic):
    for bad in ({"gst_mode": "registered"}, {"gst_mode": "registered", "gstin": GSTIN[:-1] + "A"}, {"invoice_prefix": "TOOLONG"},
                {"invoice_prefix": "RCT"}, {"upi_id": "nope"}, {"reply_to": "nope"}):
        assert clinic.call("PUT", "/settings", bad).status_code == 422, bad
    saved = clinic.settings(gst_mode="registered", gstin=GSTIN.lower(), sender_name="Sakhi\r\nBcc: x@y.z")
    assert saved["state_code"] == "24" and saved["gstin"] == GSTIN and "\n" not in saved["sender_name"]
    clinic.fails("stale_version", "PUT", "/settings", {"gst_mode": "unregistered", "version": 7})


def test_price_list(clinic):
    s = clinic.ok("POST", "/services", {"name": "Session", "rate_paise": 70000, "tax_treatment": "exempt", "sac": "999314",
                                        "tax_rate_bp": 1800})
    assert s["tax_rate_bp"] == 0  # an exempt service has no rate
    assert clinic.call("POST", "/services", {"name": "x", "rate_paise": 1, "tax_treatment": "taxable"}).status_code == 422
    clinic.ok("PUT", f"/services/{s['id']}", {**s, "rate_paise": 80000})
    clinic.fails("stale_version", "PUT", f"/services/{s['id']}", {**s, "rate_paise": 90000})
    assert [x["rate_paise"] for x in clinic.ok("GET", "/services") if x["active"]] == [80000]


# ---------- standard fees and the yearly family plan ----------

def move_better(clinic):
    clinic.ok("PUT", "/api/clinic/profile", {**CLINIC, "clinic": {**CLINIC["clinic"], "name": "Move Better Physiotherapy"}})
    clinic.settings()
    return clinic


def fees(clinic):
    return {s["id"]: s for s in clinic.ok("GET", "/services")}


def year_line(**kw):
    return line("Yearly family plan", 1200000, service_id="fee-family-year", kind="charge", **kw)


def test_standard_fees_are_set_from_the_start_and_can_be_changed(clinic):
    assert not any(f["active"] or f["rate_paise"] for f in fees(clinic).values())  # another clinic never gets Move Better's fees
    move_better(clinic)
    assert {k: (f["rate_paise"], f["active"]) for k, f in fees(clinic).items()} == {
        "fee-assessment": (20000, True), "fee-session": (100000, True), "fee-family-year": (1200000, True)}
    first = fees(clinic)["fee-session"]
    clinic.ok("PUT", "/services/fee-session", {**first, "rate_paise": 110000})
    clinic.fails("stale_version", "PUT", "/services/fee-session", first)
    assert fees(clinic)["fee-session"]["rate_paise"] == 110000 and len(fees(clinic)) == 3
    clinic.fails("stale_version", "PUT", "/services/unknown", first)


def test_a_family_plan_starts_with_its_invoice_and_covers_the_family(clinic):
    move_better(clinic)
    asha, ravi = clinic.patient(), clinic.patient("Ravi Mehta", "ravi@patient.example")
    day = calc.today_ist().isoformat()
    for p, kind, at in ((ravi, "Assessment", "10:00"), (ravi, "Follow-up", "11:00")):
        clinic.ok("POST", "/api/appointments", {"patient_id": p["id"], "date": day, "time": at, "session_type": kind,
                                                "status": "Confirmed"})
    draft = clinic.draft(asha, [year_line(quantity=2)])
    assert [b["code"] for b in draft["blockers"]] == ["family"]
    draft = clinic.draft(asha, [year_line()])
    assert clinic.ok("GET", f"/patients/{asha['id']}")["family_plans"] == []  # a draft starts nothing
    inv = clinic.issue(draft)
    plan = clinic.ok("GET", f"/patients/{asha['id']}")["family_plans"][0]
    start = calc.today_ist()
    assert plan["starts_on"] == start.isoformat() and plan["running"] and [m["full_name"] for m in plan["members"]] == ["Asha Mehta"]
    assert 364 <= (date.fromisoformat(plan["ends_on"]) - start).days <= 365

    url = f"/family-plans/{plan['id']}/members"
    clinic.fails("not_found", "PUT", url, {"members": ["nobody"], "version": plan["version"]})
    saved = clinic.ok("PUT", url, {"members": [ravi["id"]], "version": plan["version"]})
    assert [m["full_name"] for m in saved["members"]] == ["Asha Mehta", "Ravi Mehta"]  # the buyer always stays on it
    clinic.fails("stale_version", "PUT", url, {"members": [], "version": plan["version"]})
    assert [p["holder_name"] for p in clinic.ok("GET", "/family-plans")] == ["Asha Mehta"]
    visits = {s["title"]: s["covered"] for s in clinic.ok("GET", f"/patients/{ravi['id']}")["sessions"]}
    assert visits == {"Assessment": True, "Follow-up": True}

    # A corrected invoice keeps the plan's dates and family; a renewal follows on the old plan.
    clinic.ok("POST", f"/invoices/{inv['head']['id']}/cancel", {"reason": "Wrong address", "version": inv["head"]["version"]})
    assert clinic.ok("GET", f"/patients/{ravi['id']}")["family_plans"] == [] and clinic.ok("GET", "/family-plans") == []
    clinic.issue(clinic.ok("POST", f"/invoices/{inv['head']['id']}/correct"))
    again = clinic.ok("GET", f"/patients/{ravi['id']}")["family_plans"][0]
    assert (again["starts_on"], len(again["members"])) == (plan["starts_on"], 2)
    clinic.ok("PUT", "/services/fee-family-year", {**fees(clinic)["fee-family-year"], "covers": "assessment"})
    clinic.invoice(asha, [year_line()])
    new = clinic.ok("GET", f"/patients/{ravi['id']}")["family_plans"][0]
    assert date.fromisoformat(new["starts_on"]) == date.fromisoformat(plan["ends_on"]) + timedelta(days=1)
    assert new["covers"] == "assessment" and again["covers"] == "all" and len(new["members"]) == 2


def test_a_family_plan_lasts_twelve_months():
    assert family._a_year_on(date(2026, 12, 25)) == date(2027, 12, 24)
    assert family._a_year_on(date(2028, 2, 29)) == date(2029, 2, 28)
    plan = {"status": "active", "starts_on": "2026-01-01", "ends_on": "2026-12-31", "covers": "all"}
    assert family.covers(plan, "2026-12-31", False) and not family.covers(plan, "2027-01-01", True)
    plan["covers"] = "assessment"
    assert family.covers(plan, "2026-06-01", True) and not family.covers(plan, "2026-06-01", False)


def test_the_fee_agreed_in_the_treatment_plan_is_offered(ready):
    p = ready.patient()
    repo = repository.ClinicRepo(ready.ok("GET", "/api/auth/me")["clinic_id"])
    assert ready.ok("GET", f"/patients/{p['id']}")["agreed_fee_paise"] == 0
    for n, fee, at in ((1, 80000, "2026-02-01"), (2, 90000, "2026-01-01")):
        repo._put({"PK": f"{repo.p}#PATIENT#{p['id']}", "SK": f"TXPLAN#a000{n}", "id": f"a000{n}", "content": "private",
                   "care": {"fee_paise": fee, "approved_at": at}})
    repo._put({"PK": f"{repo.p}#PATIENT#{p['id']}", "SK": "TXPLAN#a0003", "id": "a0003", "care": None})
    assert ready.ok("GET", f"/patients/{p['id']}")["agreed_fee_paise"] == 80000


# ---------- Google review ----------

def test_the_review_link_is_the_clinics_own_and_can_be_changed(clinic):
    def link():
        return clinic.ok("GET", "/settings")["settings"]["review_url"]
    assert link() == ""
    clinic.settings()  # saving the form without touching the link chooses nothing
    clinic.ok("PUT", "/api/clinic/profile", {**CLINIC, "clinic": {**CLINIC["clinic"], "name": "Move Better Physiotherapy"}})
    assert link().startswith("https://")
    clinic.settings(review_url="https://g.page/r/abc/review")
    assert link() == "https://g.page/r/abc/review"
    clinic.settings(review_url="")
    assert link() == ""  # switched off stays off
    for bad in ("javascript:alert(1)", "http://g.page/r", "https://x y.com", 'https://g.page/"><b>é'):
        assert clinic.call("PUT", "/settings", {"gst_mode": "unregistered", "version": 2, "review_url": bad}).status_code == 422


def test_every_pdf_ends_with_the_review_link(ready):
    ready.settings(review_url="https://g.page/r/abc/review")
    inv = ready.invoice(ready.patient(), [line()])
    base = f"/invoices/{inv['head']['id']}"
    paid = ready.pay(inv, 70000)["payment"]
    ready.ok("POST", f"{base}/payments/{paid['id']}/reverse", {"reason": "entry_error", "note": "test"})
    head = ready.ok("GET", base)["head"]
    ready.ok("POST", f"{base}/cancel", {"reason": "Wrong patient", "version": head["version"]})
    for path in (f"{base}/pdf", f"{base}/payments/{paid['id']}/receipt", f"{base}/credit-note"):
        content = ready.ok("GET", path)
        page = PdfReader(io.BytesIO(content)).pages[-1]
        assert "Rate us on Google" in text_of(content) and len(page.images) >= 1
        assert {a.get_object()["/A"]["/URI"] for a in page["/Annots"]} == {"https://g.page/r/abc/review"}
    ready.settings(review_url="")
    assert "Google" not in text_of(ready.ok("GET", f"{base}/pdf"))


def test_logo(clinic):
    picture = io.BytesIO()
    Image.new("RGB", (80, 40), "teal").save(picture, "PNG")
    put = lambda data: clinic.c.put(API + "/logo", headers=clinic.auth, content=data)  # noqa: E731
    assert put(b"<svg onload=x>").status_code == 415 and put(picture.getvalue()[:60]).status_code == 415
    assert put(b"\x89PNG" + b"0" * 70000).status_code == 413
    assert put(picture.getvalue()).status_code == 204
    r = clinic.c.get(API + "/logo", headers=clinic.auth)
    assert r.content == picture.getvalue() and "no-store" in r.headers["cache-control"]
    clinic.settings()
    inv = clinic.invoice(clinic.patient(), [line()])
    assert len(PdfReader(io.BytesIO(clinic.ok("GET", f"/invoices/{inv['head']['id']}/pdf"))).pages[0].images) == 1


# ---------- from sessions to an issued invoice ----------

def test_sessions_are_billed_once_and_only_when_issued(ready):
    p = ready.patient()
    done, upcoming = ready.session(p, 3, status="Completed"), ready.session(p, -3)
    ready.session(p, 2)
    rows = ready.ok("GET", f"/patients/{p['id']}")["sessions"]
    assert [(r["completed"], r["invoice_id"]) for r in rows] == [(True, ""), (False, "")] and upcoming["id"] not in json.dumps(rows)
    item = line(session_ref=rows[0]["ref"], date=rows[0]["date"])
    assert rows[0]["ref"] == f"appt:{done['id']}"
    one, two = ready.draft(p, [item]), ready.draft(p, [item])
    issued = ready.issue(one)
    assert ready.ok("GET", f"/patients/{p['id']}")["sessions"][0]["invoice_number"] == issued["head"]["number"]
    r = ready.fails("session_billed", "POST", f"/invoices/{two['head']['id']}/issue", {"version": 1})
    assert issued["head"]["number"] in r.json()["detail"]["message"]
    assert ready.call("POST", "/invoices", {"patient_id": p["id"], "request_id": rid(), "lines": [item, item]}).status_code == 422


def test_a_visit_recorded_as_appointment_and_treatment_session_is_one_line(ready):
    p, today = ready.patient(), calc.today_ist().isoformat()
    ready.session(p, 0, time_="00:00")
    repo = repository.ClinicRepo(ready.ok("GET", "/api/auth/me")["clinic_id"])
    for n, day in ((1, today), (2, "2026-01-05")):
        repo._put({"PK": f"{repo.p}#PATIENT#{p['id']}", "SK": f"TXS#a0001#{n:03d}", "id": f"a0001-s{n:03d}", "plan_id": "a0001", 
                   "number": n, "date": day, "status": "completed", "progress": {"patient_feedback": "private note"}})
    answer = ready.ok("GET", f"/patients/{p['id']}")
    assert [r["keys"].__len__() for r in answer["sessions"]] == [1, 2] and "private note" not in json.dumps(answer)
    ready.invoice(p, [line(session_ref=answer["sessions"][1]["ref"])])
    assert [bool(r["invoice_id"]) for r in ready.ok("GET", f"/patients/{p['id']}")["sessions"]] == [False, True]


def test_registered_clinic_needs_tax_details_on_every_line(clinic):
    clinic.settings(gst_mode="registered", gstin=GSTIN)
    p = clinic.patient()
    d = clinic.draft(p, [line(tax_treatment="not_set", sac=""), taxable(bp=0)])
    assert [b["code"] for b in d["blockers"]] == ["tax", "sac", "tax_rate"]
    d = clinic.draft(p, [line(), taxable()], buyer_gstin=GSTIN)
    assert [b["code"] for b in d["blockers"]] == ["mixed"]
    d = clinic.invoice(p, [line(quantity=2), taxable()], discount={"type": "percent", "value": 1000, "reason": "Senior citizen"})
    t = d["totals"]
    assert d["title"] == "Invoice-cum-Bill of Supply" and t["gross_paise"] == 240000 and t["discount_paise"] == 24000
    assert (t["cgst_paise"], t["sgst_paise"], t["total_paise"]) == (2250, 2250, 220500)
    other = clinic.invoice(p, [taxable()], place_of_supply="27")
    assert (other["totals"]["igst_paise"], other["totals"]["cgst_paise"], other["title"]) == (5000, 0, "Tax Invoice")


def test_union_territory_and_composition(clinic):
    chandigarh = next(f"04AAACC1206D1Z{c}" for c in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ" if gst.gstin_ok(f"04AAACC1206D1Z{c}"))
    clinic.settings(gst_mode="registered", gstin=chandigarh)
    d = clinic.invoice(clinic.patient(), [taxable()])
    assert d["state_tax_name"] == "UTGST" and "UTGST" in text_of(clinic.ok("GET", f"/invoices/{d['head']['id']}/pdf"))
    clinic.settings(gst_mode="composition", gstin=GSTIN)
    d = clinic.invoice(clinic.patient(), [taxable()])
    assert d["title"] == "Bill of Supply" and d["totals"]["tax_paise"] == 0
    assert "not eligible to collect tax on supplies" in text_of(clinic.ok("GET", f"/invoices/{d['head']['id']}/pdf"))


def test_numbers_run_without_gaps_and_an_issued_invoice_is_frozen(ready):
    ready.settings(invoice_prefix="DS", first_invoice_number=41)
    p, fy = ready.patient(), calc.financial_year(calc.today_ist())
    d = ready.draft(p, [line()])
    first = ready.issue(d)
    assert first["head"]["number"] == f"DS/{fy}/0041" and len(first["head"]["number"]) <= 16
    assert ready.issue(d)["head"]["number"] == first["head"]["number"]  # pressed twice
    assert ready.invoice(p, [line()])["head"]["number"] == f"DS/{fy}/0042"
    url = f"/invoices/{first['head']['id']}"
    ready.fails("not_draft", "PUT", url, {"lines": [line(rate=1)], "version": first["head"]["version"]})
    ready.fails("not_draft", "DELETE", url)
    ready.settings(terms="New terms")
    ready.ok("PATCH", f"/api/patients/{p['id']}", {"full_name": "Asha New Name"})
    after = ready.ok("GET", url)
    assert after["billing_name"] == "Asha Mehta" and after["payment_terms"]["terms"] == "" and after["lines"] == first["lines"]


def test_amounts_must_be_the_reviewed_ones(ready):
    d = ready.draft(ready.patient(), [taxable()])
    url = f"/invoices/{d['head']['id']}"
    d2 = ready.ok("PUT", url, {"lines": [taxable(rate=120000)], "version": 1})
    ready.fails("stale_version", "POST", url + "/issue", {"version": 1})
    ready.settings(gst_mode="registered", gstin=GSTIN)
    ready.fails("review_again", "POST", url + "/issue", {"version": d2["head"]["version"]})
    d3 = ready.ok("PUT", url, {"lines": [taxable(rate=120000)], "version": 2})
    assert ready.issue(d3)["head"]["total_paise"] == 126000


def test_draft_is_made_once_can_be_deleted_and_uses_no_number(ready):
    p = ready.patient()
    body = {"patient_id": p["id"], "request_id": rid(), "lines": [line()]}
    a, b = ready.ok("POST", "/invoices", body), ready.ok("POST", "/invoices", body)
    assert a["head"]["id"] == b["head"]["id"] and ready.ok("GET", "/invoices")["total"] == 1
    assert ready.call("DELETE", f"/invoices/{a['head']['id']}").status_code == 204
    assert ready.call("GET", f"/invoices/{a['head']['id']}").status_code == 404
    assert ready.invoice(p, [line()])["head"]["number"].endswith("/0001")


def test_a_billed_patient_is_never_deleted_with_a_cancelled_appointment(ready):
    p = ready.patient()
    a = ready.session(p, -5)
    ready.invoice(p, [line()])
    ready.ok("DELETE", f"/api/appointments/{a['id']}")
    assert p["id"] in [x["id"] for x in ready.ok("GET", "/api/patients")]


# ---------- payments ----------

def test_part_payments_then_paid_with_receipts_and_history(ready):
    inv = ready.invoice(ready.patient(), [line(quantity=3)])
    assert (inv["head"]["payment_status"], inv["head"]["balance_paise"]) == ("unpaid", 210000)
    a = ready.pay(inv, 100000, "upi", reference="UTR 1234")
    assert (a["invoice"]["head"]["payment_status"], a["invoice"]["head"]["balance_paise"]) == ("partially_paid", 110000)
    ready.fails("too_much", "POST", f"/invoices/{inv['head']['id']}/payments",
                {"request_id": rid(), "amount_paise": 110001, "method": "cash"})
    b = ready.pay(inv, 110000, "cash", note="Front desk")
    head = b["invoice"]["head"]
    assert (head["payment_status"], head["balance_paise"], head["paid_paise"]) == ("paid", 0, 210000)
    assert [p["payment"]["receipt_number"][-4:] for p in (a, b)] == ["0001", "0002"]
    assert [x["action"] for x in b["invoice"]["log"]] == ["draft_created", "issued", "payment_recorded", "payment_recorded"]
    s = ready.ok("GET", "/summary")
    assert (s["received_today_paise"], s["received_month_paise"], s["outstanding_paise"], s["paid"]) == (210000, 210000, 0, 1)
    assert len(ready.ok("GET", "/payments")) == 2


def test_the_same_payment_is_never_recorded_twice(ready):
    p = ready.patient()
    inv, other = ready.invoice(p, [line(quantity=5)]), ready.invoice(p, [line()])
    url = f"/invoices/{inv['head']['id']}/payments"
    body = {"request_id": rid(), "amount_paise": 50000, "method": "upi", "reference": "UTR-99"}
    first, again = ready.ok("POST", url, body), ready.ok("POST", url, body)
    assert first["payment"] == again["payment"] and again["invoice"]["head"]["paid_paise"] == 50000
    ready.fails("request_reused", "POST", url, {**body, "amount_paise": 1})
    ready.fails("duplicate_reference", "POST", url, {**body, "request_id": rid(), "reference": "utr 99", "confirm_duplicate": True})
    ready.fails("possible_duplicate", "POST", f"/invoices/{other['head']['id']}/payments", {**body, "request_id": rid()})
    ready.pay(other, 20000, "upi", reference="UTR-99", confirm_duplicate=True)  # one transfer for two invoices
    ready.pay(inv, 10000)
    ready.fails("possible_duplicate", "POST", url, {"request_id": rid(), "amount_paise": 10000, "method": "cash"})
    ready.pay(inv, 10000, confirm_duplicate=True)
    tomorrow = (calc.today_ist() + timedelta(days=1)).isoformat()
    ready.fails("future_date", "POST", url, {"request_id": rid(), "amount_paise": 1, "method": "cash", "paid_on": tomorrow})


def test_two_people_at_once(ready, monkeypatch):
    """Same payment pressed twice, different payments together, and invoices issued together."""
    p = ready.patient()
    inv = ready.invoice(p, [line(rate=1000000)])
    drafts = [ready.draft(p, [line()]) for _ in range(4)]
    url, same, answers = f"/invoices/{inv['head']['id']}/payments", rid(), []

    # Each DynamoDB call is atomic on AWS. moto rolls a refused transaction back by restoring the whole table, which would
    # undo another thread's write, so the calls (not the requests) take turns here.
    one_call, real = threading.Lock(), BaseClient._make_api_call

    def atomic(self, *args):
        with one_call:
            return real(self, *args)

    monkeypatch.setattr(BaseClient, "_make_api_call", atomic)

    def run(path, body):
        answers.append(ready.call("POST", path, body))

    jobs = [(url, {"request_id": same, "amount_paise": 700, "method": "cash"})] * 3
    jobs += [(url, {"request_id": rid(), "amount_paise": 1000 + n, "method": "cash"}) for n in range(4)]
    jobs += [(f"/invoices/{d['head']['id']}/issue", {"version": 1}) for d in drafts]
    threads = [threading.Thread(target=run, args=j) for j in jobs]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert [r.status_code for r in answers if r.status_code >= 300] == []
    after = ready.ok("GET", f"/invoices/{inv['head']['id']}")
    assert after["head"]["paid_paise"] == 700 + sum(1000 + n for n in range(4)) and len(after["payments"]) == 5
    assert sorted(x["receipt_number"][-4:] for x in after["payments"]) == ["0001", "0002", "0003", "0004", "0005"]
    assert sorted(h["number"][-4:] for h in ready.ok("GET", "/invoices")["invoices"]) == ["0001", "0002", "0003", "0004", "0005"]


def test_earlier_dues_show_on_the_next_invoice(ready):
    p = ready.patient()
    first = ready.invoice(p, [line()])
    ready.pay(first, 20000)
    second = ready.invoice(p, [line(rate=90000)])
    assert (second["other_dues_paise"], second["payable_paise"]) == (50000, 140000)
    text = text_of(ready.ok("GET", f"/invoices/{second['head']['id']}/pdf"))
    assert "Earlier unpaid invoices 500.00" in text and "Total payable ₹1,400.00" in text


# ---------- reverse, cancel, correct ----------

def test_cancel_keeps_the_invoice_makes_a_credit_note_and_frees_the_sessions(ready):
    p = ready.patient()
    ready.session(p, 1)
    ref = ready.ok("GET", f"/patients/{p['id']}")["sessions"][0]["ref"]
    inv = ready.invoice(p, [line(session_ref=ref)])
    url = f"/invoices/{inv['head']['id']}"
    paid = ready.pay(inv, 70000, "upi", reference="UTR5")
    version = paid["invoice"]["head"]["version"]
    ready.fails("has_payments", "POST", url + "/cancel", {"reason": "Wrong rate", "version": version})
    ready.fails("not_cancelled", "POST", url + "/correct")
    back = ready.ok("POST", f"{url}/payments/{paid['payment']['id']}/reverse", {"reason": "moved", "note": "To the corrected invoice"})
    assert back["invoice"]["head"]["balance_paise"] == 70000 and back["payment"]["status"] == "reversed"
    assert "REVERSED" in text_of(ready.ok("GET", f"{url}/payments/{paid['payment']['id']}/receipt"))
    gone = ready.ok("POST", url + "/cancel", {"reason": "Wrong rate", "version": back["invoice"]["head"]["version"]})
    assert gone["head"]["status"] == "cancelled" and gone["credit_note"]["number"].startswith("CN/") and gone["lines"] == inv["lines"]
    assert "CANCELLED" in text_of(ready.ok("GET", url + "/pdf"))
    assert inv["head"]["number"] in text_of(ready.ok("GET", url + "/credit-note"))
    ready.fails("not_issued", "POST", url + "/payments", {"request_id": rid(), "amount_paise": 1, "method": "cash"})

    fixed, same = ready.ok("POST", url + "/correct"), ready.ok("POST", url + "/correct")
    assert fixed["head"]["id"] == same["head"]["id"]
    assert fixed["head"]["status"] == "draft" and fixed["head"]["replaces_number"] == inv["head"]["number"]
    issued = ready.issue(fixed)
    assert issued["head"]["number"].endswith("/0002")
    ready.pay(issued, 70000, "upi", reference="UTR5")  # the reference is free again after the reversal
    s = ready.ok("GET", "/summary")
    assert (s["cancelled"], s["invoices"], s["received_today_paise"]) == (1, 1, 70000)


# ---------- roles and clinics ----------

def test_front_desk_can_bill_but_not_change_prices_or_cancel(ready):
    ready.ok("POST", "/api/clinic/staff/invites", {"email": "desk@example.com", "role": "staff"})
    desk = device(ready.c)
    signup(desk, "desk@example.com")
    me = Clinic.__new__(Clinic)
    me.c, me.auth = desk, bearer(login(desk, "desk@example.com"))
    p = me.patient()
    inv = me.invoice(p, [line()])
    paid = me.pay(inv, 1000)
    url = f"/invoices/{inv['head']['id']}"
    for method, path, body in (("PUT", "/settings", {}), ("POST", "/services", {"name": "x", "rate_paise": 1}),
                               ("POST", url + "/cancel", {"reason": "why", "version": 3}),
                               ("POST", f"{url}/payments/{paid['payment']['id']}/reverse", {"reason": "refunded", "note": "note"})):
        me.fails("forbidden_role", method, path, body)


def test_another_clinic_sees_nothing(ready, client):
    p = ready.patient()
    inv = ready.invoice(p, [line()])
    pay = ready.pay(inv, 1000)["payment"]
    c = device(client)
    other = Clinic(c, bearer(signup(c, "other@clinic.example")))
    other.settings()
    url = f"/invoices/{inv['head']['id']}"
    for method, path, body in (
            ("GET", url, None), ("GET", url + "/pdf", None), ("GET", f"{url}/payments/{pay['id']}/receipt", None),
            ("GET", url + "/credit-note", None), ("POST", url + "/correct", None),
            ("GET", f"/patients/{p['id']}", None), ("DELETE", url, None), ("PUT", url, {"lines": [], "version": 1}),
            ("POST", url + "/issue", {"version": 1}), ("POST", url + "/cancel", {"reason": "why", "version": 3}),
            ("POST", url + "/payments", {"request_id": rid(), "amount_paise": 1, "method": "cash"}),
            ("POST", url + "/emails", {"request_id": rid(), "to": "asha@patient.example"}),
            ("POST", "/invoices", {"patient_id": p["id"], "request_id": rid(), "lines": []})):
        assert other.call(method, path, body).status_code == 404, path
    assert other.ok("GET", "/invoices")["total"] == 0 and other.ok("GET", "/payments") == []
    assert other.ok("GET", "/summary")["invoices"] == 0
    assert other.invoice(other.patient(), [line()])["head"]["number"].endswith("/0001")  # its own numbering
    for path in ("/settings", "/invoices", "/summary", url, url + "/pdf"):
        assert client.get(API + path).status_code == 401


# ---------- PDF ----------

def test_invoice_pdf_has_every_required_detail(clinic):
    clinic.settings(gst_mode="registered", gstin=GSTIN, upi_id="sakhi@bank", terms="Fees are not refundable.", 
                    signatory_name="Dr K Patel", due_days=7)
    p = clinic.patient()
    d = clinic.draft(p, [line(date="2026-12-01", quantity=2), taxable(date="2026-12-02", category="Wellness")], notes="Thank you")
    url = f"/invoices/{d['head']['id']}"
    r = clinic.c.get(API + url + "/pdf", headers=clinic.auth)
    assert "Draft - not yet issued" in text_of(r.content) and "no-store" in r.headers["cache-control"]
    inv = clinic.issue(d)
    clinic.pay(inv, 100000, "upi", reference="UTR777")
    r = clinic.c.get(API + url + "/pdf", headers=clinic.auth)
    text = text_of(r.content)
    for part in ("Sakhi Physio", "12 MG Road, Surat, Gujarat 395001", f"GSTIN: {GSTIN}", "INVOICE-CUM-BILL OF SUPPLY",
                 inv["head"]["number"],
                 "Asha Mehta", "4 Ring Road, Surat", "Gujarat (24)", "Reverse charge No", "01 Dec 2026", "999314", "Exempt", 
                 "999723", "5%", "2.5%",
                 "CGST 25.00", "SGST 25.00", "Invoice total ₹2,450.00", "Amount paid 1,000.00", "Balance on this invoice ₹1,450.00",
                 "PARTIALLY PAID",
                 "Rupees two thousand four hundred fifty only", "UTR777", "UPI: sakhi@bank", "Fees are not refundable.", "Dr K Patel",
                 "Thank you", "Page 1 of 1"):
        assert part in text, f"{part!r} not in {text}"
    assert "INV-" in r.headers["content-disposition"]


def test_long_invoice_runs_over_pages_and_keeps_every_line(ready):
    lines = [line(f"Item number {n} with a fairly long description of the treatment", date="2026-11-01") for n in range(40)]
    inv = ready.invoice(ready.patient(), lines)
    pdf = ready.ok("GET", f"/invoices/{inv['head']['id']}/pdf")
    pages = PdfReader(io.BytesIO(pdf)).pages
    assert len(pages) >= 2 and all("Description" in p.extract_text() for p in pages[:2])
    assert all(f"Item number {n} " in text_of(pdf) for n in range(40))


def test_hindi_and_gujarati_names_print(ready):
    inv = ready.invoice(ready.patient("आशा मेहता"), [line("ફિઝિયોથેરાપી")])
    fonts = str([p["/Resources"]["/Font"] for p in PdfReader(io.BytesIO(ready.ok("GET", f"/invoices/{inv['head']['id']}/pdf"))).pages])
    assert fonts.count("/F") >= 4


# ---------- email ----------

def raw_messages():
    from moto.core import DEFAULT_ACCOUNT_ID
    from moto.ses.models import ses_backends
    return ses_backends[DEFAULT_ACCOUNT_ID]["ap-southeast-2"].sent_messages


def test_invoice_email_reaches_the_registered_address_with_the_pdf(ses, ready):
    ready.settings(sender_name="Sakhi Physio Billing", reply_to="desk@sakhi.example", upi_id="sakhi@bank")
    inv = ready.invoice(ready.patient(), [line(quantity=2)])
    url = f"/invoices/{inv['head']['id']}/emails"
    ready.fails("email_changed", "POST", url, {"request_id": rid(), "to": "someone@else.example"})
    body = {"request_id": rid(), "to": "asha@patient.example"}
    sent = ready.ok("POST", url, body)
    assert sent["status"] == "sent" and sent["message_id"] and sent["to"] == "asha@patient.example"
    assert ready.ok("POST", url, body)["id"] == sent["id"] and len(raw_messages()) == 1  # pressed twice, one email
    raw = raw_messages()[0].raw_data
    msg = message_from_bytes(raw.encode() if isinstance(raw, str) else raw, policy=policy.default)
    assert msg["From"] == f"Sakhi Physio Billing <{FROM}>" and msg["Reply-To"] == "desk@sakhi.example"
    assert msg["To"] == "asha@patient.example"
    plain = msg.get_body(("plain",)).get_content()
    for part in ("Dear Asha Mehta", "2 treatment sessions", "Invoice total: ₹1,400.00", "Balance due: ₹1,400.00", "Unpaid",
                 "UPI: sakhi@bank"):
        assert part in plain
    assert "Google" not in plain  # this clinic has no review link
    attachment = next(msg.iter_attachments())
    assert attachment.get_content_type() == "application/pdf" and inv["head"]["number"] in text_of(attachment.get_content())
    assert ready.ok("GET", f"{url}/{sent['id']}/pdf") == attachment.get_content()  # the stored copy is what was sent
    paid = ready.pay(inv, 140000)
    receipt = ready.ok("POST", url, {**body, "request_id": rid(), "document": "receipt", "payment_id": paid["payment"]["id"]})
    assert receipt["status"] == "sent" and receipt["number"] == paid["payment"]["receipt_number"]
    log = [x["action"] for x in ready.ok("GET", f"/invoices/{inv['head']['id']}")["log"]]
    assert log.count("email_sent") == 2


def test_emails_carry_the_review_link_and_its_qr_code(ses, ready):
    ready.settings(review_url="https://g.page/r/abc/review?a=1&b=2")
    inv = ready.invoice(ready.patient(), [line()])
    ready.ok("POST", f"/invoices/{inv['head']['id']}/emails", {"request_id": rid(), "to": "asha@patient.example"})
    raw = raw_messages()[0].raw_data
    msg = message_from_bytes(raw.encode() if isinstance(raw, str) else raw, policy=policy.default)
    assert "Rate us on Google: https://g.page/r/abc/review?a=1&b=2" in msg.get_body(("plain",)).get_content()
    html = msg.get_body(("html",)).get_content()
    assert 'href="https://g.page/r/abc/review?a=1&amp;b=2"' in html and 'src="cid:google-review"' in html
    picture = next(p for p in msg.walk() if p.get_content_type() == "image/png")
    assert picture["Content-ID"] == "<google-review>" and Image.open(io.BytesIO(picture.get_content())).width > 150
    assert [a.get_content_type() for a in msg.iter_attachments()] == ["application/pdf"]


def test_email_needs_setup_an_address_and_an_issued_invoice(ready, monkeypatch):
    p = ready.patient(email=None)
    d = ready.draft(p, [line()])
    url, body = f"/invoices/{d['head']['id']}/emails", {"request_id": rid(), "to": "asha@patient.example"}
    ready.fails("not_issued", "POST", url, body)
    ready.issue(d)
    ready.fails("email_not_configured", "POST", url, body)  # never pretends to send
    assert ready.ok("GET", f"/invoices/{d['head']['id']}")["emails"] == []
    monkeypatch.setenv("SES_FROM_EMAIL", FROM)
    get_settings.cache_clear()
    ready.fails("no_email", "POST", url, body)
    ready.ok("PATCH", f"/api/patients/{p['id']}", {"email": "asha@patient.example"})
    monkeypatch.setenv("EMAIL_DAILY_PER_CLINIC", "0")
    get_settings.cache_clear()
    ready.fails("email_limit", "POST", url, body)
    monkeypatch.undo()
    get_settings.cache_clear()


def _answers(monkeypatch, client, *results):
    calls, left = [], list(results)

    def send_email(**kw):
        calls.append(kw)
        result = left.pop(0)
        if isinstance(result, Exception):
            raise result
        return {"MessageId": result}

    monkeypatch.setattr(client, "send_email", send_email)
    monkeypatch.setattr(mailer.time, "sleep", lambda s: None)
    return calls


def _refused(code, message="", http=400):
    return ClientError({"Error": {"Code": code, "Message": message}, "ResponseMetadata": {"HTTPStatusCode": http}}, "SendEmail")


@pytest.mark.parametrize("error,status,failure,tries", [
    (_refused("MessageRejected", "Email address is not verified. The following identities failed the check: asha@patient.example"),
     "failed", "recipient_not_verified", 1),
    (_refused("MessageRejected", f"Email address is not verified. The following identities failed the check: {FROM}"),
     "failed", "sender_not_verified", 1),
    (_refused("TooManyRequestsException"), "failed", "quota", 3),
    (_refused("AccessDeniedException"), "failed", "not_allowed", 1),
    (_refused("InternalFailure", http=500), "unconfirmed", "unconfirmed", 1),
    (ReadTimeoutError(endpoint_url="x"), "unconfirmed", "unconfirmed", 1),
])
def test_failed_email_is_recorded_and_can_be_retried(ses, ready, monkeypatch, error, status, failure, tries):
    inv = ready.invoice(ready.patient(), [line()])
    url, body = f"/invoices/{inv['head']['id']}/emails", {"to": "asha@patient.example"}
    calls = _answers(monkeypatch, ses, *[error] * tries, "message-2")
    bad = ready.ok("POST", url, {**body, "request_id": rid()})
    assert (bad["status"], bad["failure"], bad["attempts"], len(calls)) == (status, failure, tries, tries) and bad["message"]
    good = ready.ok("POST", url, {**body, "request_id": rid()})
    assert good["status"] == "sent"
    assert [e["status"] for e in ready.ok("GET", f"/invoices/{inv['head']['id']}")["emails"]] == [status, "sent"]


def test_slow_down_answer_is_retried_by_itself(ses, ready, monkeypatch):
    inv = ready.invoice(ready.patient(), [line()])
    calls = _answers(monkeypatch, ses, _refused("ThrottlingException"), "message-1")
    sent = ready.ok("POST", f"/invoices/{inv['head']['id']}/emails", {"request_id": rid(), "to": "asha@patient.example"})
    assert sent["status"] == "sent" and sent["attempts"] == 2 and len(calls) == 2


def test_delivery_events_update_the_email(ses, ready, monkeypatch):
    inv = ready.invoice(ready.patient(), [line()])
    calls = _answers(monkeypatch, ses, "message-1")
    ready.ok("POST", f"/invoices/{inv['head']['id']}/emails", {"request_id": rid(), "to": "asha@patient.example"})
    tags = {t["Name"]: [t["Value"]] for t in calls[0]["EmailTags"]}

    def event(kind, **extra):
        message = json.dumps({"eventType": kind, "mail": {"messageId": "message-1", "tags": tags}, **extra})
        handler({"Records": [{"EventSource": "aws:sns", "Sns": {"Message": message}}]}, None)
        return ready.ok("GET", f"/invoices/{inv['head']['id']}")["emails"][0]

    assert event("Send")["status"] == "sent"
    assert event("Bounce", bounce={"bounceType": "Transient"})["status"] == "delayed"
    assert event("Delivery")["status"] == "delivered"
    assert event("DeliveryDelay")["status"] == "delivered"  # an old event changes nothing
    last = event("Bounce", bounce={"bounceType": "Permanent"})
    assert last["status"] == "bounced" and "Check the address" in last["message"]


def test_an_email_cut_off_by_a_crash_is_shown_as_unconfirmed():
    stamp = calc.datetime.fromtimestamp(time.time() - 1000, calc.timezone.utc).isoformat(timespec="seconds")
    assert mailer.shown({"status": "sending", "created_at": stamp})["status"] == "unconfirmed"
    assert mailer.shown({"status": "sending", "created_at": repository.now_iso()})["status"] == "sending"


def test_settings_show_the_real_state_of_ses(ses, ready):
    state = ready.ok("GET", "/settings")["email"]
    assert state["enabled"] and state["from_email"] == FROM and state["production"] is False
