"""Facts about Indian GST that the law fixes (state codes, GSTIN format, which document to issue).

Tax rates and which service is exempt are NOT here: every clinic sets those in Billing settings, with its accountant.
"""

import re
from typing import List

STATES = {
    "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
    "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
    "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
    "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
    "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka",
    "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
    "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
}
# Union territories without their own legislature charge UTGST where a state charges SGST.
UTGST_STATES = {"04", "26", "31", "35", "38"}

_GSTIN = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def gstin_ok(value: str) -> bool:
    """Format, state code and check digit (catches typing mistakes; it does not prove the GSTIN is active)."""
    if not _GSTIN.match(value or "") or value[:2] not in STATES:
        return False
    total = 0
    for i, ch in enumerate(value[:14]):
        product = _CHARS.index(ch) * (2 if i % 2 else 1)
        total += product // 36 + product % 36
    return _CHARS[(36 - total % 36) % 36] == value[14]


def state_tax_name(state_code: str) -> str:
    return "UTGST" if state_code in UTGST_STATES else "SGST"


def document_title(gst_mode: str, treatments: List[str]) -> str:
    """CGST Rules 46, 46A and 49: the heading depends on the clinic's registration and what was supplied."""
    if gst_mode == "composition":
        return "Bill of Supply"
    if gst_mode != "registered":
        return "Invoice"
    kinds = set(treatments)
    if kinds == {"taxable"}:
        return "Tax Invoice"
    return "Invoice-cum-Bill of Supply" if "taxable" in kinds else "Bill of Supply"
