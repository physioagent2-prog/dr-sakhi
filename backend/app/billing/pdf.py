"""Invoice, receipt and credit note PDFs. Input is what service.document() returns; how they look is in documents/."""

from typing import Optional

from ..documents import bills, words
from ..documents.bills import file_name
from ..documents.engine import qr_png

__all__ = ["credit_note_pdf", "day", "file_name", "invoice_pdf", "qr_png", "receipt_pdf"]


def invoice_pdf(d: dict, pad: Optional[dict] = None) -> bytes:
    return bytes(bills.invoice(d, pad).output())


def receipt_pdf(d: dict, payment: dict, pad: Optional[dict] = None) -> bytes:
    return bytes(bills.receipt(d, payment, pad).output())


def credit_note_pdf(d: dict, pad: Optional[dict] = None) -> bytes:
    return bytes(bills.credit_note(d, pad).output())


def day(value: Optional[str]) -> str:
    return words.day(value, "short", "en") if value else "-"
