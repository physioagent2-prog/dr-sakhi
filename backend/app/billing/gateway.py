"""What an online payment gateway has to provide to be connected later. None is connected, so nothing here takes
money or pretends to.

To connect one: write a class with these two methods, add a webhook route that calls `verify` and then
`service.record_payment(..., source="gateway")` with the gateway's payment id as `request_id`. That id makes a
webhook delivered twice count once, and balances, receipts and history work as they do for manual payments.
"""

from typing import Mapping, Optional, Protocol


class PaymentGateway(Protocol):
    def create_payment_link(self, invoice: dict, amount_paise: int) -> str:
        """An address where the patient can pay this invoice."""

    def verify(self, headers: Mapping[str, str], body: bytes) -> Optional[dict]:
        """Checks the webhook's signature. Returns clinic_id, invoice_id, payment_id, amount_paise and method for a
        captured payment, None for other events, and raises ValueError when the signature is wrong."""
