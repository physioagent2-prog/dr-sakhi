"""Catch email addresses that can't receive mail before an account is made.

What this can tell: the address is well formed, its domain exists and accepts mail (MX record),
and it isn't a throwaway inbox. What nothing can tell for free and reliably: whether one particular
mailbox (say someone@gmail.com) exists. Gmail and most providers hide that on purpose, so the
verification link is what proves the inbox is real.
"""

import logging
from functools import lru_cache

import dns.exception
import dns.resolver
from email_validator import EmailNotValidError, validate_email

from .config import get_settings

logger = logging.getLogger("drsakhi.email_check")

# Common throwaway-inbox services. Free to extend.
DISPOSABLE_DOMAINS = frozenset(
    """
    mailinator.com guerrillamail.com guerrillamail.net sharklasers.com 10minutemail.com tempmail.com
    temp-mail.org yopmail.com trashmail.com getnada.com dispostable.com maildrop.cc throwawaymail.com
    fakeinbox.com mintemail.com mohmal.com emailondeck.com tempail.com burnermail.io moakt.com
    """.split()
)

# Typos of big providers that people make often.
TYPO_DOMAINS = {
    "gmial.com": "gmail.com", "gmal.com": "gmail.com", "gmail.co": "gmail.com", "gamil.com": "gmail.com",
    "gmail.con": "gmail.com", "gnail.com": "gmail.com", "yahooo.com": "yahoo.com", "yaho.com": "yahoo.com",
    "hotmal.com": "hotmail.com", "outlok.com": "outlook.com", "rediffmal.com": "rediffmail.com",
}

BAD = "Enter a valid email, like name@example.com."


@lru_cache(maxsize=512)
def _domain_accepts_mail(domain: str) -> bool:
    resolver = dns.resolver.Resolver()
    resolver.lifetime = 3.0
    try:
        answers = resolver.resolve(domain, "MX")
        return any(str(r.exchange).strip(".") for r in answers)  # a "null MX" (.) means no mail
    except dns.resolver.NoAnswer:
        # No MX: mail falls back to the domain's own address record
        try:
            resolver.resolve(domain, "A")
            return True
        except dns.exception.DNSException:
            return False
    except dns.resolver.NXDOMAIN:  # the domain doesn't exist
        return False
    except dns.exception.DNSException as exc:  # timeout: don't block sign up on our own network trouble
        logger.warning("MX lookup for %s failed: %s", domain, exc)
        return True


def check(email: str) -> tuple:
    """Returns (ok, message)."""
    try:
        info = validate_email(email, check_deliverability=False)
    except EmailNotValidError:
        return False, BAD
    domain = info.domain.lower()
    if domain in TYPO_DOMAINS:
        return False, f"Did you mean @{TYPO_DOMAINS[domain]}? {BAD}"
    if domain in DISPOSABLE_DOMAINS:
        return False, "Temporary email addresses can't be used. " + BAD
    if get_settings().EMAIL_DNS_CHECK and not _domain_accepts_mail(domain):
        return False, BAD
    return True, ""
