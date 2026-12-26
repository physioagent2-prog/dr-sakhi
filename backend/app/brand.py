"""How a clinic looks in the app and on paper: its logo, its colours and its letterpad.

Inside the app everything carries the clinic's own name and logo; Dr. Sakhi is only the name of the app itself. The colours
come from the logo: the app's design was drawn in one set of colours (`BASE`), and a clinic gets the same steps from light to
dark in the colour of its logo, so buttons, backgrounds and text keep the same relation to each other and stay readable.

One small BRAND record per clinic holds the result; the pictures have records of their own, next to the billing settings.
"""

import base64
import hashlib
import io
import math
from typing import Dict, List, Optional, Tuple

from PIL import Image, ImageChops, ImageFilter, ImageMath, ImageOps

from .repository import now_iso

# The set the app was designed with. The names are the CSS variables of frontend/css/premium.css.
BASE = {
    "ds-p-50": "#EEF8FD", "ds-p-75": "#E6F5FC", "ds-p-100": "#D6EFF9", "ds-p-150": "#BFE4F3", "ds-p-200": "#A9DEF1",
    "ds-p-300": "#6FCBE8", "ds-p-400": "#30B6DA", "ds-p-500": "#1A9AC3", "ds-p-600": "#147EA6", "ds-p-700": "#0F628A",
    "ds-p-800": "#103F63", "ds-p-900": "#0A2A44",
    "ds-s-50": "#F1F2FE", "ds-s-100": "#E0E3FC", "ds-s-500": "#6E7DEB", "ds-s-600": "#5160D8", "ds-s-700": "#3F4BB0",
    "ds-bg": "#F3F8FC", "ds-bg-2": "#E8F0F7", "ds-line": "#DDE7F0", "ds-line-2": "#EBF1F6",
    "wash-1": "#D3EEF9", "wash-2": "#E7E8FD", "wash-3": "#FFF0EA",
}
# The contrast against white that each must keep
ON_WHITE = {"ds-p-600": 4.5, "ds-p-700": 6.0, "ds-p-800": 9.0, "ds-p-900": 12.0, "ds-s-600": 4.5, "ds-s-700": 6.0}
SOLID = ("ds-p-400", "ds-p-700", "ds-p-800")     # also needed as "r, g, b" for see-through shadows
LOGO_SIDE, LOGO_KB = 500, 60
PAD_SIZE, PAD_KB = (1240, 1754), 240        # A4 at 150 dpi. An emailed PDF is stored in one 400 KB record, letterpad included
MAX_PIXELS = 40_000_000
PAD_AREA = {"top": 0.24, "bottom": 0.90}    # the part of a letterpad to write on, when it can't be measured


ASKED_SINCE = "2026-12-25T19:30"     # clinics that finished their profile before this were never asked for a logo or a letterpad


class BadPicture(ValueError):
    """The text is for the person who chose the picture."""


# ---------- colour arithmetic (OKLCH: equal steps look equal) ----------

def _rgb(hex_: str) -> Tuple[float, float, float]:
    return tuple(int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5))


def _linear(v: float) -> float:
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def _lch(rgb: Tuple[float, float, float]) -> Tuple[float, float, float]:
    r, g, b = (_linear(v) for v in rgb)
    l_ = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    light = 0.2104542553 * l_ + 0.7936177850 * m - 0.0040720468 * s
    a = 1.9779984951 * l_ - 2.4285922050 * m + 0.4505937099 * s
    b_ = 0.0259040371 * l_ + 0.7827717662 * m - 0.8086757660 * s
    return light, math.hypot(a, b_), math.degrees(math.atan2(b_, a)) % 360


def _srgb(light: float, chroma: float, hue: float) -> Tuple[float, float, float]:
    a, b_ = chroma * math.cos(math.radians(hue)), chroma * math.sin(math.radians(hue))
    l_ = (light + 0.3963377774 * a + 0.2158037573 * b_) ** 3
    m = (light - 0.1055613458 * a - 0.0638541728 * b_) ** 3
    s = (light - 0.0894841775 * a - 1.2914855480 * b_) ** 3
    lin = (4.0767416621 * l_ - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l_ + 2.6097574011 * m - 0.3413193965 * s,
           -0.0041960863 * l_ - 0.7034186147 * m + 1.7076147010 * s)
    return tuple(12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055 for v in lin)


def _hex(light: float, chroma: float, hue: float) -> str:
    """The nearest colour a screen can show: less colourful when needed, never lighter or of another hue."""
    rgb = _srgb(light, chroma, hue)
    while chroma > 0 and not all(-0.002 <= v <= 1.002 for v in rgb):
        chroma = max(0.0, chroma - 0.004)
        rgb = _srgb(light, chroma, hue)
    return "#" + "".join(f"{round(min(1, max(0, v)) * 255):02X}" for v in rgb)


def contrast(hex_: str) -> float:
    """Against white, as WCAG counts it (4.5 is the least for text)."""
    r, g, b = (_linear(v) for v in _rgb(hex_))
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)


# ---------- the logo's colours ----------

def logo_hues(image: bytes) -> List[Tuple[float, float]]:
    """The one or two main colours of a logo as (hue, chroma); empty for a black, white or grey logo."""
    with Image.open(io.BytesIO(image)) as picture:
        picture = picture.convert("RGBA")
        picture.thumbnail((96, 96))
        pixels = list(picture.getdata())
    drawn, bins = 0, [[0.0, 0.0, 0.0] for _ in range(36)]
    seen: Dict[tuple, Tuple[float, float, float]] = {}
    for r, g, b, alpha in pixels:
        if alpha < 128:
            continue
        key = (r >> 3, g >> 3, b >> 3)
        if key not in seen:
            seen[key] = _lch(((r | 4) / 255, (g | 4) / 255, (b | 4) / 255))
        light, chroma, hue = seen[key]
        if light > 0.93 and chroma < 0.04:
            continue   # paper
        drawn += 1
        if chroma < 0.045 or light < 0.12:
            continue   # black, white, grey
        weight = math.sqrt(chroma) * (0.55 if 75 < hue < 120 else 1)   # yellow makes poor buttons: prefer the logo's other colour
        slot = bins[int(hue // 10) % 36]
        slot[0] += weight
        slot[1] += weight * chroma
        slot[2] += 1
    if not drawn or sum(b[2] for b in bins) < 0.04 * drawn:
        return []
    near = [sum(bins[(i + d) % 36][0] * w for d, w in ((-1, 0.6), (0, 1), (1, 0.6))) for i in range(36)]

    def colour(i: int) -> Tuple[float, float]:
        group = [((i + d) % 36, bins[(i + d) % 36]) for d in (-1, 0, 1)]
        total = sum(b[0] for _, b in group)
        x = sum(b[0] * math.cos(math.radians(n * 10 + 5)) for n, b in group)
        y = sum(b[0] * math.sin(math.radians(n * 10 + 5)) for n, b in group)
        return math.degrees(math.atan2(y, x)) % 360, sum(b[1] for _, b in group) / total

    first = max(range(36), key=near.__getitem__)
    others = [i for i in range(36) if min((i - first) % 36, (first - i) % 36) >= 5 and near[i] >= 0.2 * near[first]]
    return [colour(first), *([colour(max(others, key=near.__getitem__))] if others else [])]


def theme(image: bytes, own: bool = False) -> Dict[str, str]:
    """CSS variables for this logo; empty = the app's own set fits (Move Better's logo, which that set was made from)."""
    hues, (_, base_chroma, base_hue) = logo_hues(image), _lch(_rgb(BASE["ds-p-500"]))
    if own and hues and abs((hues[0][0] - base_hue + 180) % 360 - 180) < 40:
        return {}
    main, strength = (hues[0][0], max(0.6, min(1.7, hues[0][1] / base_chroma))) if hues else (250.0, 0.28)   # no colours: slate
    out = {}
    for name, hex_ in BASE.items():
        light, chroma, hue = _lch(_rgb(hex_))
        if name.startswith("ds-s") or name == "wash-2":       # the second colour: the logo's own, if it has one
            hue, chroma = (hues[1][0], chroma) if len(hues) > 1 else (hue, chroma)
        elif name != "wash-3":
            # Dark yellow looks muddy: a golden logo gets bronze shades instead.
            dark = max(0.0, min(1.0, (0.85 - light) / 0.35))
            hue = main - (main - 62) * dark if 62 < main < 118 else main
            chroma *= strength if light < 0.9 else min(strength, 1.0)
        colour = _hex(light, chroma, hue)
        while contrast(colour) < ON_WHITE.get(name, 0):
            light -= 0.01
            colour = _hex(light, chroma, hue)
        out[name] = colour
    end = _hex(0.66, min(hues[1][1], 0.17), hues[1][0]) if len(hues) > 1 else "#8A8E91"
    out["line-end"] = end     # the second colour of the logo closes the line under the header
    for name in SOLID:
        out[name.replace("ds-p-", "ds-c")] = ", ".join(str(round(v * 255)) for v in _rgb(out[name]))
    return out


# ---------- pictures ----------

def _open(data: bytes) -> Image.Image:
    try:
        picture = Image.open(io.BytesIO(data), formats=("PNG", "JPEG", "WEBP"))
        if picture.width * picture.height > MAX_PIXELS:
            raise BadPicture("This picture is too large. Please choose a smaller one.")
        return ImageOps.exif_transpose(picture)
    except BadPicture:
        raise
    except Exception:  # noqa: BLE001 (Pillow raises many kinds of error for a broken file)
        raise BadPicture("Please choose a PNG or JPEG picture.") from None


def face_picture(data: bytes) -> bytes:
    """A person's photo: the middle square, small enough to keep in the database."""
    square = ImageOps.fit(_open(data).convert("RGBA"), (320, 320), Image.Resampling.LANCZOS, centering=(0.5, 0.4))
    paper = Image.new("RGB", square.size, "white")
    paper.paste(square, mask=square.getchannel("A"))
    return _bytes(paper, "JPEG", quality=84)


def _bytes(picture: Image.Image, kind: str, **options) -> bytes:
    out = io.BytesIO()
    picture.save(out, kind, **options)
    return out.getvalue()


def logo_picture(data: bytes) -> bytes:
    """The uploaded logo without the empty border around it, as a PNG small enough for its record."""
    picture = _open(data).convert("RGBA")
    picture.thumbnail((1200, 1200))
    paper = Image.new("RGBA", picture.size, "white")
    paper.alpha_composite(picture)
    drawn = ImageChops.invert(paper.convert("L")).point(lambda v: 255 if v > 14 else 0).getbbox()
    alpha = picture.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox()
    if not alpha:
        raise BadPicture("This picture is empty. Please choose another logo.")
    # A white logo on a clear background has nothing "drawn" on paper: keep all of it.
    picture = picture.crop(drawn or alpha)
    for side in (LOGO_SIDE, 380, 260):
        picture.thumbnail((side, side))
        for small in (picture, picture.quantize(256, method=Image.Quantize.FASTOCTREE)):
            png = _bytes(small, "PNG", optimize=True)
            if len(png) <= LOGO_KB * 1024:
                return png
    raise BadPicture("This picture is too detailed. Please choose a simpler logo.")


def letterpad_picture(data: bytes) -> Tuple[bytes, dict]:
    """A photo of a blank letterpad as a clean A4 page, and the part of it that is empty."""
    picture = _open(data).convert("RGB")
    w, h = picture.size
    if w > h:
        raise BadPicture("Please use a picture of the whole letterpad, standing upright.")
    ratio, a4 = h / w, PAD_SIZE[1] / PAD_SIZE[0]
    if not 0.88 < ratio / a4 < 1.14:      # not A4 paper: keep its shape, with white below or beside it
        box = ImageOps.pad(picture, PAD_SIZE, color="white", centering=(0.5, 0))
    else:
        box = picture.resize(PAD_SIZE, Image.Resampling.LANCZOS)
    light = _paper_light(box).resize(PAD_SIZE, Image.Resampling.BICUBIC)      # then even out the shadows with it
    clean = Image.merge("RGB", [ImageMath.lambda_eval(lambda a: a["convert"](a["min"](a["c"] * 262 / a["p"], 255), "L"), c=c, p=light)
                                for c in box.split()])
    clean = clean.point(lambda v: 255 if v > 243 else v)
    area = empty_area(clean)
    for quality in (82, 72, 62, 50, 38):
        jpeg = _bytes(clean, "JPEG", quality=quality, optimize=True)
        if len(jpeg) <= PAD_KB * 1024:
            return jpeg, area
    raise BadPicture("This picture has too much detail. Please photograph a blank letterpad in good light.")


def _paper_light(page: Image.Image) -> Image.Image:
    """How bright the bare paper is at each place of the photo. Under print it is taken from the paper around it, so a wide
    coloured band keeps its colour."""
    small = page.resize((62, 88), Image.Resampling.BOX)
    pixels = list(small.getdata())
    bright = sorted(min(p) for p in pixels)[int(len(pixels) * 0.9)]
    paper = Image.new("L", small.size)
    paper.putdata([255 if max(p) - min(p) < 40 and min(p) > 0.55 * bright else 0 for p in pixels])
    paper = paper.filter(ImageFilter.MinFilter(3))       # not the pixels that mix paper and print
    grey = ImageChops.multiply(small.convert("L"), paper)
    light = [None] * len(pixels)
    for radius in (2, 5, 12, 30):                         # the nearest paper that there is
        top, part = (list(i.filter(ImageFilter.GaussianBlur(radius)).getdata()) for i in (grey, paper))
        light = [v if v is not None else (t * 255 / p if p > 40 else None) for v, t, p in zip(light, top, part, strict=True)]
    out = Image.new("L", small.size)
    out.putdata([int(max(90, min(255, v if v is not None else bright))) for v in light])
    return out.filter(ImageFilter.GaussianBlur(1.5))


def check_letterpad(image: bytes) -> None:
    """Only what `letterpad_picture` made is stored."""
    with _open(image) as picture:
        if image[:2] != b"\xff\xd8" or picture.size != PAD_SIZE or len(image) > PAD_KB * 1024:
            raise BadPicture("Please choose the picture again.")
        picture.load()


def empty_area(page: Image.Image) -> dict:
    """The tallest band without print, as parts of the page height. Faint watermarks don't count as print."""
    small = page.convert("L").resize((124, 200), Image.Resampling.BOX).crop((6, 0, 118, 200))
    rows = [sum(1 for x in range(small.width) if small.getpixel((x, y)) < 205) for y in range(200)]
    best, start = (0, 0), None
    for y in range(201):
        if y < 200 and rows[y] <= 2:
            start = y if start is None else start
        elif start is not None:
            best = max(best, (y - start, start))
            start = None
    height, top = best
    if height < 80:     # less than 40% of the page is free: not a blank letterpad, let the person place the lines
        return dict(PAD_AREA)
    return {"top": round(min(max(top / 200 + 0.015, 0.05), 0.5), 3), "bottom": round(min(max((top + height) / 200 - 0.015, 0.6), 0.965), 3)}


# ---------- the clinic's record ----------

def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


def version(name: str, record: dict) -> str:
    """Changes with the name, the logo or the letterpad: then everyone's app takes the new look."""
    return digest("\n".join([name, record.get("logo_id") or "", record.get("pad_id") or ""]).encode())


def read(st, clinic_name: str) -> dict:
    """The clinic's BRAND record. A logo saved before there was such a record is measured once."""
    found = st.get(st.clinic_pk, "BRAND")
    if found is None:
        logo = st.logo()
        found = save(st, {}, logo_fields(logo, clinic_name)) if logo else {}
    return found


def save(st, record: dict, changes: dict) -> dict:
    record = {**record, **changes, "updated_at": now_iso()}
    st.put({"PK": st.clinic_pk, "SK": "BRAND", "type": "clinic_brand", **record})
    return record


def logo_fields(image: Optional[bytes], clinic_name: str) -> dict:
    from .letterhead import is_move_better

    return {"logo_id": digest(image), "theme": theme(image, is_move_better(clinic_name))} if image else {"logo_id": "", "theme": {}}


# Pictures by content, so a letterpad (up to 60 database read units) is read once per server, not once per PDF.
_pads: Dict[str, bytes] = {}


def letterpad(st, record: dict) -> Optional[bytes]:
    pad_id = record.get("pad_id")
    if not pad_id:
        return None
    if pad_id not in _pads:
        data = st.picture("LETTERPAD")
        if data is None:
            return None
        if len(_pads) >= 8:
            _pads.clear()
        _pads[pad_id] = data
    return _pads[pad_id]


def as_data_url(image: bytes) -> str:
    kind = "png" if image[:4] == b"\x89PNG" else "jpeg"
    return f"data:image/{kind};base64,{base64.b64encode(image).decode()}"


def from_data_url(value: str) -> bytes:
    try:
        return base64.b64decode(value.split(",", 1)[1], validate=True)
    except (IndexError, ValueError):
        raise BadPicture("Please choose the picture again.") from None
