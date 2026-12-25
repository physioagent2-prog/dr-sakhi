"""Photos of a signature or a stamp on paper as clean pictures without the paper, so they can stand on any document."""

import io

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from ..brand import BadPicture, _open
from .engine import FONTS

SIDE, KB = 700, 90


def without_paper(data: bytes) -> bytes:
    """What is darker or more coloured than the paper stays, everything else becomes see-through. A PNG that is see-through
    already keeps its shape."""
    picture = _open(data)
    if picture.mode in ("RGBA", "LA", "PA") and picture.convert("RGBA").getchannel("A").getextrema()[0] < 40:
        out = picture.convert("RGBA")
    else:
        colour = picture.convert("RGB")
        colour.thumbnail((1400, 1400))
        darkest = colour.split()
        ink = ImageChops.darker(ImageChops.darker(darkest[0], darkest[1]), darkest[2])
        # The paper around each place, so that a shadow over the photo is not taken for ink.
        small = ink.resize((max(ink.width // 24, 1), max(ink.height // 24, 1)), Image.Resampling.BOX)
        paper = small.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2)).resize(ink.size, Image.Resampling.BICUBIC)
        lost = ImageChops.subtract(paper, ink)
        alpha = lost.point([0 if v < 26 else min(255, int((v - 26) * 3.4)) for v in range(256)])
        out = colour.convert("RGBA")
        out.putalpha(alpha)
    box = out.getchannel("A").point(lambda v: 255 if v > 60 else 0).getbbox()
    if not box or (box[2] - box[0]) * (box[3] - box[1]) < 200:
        raise BadPicture("Nothing could be found on this picture. Please use dark ink on white paper, in good light.")
    out = out.crop((max(box[0] - 6, 0), max(box[1] - 6, 0), min(box[2] + 6, out.width), min(box[3] + 6, out.height)))
    out.thumbnail((SIDE, SIDE), Image.Resampling.LANCZOS)
    while True:
        png = io.BytesIO()
        out.save(png, "PNG", optimize=True)
        if png.tell() <= KB * 1024:
            return png.getvalue()
        if out.width < 160:
            raise BadPicture("This picture has too much detail. Please use a photo of the ink on plain white paper.")
        out = out.resize((out.width * 4 // 5, max(out.height * 4 // 5, 1)), Image.Resampling.LANCZOS)


def exercise_picture(data: bytes) -> bytes:
    """A photo of an exercise, small enough for many of them in one plan."""
    picture = _open(data)
    if picture.mode in ("RGBA", "LA", "P", "PA"):
        clear = picture.convert("RGBA")
        picture = Image.new("RGB", clear.size, "white")
        picture.paste(clear, mask=clear.getchannel("A"))
    picture = picture.convert("RGB")
    if not 0.4 <= picture.width / picture.height <= 2.6:
        raise BadPicture("This picture is too long and narrow. Please crop it first.")
    for side, quality in ((640, 80), (640, 68), (520, 66), (420, 60), (340, 50)):
        small = picture.copy()
        small.thumbnail((side, side), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        small.save(out, "JPEG", quality=quality, optimize=True)
        if out.tell() <= KB * 1024:
            return out.getvalue()
    raise BadPicture("This picture has too much detail. Please choose another one.")


def sample_signature() -> bytes:
    """Stands in the preview for a signature that belongs to somebody else."""
    font = ImageFont.truetype(str(FONTS / "Lora-Regular.ttf"), 64)
    out = Image.new("RGBA", (420, 120), (0, 0, 0, 0))
    draw = ImageDraw.Draw(out)
    draw.text((20, 14), "Signature", font=font, fill=(40, 60, 130, 210))
    draw.line([(12, 104), (400, 88)], fill=(40, 60, 130, 210), width=4)
    png = io.BytesIO()
    out.rotate(4, expand=True, resample=Image.Resampling.BICUBIC).save(png, "PNG")
    return png.getvalue()
