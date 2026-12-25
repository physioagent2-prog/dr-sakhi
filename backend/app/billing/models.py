"""Request bodies. Amounts are whole paise (₹700.00 = 70000), tax rates are basis points (18% = 1800)."""

import re
from datetime import date as Date
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from . import gst

MAX_PAISE = 1_00_00_000_00  # one crore rupees
TaxTreatment = Literal["not_set", "exempt", "nil_rated", "taxable"]
PaymentMethod = Literal["cash", "upi", "card", "bank_transfer", "cheque", "other"]
RequestId = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$",
                  description="Made by the app once per action. Sending the same request again never repeats the action.")


class _In(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


def _sac(v: str) -> str:
    if v and not re.fullmatch(r"\d{4,8}", v):
        raise ValueError("A SAC or HSN code has 4 to 8 digits.")
    return v


class BillingSettingsIn(_In):
    gst_mode: Literal["not_set", "unregistered", "registered", "composition"] = "not_set"
    legal_name: str = Field(default="", max_length=150)
    gstin: str = Field(default="", max_length=15)
    state_code: str = Field(default="", max_length=2)
    invoice_prefix: str = Field(default="INV", pattern=r"^[A-Z0-9]{1,4}$")
    receipt_prefix: str = Field(default="RCT", pattern=r"^[A-Z0-9]{1,4}$")
    credit_note_prefix: str = Field(default="CN", pattern=r"^[A-Z0-9]{1,4}$")
    first_invoice_number: int = Field(default=1, ge=1, le=99999, description="Used only for the first invoice of a "
                                      "financial year, e.g. when moving from another billing system")
    due_days: int = Field(default=0, ge=0, le=365)
    round_to_rupee: bool = True
    upi_id: str = Field(default="", max_length=100)
    bank_details: str = Field(default="", max_length=400)
    payment_instructions: str = Field(default="", max_length=600)
    terms: str = Field(default="", max_length=1500)
    signatory_name: str = Field(default="", max_length=100)
    sender_name: str = Field(default="", max_length=100)
    reply_to: Optional[EmailStr] = None
    review_url: Optional[str] = Field(default=None, max_length=300, description="Google review link, printed as a QR code at the end of "
                                      "every PDF and email. Empty = none; null = never chosen")
    version: Optional[int] = None

    @field_validator("gstin", "invoice_prefix", "receipt_prefix", "credit_note_prefix", mode="before")
    @classmethod
    def _upper(cls, v):
        return v.strip().upper() if isinstance(v, str) else v

    @field_validator("reply_to", mode="before")
    @classmethod
    def _blank(cls, v):
        return v or None

    @field_validator("sender_name")
    @classmethod
    def _one_line(cls, v):
        return re.sub(r"[\r\n]+", " ", v)

    @field_validator("review_url")
    @classmethod
    def _link(cls, v):
        if v and not re.fullmatch(r"https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[\x21-\x7e]*)?", v):
            raise ValueError("Enter the full Google review link, starting with https://")
        return v

    @field_validator("upi_id")
    @classmethod
    def _upi(cls, v):
        if v and not re.fullmatch(r"[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}", v):
            raise ValueError("Enter a UPI ID like clinic@bank.")
        return v

    @model_validator(mode="after")
    def _gst(self):
        if self.gst_mode in ("registered", "composition"):
            if not gst.gstin_ok(self.gstin):
                raise ValueError("Enter a valid 15-character GSTIN.")
            self.state_code = self.gstin[:2]
        else:
            self.gstin = ""
        if self.state_code and self.state_code not in gst.STATES:
            raise ValueError("Choose the clinic's state.")
        if len({self.invoice_prefix, self.receipt_prefix, self.credit_note_prefix}) < 3:
            raise ValueError("Invoices, receipts and credit notes need different prefixes.")
        return self


class ServiceIn(_In):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(default="", max_length=60)
    description: str = Field(default="", max_length=200)
    kind: Literal["service", "charge"] = "service"
    sac: str = Field(default="", max_length=8)
    rate_paise: int = Field(ge=0, le=MAX_PAISE)
    tax_treatment: TaxTreatment = "not_set"
    tax_rate_bp: int = Field(default=0, ge=0, le=10000)
    active: bool = True
    covers: Literal["", "assessment", "all"] = Field(default="", description="Only for the yearly family plan: the visits it pays for")
    version: Optional[int] = None

    _check_sac = field_validator("sac")(classmethod(lambda cls, v: _sac(v)))

    @model_validator(mode="after")
    def _tax(self):
        if self.tax_treatment != "taxable":
            self.tax_rate_bp = 0
        elif not self.tax_rate_bp:
            raise ValueError("Enter the GST rate for a taxable service.")
        return self


class FamilyIn(_In):
    members: List[str] = Field(max_length=30, description="Patient ids. The person who bought the plan is always on it")
    version: int


class LineIn(_In):
    service_id: str = Field(default="", max_length=64)
    description: str = Field(min_length=1, max_length=200)
    category: str = Field(default="", max_length=60)
    kind: Literal["service", "charge"] = "service"
    date: Optional[Date] = None
    session_ref: str = Field(default="", max_length=80, description="From GET /patients/{id}/sessions")
    sac: str = Field(default="", max_length=8)
    quantity: int = Field(default=1, ge=1, le=999)
    rate_paise: int = Field(ge=0, le=MAX_PAISE)
    discount_paise: int = Field(default=0, ge=0)
    tax_treatment: TaxTreatment = "not_set"
    tax_rate_bp: int = Field(default=0, ge=0, le=10000)

    _check_sac = field_validator("sac")(classmethod(lambda cls, v: _sac(v)))


class DiscountIn(_In):
    type: Literal["amount", "percent"] = "amount"
    value: int = Field(default=0, ge=0, le=MAX_PAISE, description="Paise, or basis points for a percentage")
    reason: str = Field(default="", max_length=120)

    @model_validator(mode="after")
    def _limit(self):
        if self.type == "percent" and self.value > 10000:
            raise ValueError("A discount can't be more than 100%.")
        return self


class DraftIn(_In):
    lines: List[LineIn] = Field(default=[], max_length=40)
    discount: DiscountIn = DiscountIn()
    place_of_supply: str = Field(default="", max_length=2, description="GST state code. Empty = the clinic's state")
    billing_name: str = Field(default="", max_length=150)
    billing_address: str = Field(default="", max_length=300)
    buyer_gstin: str = Field(default="", max_length=15)
    notes: str = Field(default="", max_length=600)
    version: Optional[int] = None

    @field_validator("buyer_gstin", mode="before")
    @classmethod
    def _gstin(cls, v):
        v = str(v or "").strip().upper()
        if v and not gst.gstin_ok(v):
            raise ValueError("Enter a valid 15-character GSTIN for the bill-to party.")
        return v

    @field_validator("place_of_supply")
    @classmethod
    def _state(cls, v):
        if v and v not in gst.STATES:
            raise ValueError("Choose a state for the place of supply.")
        return v

    @model_validator(mode="after")
    def _refs(self):
        refs = [ln.session_ref for ln in self.lines if ln.session_ref]
        if len(refs) != len(set(refs)):
            raise ValueError("The same session is on this invoice twice.")
        return self


class NewDraftIn(DraftIn):
    patient_id: str = Field(max_length=64)
    request_id: str = RequestId


class IssueIn(_In):
    version: int = Field(description="The draft version that was reviewed. 409 stale_version if it changed since")


class PaymentIn(_In):
    request_id: str = RequestId
    amount_paise: int = Field(gt=0, le=MAX_PAISE)
    method: PaymentMethod
    reference: str = Field(default="", max_length=80)
    paid_on: Optional[Date] = None
    note: str = Field(default="", max_length=200)
    confirm_duplicate: bool = Field(default=False, description="Record it although it looks like one already recorded")


class ReverseIn(_In):
    reason: Literal["entry_error", "bounced", "refunded", "moved"]
    note: str = Field(min_length=3, max_length=200)


class CancelIn(_In):
    reason: str = Field(min_length=3, max_length=300)
    version: int


class EmailIn(_In):
    request_id: str = RequestId
    to: EmailStr = Field(description="The address shown to the user. Refused if it isn't the one on the patient's record")
    document: Literal["invoice", "receipt", "credit_note"] = "invoice"
    payment_id: str = Field(default="", max_length=64)
