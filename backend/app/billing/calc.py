"""Billing arithmetic. Every amount is a whole number of paise, so there are no floating point errors.

Order: line amount = rate x quantity - line discount; the invoice discount is then shared over the lines in
proportion to their amounts (GST is charged on the value after discount); tax is worked out per line and rounded
half up to the paisa; the grand total can be rounded to the rupee, shown as "Round off".
Tax rates are basis points: 1800 = 18%, 250 = 2.5%.
"""

from datetime import date, datetime, timedelta, timezone
from typing import List, Optional

IST = timezone(timedelta(hours=5, minutes=30))  # India has one time zone and no daylight saving


class BillingError(ValueError):
    """A bill that can't be made as asked. `code` is for the app, the message is shown to the user."""

    def __init__(self, code: str, message: str, status: int = 422, **extra):
        super().__init__(message)
        self.code, self.message, self.status, self.extra = code, message, status, extra


def now_ist() -> datetime:
    return datetime.now(IST)


def today_ist() -> date:
    return now_ist().date()


def financial_year(day: date) -> str:
    start = day.year if day.month >= 4 else day.year - 1
    return f"{start % 100:02d}-{(start + 1) % 100:02d}"


def percent_of(amount: int, basis_points: int) -> int:
    return (amount * basis_points + 5000) // 10000


def split_evenly(total: int, weights: List[int]) -> List[int]:
    """Shares `total` in proportion to `weights`, with nothing lost to rounding (largest remainder first)."""
    whole = sum(weights)
    if not whole or not total:
        return [0] * len(weights)
    shares = [total * w // whole for w in weights]
    order = sorted(range(len(weights)), key=lambda i: (-(total * weights[i] % whole), i))
    for i in order[: total - sum(shares)]:
        shares[i] += 1
    return shares


def calculate(lines: List[dict], discount: Optional[dict], *, charges_tax: bool, inter_state: bool, round_to_rupee: bool) -> dict:
    """Returns the lines with their amounts filled in, and the totals. `charges_tax` is true only for a
    clinic registered under regular GST; others never add tax, whatever a service's rate says."""
    out, nets = [], []
    for n, ln in enumerate(lines, 1):
        gross = ln["rate_paise"] * ln["quantity"]
        off = ln.get("discount_paise") or 0
        if off > gross:
            raise BillingError("discount_too_large", f"The discount on line {n} is more than its amount.")
        nets.append(gross - off)
        out.append({**ln, "gross_paise": gross, "discount_paise": off})
    net = sum(nets)

    discount = discount or {}
    if discount.get("type") == "percent":
        extra = percent_of(net, discount["value"])
    else:
        extra = discount.get("value") or 0
    if extra > net:
        raise BillingError("discount_too_large", "The discount is more than the invoice amount.")

    by_rate: dict = {}
    for ln, amount, share in zip(out, nets, split_evenly(extra, nets), strict=True):
        taxable = amount - share
        rate = ln.get("tax_rate_bp") or 0
        taxed = charges_tax and ln.get("tax_treatment") == "taxable"
        cgst = sgst = igst = 0
        if taxed and inter_state:
            igst = percent_of(taxable, rate)
        elif taxed:
            cgst = sgst = (taxable * rate + 10000) // 20000  # half the rate each, rounded half up
        ln.update({"invoice_discount_paise": share, "taxable_paise": taxable, "tax_rate_bp": rate if taxed else 0,
                   "cgst_paise": cgst, "sgst_paise": sgst, "igst_paise": igst,
                   "total_paise": taxable + cgst + sgst + igst})
        if taxed:
            row = by_rate.setdefault((ln.get("sac", ""), rate), {"sac": ln.get("sac", ""), "tax_rate_bp": rate, "taxable_paise": 0,
                                                                "cgst_paise": 0, "sgst_paise": 0, "igst_paise": 0})
            for k, v in (("taxable_paise", taxable), ("cgst_paise", cgst), ("sgst_paise", sgst), ("igst_paise", igst)):
                row[k] += v

    def add(key: str) -> int:
        return sum(ln[key] for ln in out)

    before = add("total_paise")
    total = (before + 50) // 100 * 100 if round_to_rupee else before
    return {"lines": out, "totals": {
        "gross_paise": add("gross_paise"), "line_discount_paise": add("discount_paise"), "invoice_discount_paise": extra,
        "discount_paise": add("discount_paise") + extra, "taxable_paise": add("taxable_paise"),
        "cgst_paise": add("cgst_paise"), "sgst_paise": add("sgst_paise"), "igst_paise": add("igst_paise"),
        "tax_paise": add("cgst_paise") + add("sgst_paise") + add("igst_paise"),
        "round_off_paise": total - before, "total_paise": total,
        "tax_rows": [by_rate[k] for k in sorted(by_rate)]}}


def payment_status(total: int, paid: int) -> str:
    if paid >= total:
        return "paid"
    return "partially_paid" if paid > 0 else "unpaid"


# ---------- wording ----------

def rupees(paise: int, symbol: str = "₹") -> str:
    """12345678 -> ₹1,23,456.78 (Indian grouping)"""
    sign, paise = ("-" if paise < 0 else ""), abs(paise)
    whole, rest = str(paise // 100), paise % 100
    head, tail = whole[:-3], whole[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return f"{sign}{symbol}{','.join([*groups, tail])}.{rest:02d}"


def percent(basis_points: int) -> str:
    return f"{basis_points / 100:.3f}".rstrip("0").rstrip(".") + "%"


_ONES = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
         "seventeen eighteen nineteen").split()
_TENS = "- - twenty thirty forty fifty sixty seventy eighty ninety".split()


def _words(n: int) -> str:
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else "-" + _ONES[n % 10])
    for size, name in ((10_000_000, "crore"), (100_000, "lakh"), (1000, "thousand"), (100, "hundred")):
        if n >= size:
            return f"{_words(n // size)} {name}" + (f" {_words(n % size)}" if n % size else "")
    return ""


def amount_in_words(paise: int) -> str:
    whole, rest = divmod(paise, 100)
    text = f"rupees {_words(whole)}" + (f" and {_words(rest)} paise" if rest else "") + " only"
    return text[0].upper() + text[1:]
