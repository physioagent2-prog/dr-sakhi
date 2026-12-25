"""PDF and Invoice Design: designs, templates, history, branding, signatures and exercise pictures, and that what must be on a
document can't be designed away."""

import base64
import copy
import io
import json
from datetime import date

import pytest
from PIL import Image, ImageDraw
from pypdf import PdfReader

from app.documents import bills, catalog, engine, fields, plans, sample, templates, words
from tests.test_billing import clinic, line, ready  # noqa: F401
from tests.test_security import bearer, device, signup

API = "/api/documents"
KINDS = ("treatment", "appointment", "invoice", "receipt")
PAD = {
    "doctor": "Dr. Asha Rao",
    "qualification": "MPT",
    "clinic": "Sunrise Physio",
    "address": "12 MG Road, Pune",
    "phone": "+91 98765 43210",
    "email": "care@sunrise.example",
    "website": "",
    "logo": None,
    "letterpad": None,
    "colours": {},
    "own_mark": False,
    "review_url": "https://g.page/r/abc/review",
}
REGISTERED = {
    "gst_mode": "registered",
    "state_code": "27",
    "gstin": "27AAACC1206D1ZG",
    "upi_id": "sunrise@bank",
    "terms": "Pay in 7 days.",
    "signatory_name": "Dr. Asha Rao",
}


def text_of(data: bytes) -> str:
    return " ".join(" ".join(p.extract_text() for p in PdfReader(io.BytesIO(data)).pages).split())


def printed(kind: str, design: dict, settings=None, **pad) -> str:
    return text_of(bytes(sample.page(kind, {**PAD, **pad, "design": design}, REGISTERED if settings is None else settings).output()))


def picture(size=(400, 160), kind="PNG", mark=True) -> bytes:
    image = Image.new("RGB", size, "white")
    if mark:
        ImageDraw.Draw(image).line([(30, 120), (150, 30), (260, 130), (370, 50)], fill=(20, 30, 110), width=9)
    out = io.BytesIO()
    image.save(out, kind)
    return out.getvalue()


def section(design: dict, id: str) -> dict:
    return next(s for s in design["sections"] if s["id"] == id)


# ---------- the engine ----------


@pytest.mark.parametrize("template", list(templates.TEMPLATES))
@pytest.mark.parametrize("kind", KINDS)
def test_every_template_prints_every_document(kind, template):
    text = printed(kind, templates.design(kind, template), stamp=picture(), doctor_signature=picture(), bill_signature=picture())
    assert "Sunrise Physio" in text and "Sample Patient" in text and "SAMPLE" in text and "{{" not in text


@pytest.mark.parametrize(
    "page", [{"size": "A5"}, {"size": "Letter"}, {"landscape": True}, {"size": "A5", "landscape": True, "side": 25, "keep": True}]
)
def test_nothing_is_printed_outside_the_page(page):
    for kind in KINDS:
        design = catalog.standard(kind)
        design["page"].update(page)
        made = sample.page(kind, {**PAD, "design": design}, REGISTERED)
        assert all(0 <= b["x"] and b["x"] + b["w"] <= 1.001 and 0 <= b["y"] and b["y"] + b["h"] <= 1 for b in made.boxes)
        assert len(made.pages) <= 6


def test_what_must_be_on_a_document_cannot_be_hidden():
    for kind in KINDS:
        design = templates.design(kind, "standard")
        for s in design["sections"]:
            s["on"] = False
            s["opts"] = {k: False for k, v in s["opts"].items() if isinstance(v, bool)}
        out = printed(kind, design)
        must = {
            "invoice": [
                "TAX INVOICE",
                "INV/",
                "Bill to".upper(),
                "Sample Patient",
                "Treatment session",
                "1,000.00",
                "Discount",
                "CGST",
                "SGST",
                "Invoice total",
                "27AAACC1206D1ZG",
                "12 Sample Road",
                "Place of supply",
            ],
            "receipt": ["RCT/", "Sample Patient", "₹1,000.00", "Payment method", "INV/"],
            "treatment": ["Sample Patient", "Severe or sudden pain", "Dr. Asha Rao"],
            "appointment": ["Sample Patient", "4:30 PM"],
        }[kind]
        for wanted in must:
            assert wanted in out, (kind, wanted)
        assert "Rate us on Google" not in out


def test_hidden_exercise_texts_keep_the_precautions():
    design = templates.design("treatment", "standard")
    for layout in ("text", "cards", "table"):
        for id in ("clinic_exercises", "home"):
            section(design, id)["opts"].update(layout=layout, purpose=False, steps=False, equipment=False, change=False)
        out = printed("treatment", design)
        assert "Stop if the knee gives way." in out and "Keep your back flat." in out and "Lift the straight leg" not in out


def test_tax_invoice_keeps_the_title_the_law_gives_it():
    design = templates.design("invoice", "standard")
    section(design, "title")["title"] = "Fee note"
    assert "TAX INVOICE" in printed("invoice", design)
    assert "FEE NOTE" in printed("invoice", design, settings={"gst_mode": "unregistered"})


def test_sections_side_by_side_fall_below_each_other_when_too_long():
    d = sample.bill(PAD, {**REGISTERED, "terms": "A long rule about paying. " * 900})
    design = templates.design("invoice", "corporate")  # terms beside the signature
    made = bills.invoice(d, {**PAD, "design": design})
    text = text_of(bytes(made.output()))
    assert text.count("rule") == 900 and "authorised signatory" in text


def test_background_goes_on_over_the_page_break():
    design = templates.design("treatment", "standard")
    section(design, "summary")["style"].update(background="#103F63", border="solid", pad=4)
    d = {**sample.treatment(PAD), "summary": "word " * 1500}
    made = plans.treatment_plan(d, "2026-12-25", {**PAD, "design": design})
    pages = {b["page"] for b in made.boxes if b["id"] == "summary"}
    assert len(pages) >= 2 and text_of(bytes(made.output())).count("word ") >= 1499


def test_text_can_always_be_read():
    assert engine.readable((250, 250, 250), (255, 255, 255)) == engine.INK
    assert engine.readable((20, 20, 20), (16, 63, 99)) == (255, 255, 255)
    assert engine.readable((16, 63, 99), (255, 255, 255)) == (16, 63, 99)


def test_fixed_words_in_hindi_and_marathi():
    for language in ("hi", "mr"):
        for kind in KINDS:
            design = templates.design(kind, "standard")
            design["language"] = language
            data = bytes(sample.page(kind, {**PAD, "design": design}, REGISTERED).output())
            fonts = str([p["/Resources"]["/Font"] for p in PdfReader(io.BytesIO(data)).pages])
            assert fonts.count("/F") >= 3
    assert words.day("2026-12-25", "long", "hi") == "25 दिसंबर 2026" and words.weekday(date(2026, 12, 25), "mr") == "शुक्रवार"
    assert all(len(v) == 2 and all(v) for v in words.SAY.values())
    # every title of a section is translated
    catalog.standard("invoice")
    titles = {t for k in catalog.KINDS.values() for s in k.sections.values() for t in (s.title, s.text) if t}
    assert not titles - set(words.SAY)


def test_placeholders():
    design = templates.design("receipt", "standard")
    design["sections"].insert(
        2,
        {
            **copy.deepcopy(section(design, "facts")),
            "id": "custom-abcd",
            "title": "Hello {{patient_name}}",
            "text": "{{Amount Paid}} for {{invoice_number}}, still {{ outstanding_balance }}.",
            "opts": {},
        },
    )
    out = printed("receipt", design)
    assert "HELLO SAMPLE PATIENT" in out and "₹1,000.00 for INV/" in out and "{{" not in out
    assert fields.fill("{{a}}", {"a": "{{b}}", "b": "x"}) == "{{b}}"
    with pytest.raises(catalog.BadDesign, match="doctor_name"):
        design["sections"][2]["text"] = "{{doctor_name}}"
        catalog.complete("receipt", design, strict=True)
    # only when there is something to say
    invoice = templates.design("invoice", "standard")
    invoice["sections"].append(
        {
            **copy.deepcopy(section(invoice, "notes")),
            "id": "custom-due1",
            "text": "Please pay soon",
            "title": "",
            "when": "outstanding_balance",
            "opts": {},
        }
    )
    assert "Please pay soon" in printed("invoice", invoice)
    values = fields.values("invoice", sample.bill(PAD, REGISTERED), PAD, invoice)
    assert values["patient_name"] == "Sample Patient" and values["total_amount"].startswith("₹")


def test_upi_code_has_the_amount_of_the_billing_system():
    d = sample.bill(PAD, REGISTERED)
    link = bills.upi_link(d)
    assert f"am={d['head']['balance_paise'] / 100:.2f}&" in link and "pa=sunrise@bank" in link and "cu=INR" in link
    note = plans.calendar(sample.appointment(PAD), "Sunrise, Physio")
    assert "Sample Patient" not in note and "SUMMARY:Sunrise Physio" in note and "BEGIN:VEVENT" in note


# ---------- the clinic's designs ----------


def put(c, h, path, body=None, method="PUT", **kw):
    return c.request(method, API + path, headers=h, json=body, **kw)


def test_save_use_history_and_reset(ready):  # noqa: F811
    c, h = ready.c, ready.auth
    start = c.get(API, headers=h).json()
    assert start["can_edit"] and start["active"] == {k: "standard" for k in KINDS} and [k["id"] for k in start["kinds"]] == list(KINDS)
    inv = ready.invoice(ready.patient(), [line()])
    pdf = f"/invoices/{inv['head']['id']}/pdf"
    assert "Thank you for" not in text_of(ready.ok("GET", pdf))

    design = c.get(f"{API}/invoice/templates/standard", headers=h).json()["design"]
    design["sections"].append(
        {
            **copy.deepcopy(design["sections"][0]),
            "id": "custom-ab12",
            "title": "",
            "text": "Thank you for coming, {{patient_name}}.",
            "opts": {},
        }
    )
    made = put(c, h, "/invoice/templates", {"name": " Our  design ", "design": design, "base": "standard", "use": True}, "POST")
    assert made.status_code == 201 and made.json()["name"] == "Our design" and made.json()["version"] == 1
    mine = f"/invoice/templates/{made.json()['id']}"
    assert f"Thank you for coming, {inv['head']['patient_name']}." in text_of(ready.ok("GET", pdf))
    # receipts have a design of their own
    paid = ready.pay(inv, 5000)["payment"]
    assert "Thank you for coming" not in text_of(ready.ok("GET", f"/invoices/{inv['head']['id']}/payments/{paid['id']}/receipt"))

    design["sections"][-1]["text"] = "Get well soon."
    saved = put(c, h, mine, {"version": 1, "design": design})
    assert saved.status_code == 200 and saved.json()["version"] == 2 and "Get well soon." in text_of(ready.ok("GET", pdf))
    assert put(c, h, mine, {"version": 1, "design": design}).status_code == 409
    history = c.get(f"{API}/invoice/history", headers=h).json()
    assert len(history) == 1 and history[0]["name"] == "Our design" and history[0]["updated_by"]
    version = history[0]["id"].replace("#", "%23")
    assert "Thank you" in json.dumps(c.get(f"{API}/invoice/history/{version}", headers=h).json())
    assert put(c, h, f"/invoice/history/{version}/restore", method="POST").json()["version"] == 3
    assert "Thank you for coming" in text_of(ready.ok("GET", pdf))
    # renaming makes no history
    assert (
        put(c, h, mine, {"version": 3, "name": "Blue"}).json()["name"] == "Blue"
        and len(c.get(f"{API}/invoice/history", headers=h).json()) == 2
    )

    # Reset: the standard design prints again, the clinic's own stays
    assert put(c, h, "/invoice/active", {"template": "standard"}).json()["active"]["invoice"] == "standard"
    assert "Thank you for coming" not in text_of(ready.ok("GET", pdf))
    assert [t["name"] for t in c.get(API, headers=h).json()["templates"]["invoice"] if t["own"]] == ["Blue"]
    put(c, h, "/invoice/active", {"template": made.json()["id"]})
    assert put(c, h, mine, method="DELETE").status_code == 204
    assert (
        c.get(API, headers=h).json()["active"]["invoice"] == "standard"
        and put(c, h, "/invoice/active", {"template": made.json()["id"]}).status_code == 404
    )
    back = c.get(f"{API}/invoice/history", headers=h).json()[0]["id"].replace("#", "%23")
    assert put(c, h, f"/invoice/history/{back}/restore", method="POST").json()["name"] == "Blue"


def test_bad_designs_are_refused_with_a_reason(ready):  # noqa: F811
    c, h = ready.c, ready.auth
    good = c.get(f"{API}/receipt/templates/standard", headers=h).json()["design"]

    def refused(change) -> str:
        design = copy.deepcopy(good)
        change(design)
        r = put(c, h, "/receipt/preview", {"design": design}, "POST")
        assert r.status_code == 422, r.text
        return r.json()["detail"]["message"] if isinstance(r.json().get("detail"), dict) else r.text

    assert "side" in refused(lambda d: d["page"].update(side=400))
    assert "patient_age" in refused(lambda d: section(d, "review").update(text="{{patient_age}}"))
    refused(lambda d: d["look"].update(primary="red;}"))
    refused(lambda d: d["sections"].append({"id": "nothing"}))
    refused(lambda d: d["sections"].append({"id": "sign"}))
    out = put(c, h, "/receipt/preview", {"design": good}, "POST").json()
    ready = put(c, h, "/receipt/preview", {"template": "mono"}, "POST").json()  # a picture of a template, without its design
    assert ready["pages"] and ready["pdf"] != out["pdf"] and put(c, h, "/receipt/preview", {"template": "gone"}, "POST").status_code == 404
    assert (
        base64.b64decode(out["pdf"])[:5] == b"%PDF-"
        and out["pages"] == 1
        and {"title", "amount", "sign"} <= {b["id"] for b in out["boxes"]}
    )


def test_branding_for_all_documents(ready):  # noqa: F811
    c, h = ready.c, ready.auth
    design = c.get(f"{API}/appointment/templates/premium", headers=h).json()["design"]
    section(design, "remember")["on"] = False
    own = put(c, h, "/appointment/templates", {"name": "Ours", "design": design, "base": "premium", "use": True}, "POST").json()
    put(c, h, "/treatment/active", {"template": "minimal"})
    body = {
        **c.get(API, headers=h).json()["branding"],
        "tagline": "Move without pain",
        "primary": "#0A7D55",
        "heading_font": "Lora",
        "header": "center",
        "show": {"email": True},
    }
    saved = put(c, h, "/branding", body)
    assert saved.status_code == 200 and saved.json()["version"] == 1 and put(c, h, "/branding", body).status_code == 409
    done = put(c, h, "/branding/apply", method="POST").json()
    assert done["changed"] == 2 and done["active"]["treatment"] not in ("minimal", "standard") and done["active"]["invoice"] == "standard"
    after = c.get(f"{API}/appointment/templates/{own['id']}", headers=h).json()["design"]
    assert after["look"]["header"] is None and after["look"]["heading_font"] == "" and section(after, "remember")["on"] is False
    assert section(after, "remember")["style"] == section(design, "remember")["style"]
    out = text_of(
        base64.b64decode(
            put(
                c, h, "/invoice/preview", {"design": c.get(f"{API}/invoice/templates/standard", headers=h).json()["design"]}, "POST"
            ).json()["pdf"]
        )
    )
    assert "Move without pain" in out


def test_only_managers_change_designs_and_signatures_stay_private(ready):  # noqa: F811
    c, h = ready.c, ready.auth
    c.put(f"{API}/signature?bills=true", headers=h, content=picture())
    assert c.get(API, headers=h).json()["has"]["signature_on_bills"] is True
    design = c.get(f"{API}/invoice/templates/standard", headers=h).json()["design"]
    for role in ("doctor", "staff"):
        c.post("/api/clinic/staff/invites", headers=h, json={"email": f"{role}.docs@example.com", "role": role})
        theirs = device(c)
        t = bearer(signup(theirs, f"{role}.docs@example.com", role.title()))
        seen = theirs.get(API, headers=t).json()
        assert (
            seen["can_edit"] is False and seen["has"]["signature"] is False and theirs.get(f"{API}/signature", headers=t).status_code == 404
        )
        assert put(theirs, t, "/invoice/preview", {"design": design}, "POST").status_code == 200
        for path, body, method in (
            ("/invoice/templates", {"name": "x"}, "POST"),
            ("/invoice/active", {"template": "mono"}, "PUT"),
            ("/branding", seen["branding"], "PUT"),
            ("/branding/apply", None, "POST"),
            ("/exercises", {"name": "Bridge"}, "PUT"),
            ("/pictures/stamp", None, "DELETE"),
            ("/invoice/history", None, "GET"),
        ):
            assert put(theirs, t, path, body, method).status_code == 403, path
        # their own signature, but only the owner's can go on bills
        assert theirs.put(f"{API}/signature?bills=true", headers=t, content=picture()).status_code == 204
        assert theirs.get(API, headers=t).json()["has"]["signature_on_bills"] is False
    # another clinic sees none of it
    c2 = device(c)
    other = bearer(signup(c2, "other.docs@example.com", "Other Clinic"))
    put(c, h, "/invoice/templates", {"name": "Secret", "base": "mono"}, "POST")
    seen = c2.get(API, headers=other).json()
    assert not [t for t in seen["templates"]["invoice"] if t["own"]] and seen["has"]["signature"] is False


def test_signature_stamp_and_exercise_pictures(ready):  # noqa: F811
    c, h = ready.c, ready.auth
    assert c.put(f"{API}/signature", headers=h, content=picture(mark=False)).status_code == 415
    inv = ready.invoice(ready.patient(), [line()])
    path = f"/invoices/{inv['head']['id']}/pdf"

    def images() -> int:
        return len({i.name for i in PdfReader(io.BytesIO(ready.ok("GET", path))).pages[0].images})

    before = images()
    assert c.put(f"{API}/signature", headers=h, content=picture()).status_code == 204
    assert images() == before  # not allowed on bills yet
    assert c.patch(f"{API}/signature", headers=h, json={"bills": True}).status_code == 204 and images() == before + 1
    assert c.put(f"{API}/pictures/stamp", headers=h, content=picture((300, 300))).status_code == 204 and images() == before + 2
    clear = Image.open(io.BytesIO(c.get(f"{API}/signature", headers=h).content))
    assert clear.mode == "RGBA" and clear.getpixel((2, 2))[3] == 0  # the paper is gone
    assert c.delete(f"{API}/signature", headers=h).status_code == 204 and images() == before + 1

    shot = c.post(f"{API}/exercises/prepare", headers=h, content=picture((900, 700), "JPEG")).json()["image"]
    rows = put(c, h, "/exercises", {"name": "Mini Squat (wall)", "video": "https://youtu.be/abc", "image": shot}).json()
    assert rows == [{"id": "mini squat", "name": "Mini Squat (wall)", "video": "https://youtu.be/abc", "has_image": True}]
    assert put(c, h, "/exercises", {"name": "Mini squat", "video": ""}).json()[0]["has_image"] is True
    assert put(c, h, "/exercises", {"name": "Bridge", "video": "javascript:alert(1)"}).status_code == 422
    assert c.get(f"{API}/exercises/mini squat/picture", headers=h).headers["content-type"] == "image/jpeg"
    design = c.get(f"{API}/treatment/templates/standard", headers=h).json()["design"]
    data = base64.b64decode(put(c, h, "/treatment/preview", {"design": design}, "POST").json()["pdf"])
    assert any(abs(i.image.width / i.image.height - 9 / 7) < 0.02 for p in PdfReader(io.BytesIO(data)).pages for i in p.images)
    assert c.delete(f"{API}/exercises/mini squat", headers=h).json() == []
