"""What a document design is. Every value has a limit, so any saved design can be printed."""

import re
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

FONTS = {
    "Inter": "Inter (clear)",
    "PlusJakartaSans": "Plus Jakarta (modern)",
    "Poppins": "Poppins (friendly)",
    "Lora": "Lora (classic)",
    "RobotoCondensed": "Roboto Condensed (narrow)",
}
HEADERS = {
    "": "Automatic: your letterpad, or the standard letterhead",
    "letterpad": "Your letterpad",
    "classic": "Standard letterhead",
    "center": "Logo in the middle",
    "left": "Logo and name on one line",
    "band": "Coloured band",
    "text": "Name only, no logo",
    "none": "Nothing (for pre-printed paper)",
}
FOOTERS = {"": "Simple line", "contact": "Clinic contact details", "band": "Coloured band", "none": "Nothing"}
HEADINGS = {"": "Standard", "line": "Line below", "bar": "Colour bar", "fill": "Coloured strip", "plain": "Plain", "caps": "Small capitals"}
LANGUAGES = {"en": "English", "hi": "हिन्दी (Hindi)", "mr": "मराठी (Marathi)"}
DATES = {"": "Standard", "short": "25 Dec 2026", "long": "25 December 2026", "slash": "25/12/2026", "dash": "25-12-2026"}
TIMES = {"": "4:30 PM", "24": "16:30"}
ROWS = {"": "Lines and light stripes", "lines": "Lines only", "grid": "Full grid", "plain": "No lines"}
CUSTOM = re.compile(r"^custom-[a-z0-9]{4,12}$")
MAX_CUSTOM = 10

Color = Field(default="", pattern=r"^(#[0-9A-Fa-f]{6})?$")
ThemeColor = Field(
    default="", pattern=r"^(#[0-9A-Fa-f]{6}|brand|accent|sky|tint)?$", description="Or the name of one of the clinic's own colours"
)


class _Part(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Style(_Part):
    """How one section looks. None or "" = as the document."""

    font: Literal["", "Inter", "PlusJakartaSans", "Poppins", "Lora", "RobotoCondensed"] = ""
    size: Optional[int] = Field(default=None, ge=70, le=200, description="Text size in % of normal")
    heading_size: Optional[int] = Field(default=None, ge=70, le=250)
    line: Optional[int] = Field(default=None, ge=80, le=220, description="Line spacing in %")
    bold: Optional[bool] = None
    color: str = ThemeColor
    heading_color: str = ThemeColor
    background: str = ThemeColor
    align: Literal["", "left", "center", "right"] = ""
    before: Optional[float] = Field(default=None, ge=0, le=60, description="Space above, mm")
    after: Optional[float] = Field(default=None, ge=0, le=60)
    inset: Optional[float] = Field(default=None, ge=0, le=40, description="Extra margin left and right, mm")
    pad: Optional[float] = Field(default=None, ge=0, le=15, description="Space inside the box, mm")
    border: Literal["", "none", "solid", "dashed", "dotted", "top", "bottom", "left"] = ""
    border_color: str = ThemeColor
    border_width: Optional[float] = Field(default=None, ge=0.1, le=2)
    radius: Optional[float] = Field(default=None, ge=0, le=8)
    width: Optional[int] = Field(default=None, ge=20, le=100, description="% of the page width")
    height: Optional[float] = Field(default=None, ge=0, le=200, description="At least this high, mm")
    place: Literal["", "row", "beside", "under"] = ""
    side: Literal["", "left", "center", "right"] = ""


class Section(_Part):
    id: str = Field(max_length=24)
    on: bool = True
    title: str = Field(default="", max_length=120)
    text: str = Field(default="", max_length=3000)
    when: str = Field(default="", max_length=40, description="Custom text: print it only when this placeholder has a value")
    new_page: bool = False
    opts: Dict[str, object] = Field(default_factory=dict)
    style: Style = Field(default_factory=Style)


class PageSetup(_Part):
    size: Literal["A4", "A5", "Letter"] = "A4"
    landscape: bool = False
    side: float = Field(default=14, ge=6, le=40, description="Left and right margin, mm")
    top: float = Field(default=14, ge=5, le=80, description="Top margin where there is no header, mm")
    bottom: Optional[float] = Field(default=None, ge=8, le=60)
    numbers: bool = True
    keep: bool = Field(default=False, description="Move a section to the next page rather than splitting it, when it fits there")
    quality: Literal["standard", "print", "email"] = "standard"


class Look(_Part):
    """ "" or None = as in Branding."""

    primary: str = Color
    secondary: str = Color
    accent: str = Color
    text: str = Color
    heading_font: Literal["", "Inter", "PlusJakartaSans", "Poppins", "Lora", "RobotoCondensed"] = ""
    body_font: Literal["", "Inter", "PlusJakartaSans", "Poppins", "Lora", "RobotoCondensed"] = ""
    size: int = Field(default=100, ge=70, le=150)
    heading_size: int = Field(default=100, ge=70, le=200)
    line: int = Field(default=100, ge=80, le=200)
    headings: Literal["", "line", "bar", "fill", "plain", "caps"] = ""
    header: Optional[Literal["", "letterpad", "classic", "center", "left", "band", "text", "none"]] = None
    header_first: bool = Field(default=False, description="Header on the first page only")
    logo_size: int = Field(default=100, ge=40, le=180)
    logo_side: Literal["", "left", "center", "right"] = ""
    footer: Optional[Literal["", "contact", "band", "none"]] = None
    footer_text: str = Field(default="", max_length=300)


class Table(_Part):
    head_color: str = ThemeColor
    head_text: str = ThemeColor
    rows: Literal["", "lines", "grid", "plain"] = ""
    line_color: str = ThemeColor
    space: float = Field(default=1.3, ge=0.3, le=6, description="Space above and below the text of a row, mm")
    size: int = Field(default=100, ge=70, le=150)


class Watermark(_Part):
    kind: Literal["", "text", "logo"] = ""
    text: str = Field(default="", max_length=40)
    strength: int = Field(default=8, ge=3, le=30, description="% ink")
    size: int = Field(default=100, ge=40, le=200)


class Design(_Part):
    v: Literal[1] = 1
    language: Literal["en", "hi", "mr"] = "en"
    dates: Literal["", "short", "long", "slash", "dash"] = ""
    times: Literal["", "24"] = ""
    page: PageSetup = Field(default_factory=PageSetup)
    look: Look = Field(default_factory=Look)
    table: Table = Field(default_factory=Table)
    watermark: Watermark = Field(default_factory=Watermark)
    sections: List[Section] = Field(default_factory=list, max_length=50)


class Branding(_Part):
    """Shared by all documents. Name, address, phone, email and logo are on the clinic details page; GSTIN is in Billing settings."""

    tagline: str = Field(default="", max_length=120)
    use_alt_logo: bool = False
    primary: str = Color
    secondary: str = Color
    accent: str = Color
    heading_font: Literal["", "Inter", "PlusJakartaSans", "Poppins", "Lora", "RobotoCondensed"] = ""
    body_font: Literal["", "Inter", "PlusJakartaSans", "Poppins", "Lora", "RobotoCondensed"] = ""
    header: Literal["", "letterpad", "classic", "center", "left", "band", "text", "none"] = ""
    footer: Literal["", "contact", "band", "none"] = ""
    show: Dict[Literal["doctor", "address", "phone", "email", "website", "gstin", "registration"], bool] = Field(default_factory=dict)
    version: Optional[int] = None

    @field_validator("tagline")
    @classmethod
    def _one_line(cls, v):
        return re.sub(r"\s+", " ", v)
