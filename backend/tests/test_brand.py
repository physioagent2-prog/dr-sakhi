"""Each clinic's own look: logo, colours, letterpad, and the PDFs and emails made with them."""

import io

import pytest
from PIL import Image, ImageDraw, ImageFilter
from pypdf import PdfReader

from app import brand
from tests.test_billing import CLINIC, Clinic, line, text_of
from tests.test_security import bearer, login, signup

API = "/api/clinic/brand"
MOVE_BETTER = {**CLINIC, "clinic": {**CLINIC["clinic"], "name": "Move Better Physiotherapy"}}


def png(picture) -> bytes:
    out = io.BytesIO()
    picture.save(out, "PNG")
    return out.getvalue()


def logo(color, second=None, size=(400, 300)) -> bytes:
    picture = Image.new("RGB", size, "white")
    draw = ImageDraw.Draw(picture)
    draw.ellipse((120, 60, 280, 220), fill=color)
    if second:
        draw.rectangle((140, 230, 260, 260), fill=second)
    return png(picture)


def pad(top=300, bottom=1600) -> bytes:
    """A letterpad photographed in uneven light: print above `top` and below `bottom`."""
    page = Image.new("RGB", (1240, 1754), "white")
    draw = ImageDraw.Draw(page)
    draw.rectangle((80, 60, 1160, top), fill="#7A1F5C")
    draw.rectangle((80, bottom, 1160, 1690), fill="#7A1F5C")
    shadow = Image.linear_gradient("L").resize(page.size).point(lambda v: 170 + v // 3).filter(ImageFilter.GaussianBlur(4))
    return png(Image.merge("RGB", [Image.composite(c, Image.new("L", page.size), shadow) for c in page.split()]))


def text_heights(sheet) -> list:
    """How far down the page each piece of text stands, 0 to 1."""
    found = []
    sheet.extract_text(visitor_text=lambda text, cm, tm, *_: found.append((1 - tm[5] / 841.9, text)) if text.strip() else None)
    return [y for y, _ in found if y < 1]


@pytest.fixture
def clinic(client, auth):
    return Clinic(client, auth)


def put(clinic, path, data):
    return clinic.c.request("POST" if path.endswith("prepare") else "PUT", API + path, headers=clinic.auth, content=data)


def test_logo_is_cleaned_and_gives_the_colours(clinic):
    first = clinic.ok("GET", API)
    assert first["name"] == "Sakhi Physio" and not (first["logo_id"] or first["own_mark"] or first["theme"] or first["pad_id"])
    assert clinic.call("GET", API + "/logo").status_code == 404
    for bad in (b"<svg onload=x>", logo("red")[:60], b""):
        assert put(clinic, "/logo", bad).json()["detail"]["code"] == "bad_picture"
    assert put(clinic, "/logo", b"\x89PNG" + b"0" * (4 * 1024 * 1024)).status_code == 413

    look = put(clinic, "/logo/prepare", logo("#8E1B3A")).json()
    assert look["theme"] and look["image"].startswith("data:image/png") and clinic.ok("GET", API) == first   # nothing saved yet
    saved = put(clinic, "/logo", logo("#8E1B3A")).json()
    assert saved["theme"] == look["theme"] and saved["logo_id"] and saved["version"] != first["version"] and clinic.ok("GET", API) == saved
    picture = clinic.call("GET", API + "/logo")
    assert picture.headers["content-type"] == "image/png" and "no-store" in picture.headers["cache-control"]
    assert abs(Image.open(io.BytesIO(picture.content)).width - 161) < 4   # the empty border is gone
    red, _, blue = brand._rgb(saved["theme"]["ds-p-700"])
    assert red > blue
    # The same logo again changes nothing: nobody has to sign in again for it.
    assert put(clinic, "/logo", logo("#8E1B3A")).json()["version"] == saved["version"]
    gone = clinic.ok("DELETE", API + "/logo")
    assert gone["version"] == first["version"] and gone["theme"] == {}


@pytest.mark.parametrize("main,second", [("#E11D2E", None), ("#FFD400", "#111111"), ("#1C7C3C", "#F28C28"), ("#000000", None),
                                         ("#7B2FF7", "#12C2E9"), ("#FF6FB5", None), ("#9A9A9A", None)])
def test_text_stays_readable_in_every_logos_colours(main, second):
    colours = brand.theme(brand.logo_picture(logo(main, second)))
    for name, least in brand.ON_WHITE.items():
        assert brand.contrast(colours[name]) >= least, name
    assert brand.contrast(colours["ds-bg"]) < 1.15 and brand.contrast(colours["ds-p-50"]) < 1.2   # backgrounds stay light
    assert set(brand.BASE) < set(colours)


def test_move_better_keeps_its_own_colours(clinic):
    clinic.ok("PUT", "/api/clinic/profile", MOVE_BETTER)
    assert clinic.ok("GET", API)["own_mark"] is True
    saved = put(clinic, "/logo", logo("#1A9AC3")).json()
    assert saved["own_mark"] is False and saved["logo_id"] and saved["theme"] == {}
    assert put(clinic, "/logo", logo("#8E1B3A")).json()["theme"]          # another logo, its own colours


def test_letterpad_photo_is_cleaned_measured_and_printed_on(clinic):
    before = clinic.ok("GET", API)["version"]
    area = {"top": 0.2, "bottom": 0.9}
    clinic.fails("not_found", "PUT", API + "/letterpad", {"image": "", "area": area})
    ready = put(clinic, "/letterpad/prepare", pad()).json()
    assert clinic.ok("GET", API)["version"] == before                       # nothing saved yet
    assert 0.17 < ready["area"]["top"] < 0.22 and 0.87 < ready["area"]["bottom"] < 0.92
    page = Image.open(io.BytesIO(brand.from_data_url(ready["image"])))
    assert page.size == brand.PAD_SIZE and min(page.getpixel((620, y))[0] for y in (500, 900, 1400)) > 245   # no shadow left
    band = [page.getpixel((x, 180)) for x in (120, 400, 620, 1100)]
    assert max(max(a) - min(a) for a in zip(*band, strict=True)) < 30                    # a wide coloured band keeps one even colour

    for bad in ("data:image/jpeg;base64,AAAA", "nonsense", brand.as_data_url(logo("red"))):
        assert clinic.call("PUT", API + "/letterpad", {"image": bad, "area": area}).json()["detail"]["code"] == "bad_picture"
    assert clinic.call("PUT", API + "/letterpad", {**ready, "area": {"top": 0.5, "bottom": 0.7}}).status_code == 422
    saved = clinic.ok("PUT", API + "/letterpad", ready)
    assert saved["version"] != before and saved["pad_area"] == ready["area"]
    moved = clinic.ok("PUT", API + "/letterpad", {"image": "", "area": {"top": 0.3, "bottom": 0.85}})
    assert moved["pad_id"] == saved["pad_id"] and moved["pad_area"]["top"] == 0.3
    assert clinic.call("GET", API + "/letterpad").headers["content-type"] == "image/jpeg"

    clinic.settings()
    inv = clinic.invoice(clinic.patient(), [line(f"Session {n}") for n in range(40)])
    doc = PdfReader(io.BytesIO(clinic.ok("GET", f"/invoices/{inv['head']['id']}/pdf")))
    assert len(doc.pages) > 1
    for sheet in doc.pages:
        assert brand.PAD_SIZE in [i.image.size for i in sheet.images]       # the letterpad is on every page
        heights = text_heights(sheet)
        assert min(heights) > 0.29 and max(heights) < 0.86                  # and all text is in its empty part
    clinic.ok("DELETE", API + "/letterpad")
    plain = clinic.ok("GET", f"/invoices/{inv['head']['id']}/pdf")
    assert not PdfReader(io.BytesIO(plain)).pages[0].images and "Sakhi Physio" in text_of(plain)


def test_a_logo_saved_under_billing_before_is_kept(clinic, client):
    from app.billing.store import BillingStore
    from app.repository import ClinicRepo

    me = clinic.ok("GET", "/api/auth/me")
    BillingStore(ClinicRepo(me["clinic_id"], me["id"])).save_picture("LOGO", brand.logo_picture(logo("#1C7C3C")))
    assert clinic.ok("GET", API)["logo_id"] and clinic.ok("GET", API)["theme"]


def test_who_can_see_and_change_it(clinic, client):
    put(clinic, "/logo", logo("#8E1B3A"))
    clinic.ok("POST", "/api/clinic/staff/invites", {"email": "desk@example.com", "role": "staff"})
    signup(client, "desk@example.com")
    desk = bearer(login(client, "desk@example.com"))
    assert client.get(API, headers=desk).json()["logo_id"] and client.get(API + "/logo", headers=desk).status_code == 200
    assert client.put(API + "/logo", headers=desk, content=logo("red")).status_code == 403
    for method, path in (("DELETE", "/logo"), ("POST", "/logo/prepare"), ("POST", "/letterpad/prepare"), ("PUT", "/letterpad"),
                         ("DELETE", "/letterpad")):
        assert client.request(method, API + path, headers=desk).status_code == 403, path
    other = bearer(signup(client, "other@example.com"))
    assert client.get(API, headers=other).json()["logo_id"] == "" and client.get(API + "/logo", headers=other).status_code == 404
    assert client.get(API).status_code == 401
