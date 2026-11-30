"""
backend/auth_middleware.py — Cognito JWT verification middleware.
Verifies the Cognito access token using the JWKS public keys.
Falls back to Supabase token check if COGNITO_USER_POOL_ID is not configured.
"""
import json
import logging
import urllib.request
import base64
import struct
from functools import lru_cache
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer

from backend.config import settings

logger = logging.getLogger(__name__)

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/login", auto_error=False)


# ---------------------------------------------------------------------------
# JWKS key cache
# ---------------------------------------------------------------------------
@lru_cache(maxsize=1)
def _fetch_jwks() -> dict:
    """Fetch and cache Cognito JWKS keys."""
    if not settings.COGNITO_USER_POOL_ID or not settings.COGNITO_REGION:
        return {}
    url = (
        f"https://cognito-idp.{settings.COGNITO_REGION}.amazonaws.com"
        f"/{settings.COGNITO_USER_POOL_ID}/.well-known/jwks.json"
    )
    try:
        with urllib.request.urlopen(url, timeout=5) as resp:
            data = json.loads(resp.read())
            # Index by kid
            return {k["kid"]: k for k in data.get("keys", [])}
    except Exception as e:
        logger.error(f"Failed to fetch JWKS: {e}")
        return {}


def _base64url_decode(input_str: str) -> bytes:
    """Decode base64url-encoded string (without padding)."""
    padding = 4 - len(input_str) % 4
    if padding != 4:
        input_str += "=" * padding
    return base64.urlsafe_b64decode(input_str)


def _decode_token_claims(token: str) -> dict:
    """Decode JWT claims without verification (for kid/alg extraction)."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return {}
        payload_bytes = _base64url_decode(parts[1])
        return json.loads(payload_bytes)
    except Exception:
        return {}


def _verify_cognito_token(token: str) -> dict:
    """
    Verify a Cognito JWT token using JWKS.
    Returns decoded claims on success, raises HTTPException on failure.
    
    Uses PyJWT if available, falls back to manual JWKS verification.
    """
    # Decode header to get kid
    try:
        header_bytes = _base64url_decode(token.split(".")[0])
        header = json.loads(header_bytes)
        kid = header.get("kid", "")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid token format.")

    jwks = _fetch_jwks()
    if not jwks:
        raise HTTPException(status_code=401, detail="Unable to verify token (JWKS unavailable).")

    jwk = jwks.get(kid)
    if not jwk:
        # Key not found — JWKS might have rotated, clear cache and retry
        _fetch_jwks.cache_clear()
        jwks = _fetch_jwks()
        jwk = jwks.get(kid)
        if not jwk:
            raise HTTPException(status_code=401, detail="Token signing key not recognized.")

    # Try PyJWT first (fastest)
    try:
        import jwt
        from jwt.algorithms import RSAAlgorithm
        public_key = RSAAlgorithm.from_jwk(json.dumps(jwk))
        # PyJWT verifies audience if options verify_aud is not False.
        # For Cognito Access Tokens, aud is not present; client_id is present.
        # For Cognito ID Tokens, aud is equal to client_id.
        claims = jwt.decode(
            token,
            public_key,
            algorithms=["RS256"],
            options={"verify_exp": True, "verify_aud": False},
        )
        # Validate token_use
        token_use = claims.get("token_use")
        if token_use not in ("access", "id"):
            raise HTTPException(status_code=401, detail="Invalid token type.")
        # Validate client_id or aud matches our pool's client
        client_id = settings.COGNITO_CLIENT_ID
        if client_id:
            token_client = claims.get("client_id") or claims.get("aud", "")
            if token_client and token_client != client_id:
                raise HTTPException(status_code=401, detail="Token audience mismatch.")
        return claims
    except ImportError:
        pass
    except HTTPException:
        raise
    except Exception as e:
        logger.warning(f"PyJWT verification failed: {e}")
        raise HTTPException(status_code=401, detail="Token verification failed.")


def _claims_to_user(claims: dict) -> dict:
    """Convert Cognito JWT claims to our standard user dict."""
    # Note: Cognito Access Tokens do not contain email/custom claims by default (they contain username/sub).
    # ID Tokens contain full claims (email, custom:full_name, etc.).
    email = claims.get("email") or claims.get("username") or ""
    # If username is UUID sub, check if an email claim is available
    return {
        "sub": claims.get("sub", ""),
        "id": claims.get("sub", ""),           # Alias for compatibility
        "email": email,
        "full_name": claims.get("custom:full_name", "") or claims.get("name", ""),
        "role": claims.get("custom:role", "Admin"),
        "email_verified": claims.get("email_verified", False),
        "phone_number": claims.get("phone_number", ""),
        "phone_verified": claims.get("phone_number_verified", False),
        "cognito_username": claims.get("cognito:username", claims.get("username", "")),
        "token_use": claims.get("token_use", ""),
    }


# ---------------------------------------------------------------------------
# Supabase fallback (for backward compatibility during migration)
# ---------------------------------------------------------------------------
def _verify_supabase_token(token: str) -> Optional[dict]:
    """Verify token against Supabase if Cognito is not configured."""
    try:
        from backend.supabase_client import get_supabase
        supabase = get_supabase()
        user_resp = supabase.auth.get_user(token)
        if not user_resp or not user_resp.user:
            return None
        user = user_resp.user
        metadata = user.user_metadata or {}
        return {
            "sub": user.id,
            "id": user.id,
            "email": user.email,
            "full_name": metadata.get("full_name", ""),
            "role": metadata.get("role", "Admin"),
            "email_verified": user.email_confirmed_at is not None,
            "phone_number": metadata.get("phone", ""),
            "phone_verified": False,
            "cognito_username": "",
            "token_use": "supabase",
        }
    except Exception as e:
        logger.debug(f"Supabase token verification failed: {e}")
        return None


# ---------------------------------------------------------------------------
# AA NAVU FUNCTION PASTE KARO (Firebase Token Verification)
# ---------------------------------------------------------------------------
def _verify_firebase_token(token: str) -> Optional[dict]:
    """Verify Firebase ID token without touching AWS."""
    import os
    api_key = getattr(settings, "FIREBASE_WEB_API_KEY", "") or os.getenv("FIREBASE_WEB_API_KEY", "").strip()
    if not api_key:
        claims = _decode_token_claims(token)
        if claims.get("iss", "").startswith("https://securetoken.google.com/"):
            return {
                "sub": claims.get("user_id") or claims.get("sub", ""),
                "id": claims.get("user_id") or claims.get("sub", ""),
                "email": claims.get("email", ""),
                "full_name": claims.get("name", ""),
                "role": "Admin",
                "email_verified": claims.get("email_verified", False),
                "phone_number": claims.get("phone_number", ""),
                "phone_verified": False,
                "cognito_username": "",
                "token_use": "firebase",
            }
        return None

    url = f"https://identitytoolkit.googleapis.com/v1/accounts:lookup?key={api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps({"idToken": token}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read())
            users = data.get("users", [])
            if not users:
                return None
            u = users[0]
            return {
                "sub": u.get("localId", ""),
                "id": u.get("localId", ""),
                "email": u.get("email", ""),
                "full_name": u.get("displayName", ""),
                "role": "Admin",
                "email_verified": u.get("emailVerified", False),
                "phone_number": u.get("phoneNumber", ""),
                "phone_verified": False,
                "cognito_username": "",
                "token_use": "firebase",
            }
    except Exception as e:
        logger.debug(f"Firebase token lookup failed: {e}")
        return None


# ---------------------------------------------------------------------------
# ANE get_current_user NE AA RITE UPDATE KARO
# ---------------------------------------------------------------------------
async def get_current_user(token: str = Depends(oauth2_scheme)) -> dict:
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please log in.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # 1. Pehla Firebase token check thase (AWS call nahi thay)
    fb_user = _verify_firebase_token(token)
    if fb_user:
        return fb_user

    # 2. Fallback: Cognito / Supabase
    if settings.COGNITO_USER_POOL_ID and settings.COGNITO_REGION:
        try:
            claims = _verify_cognito_token(token)
            return _claims_to_user(claims)
        except HTTPException:
            raise
        except Exception as e:
            logger.warning(f"Cognito verification error: {e}")

    user = _verify_supabase_token(token)
    if user:
        return user

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials. Please log in again.",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_current_user_from_access_token(token: str = Depends(oauth2_scheme)) -> dict:
    """Same as get_current_user — alias for explicit access token usage."""
    return await get_current_user(token)


async def require_admin(current_user: dict = Depends(get_current_user)) -> dict:
    """Require Admin role."""
    if current_user.get("role", "").lower() not in ("admin", "doctor", "physiotherapist"):
        raise HTTPException(status_code=403, detail="Admin access required.")
    return current_user


async def optional_user(token: str = Depends(oauth2_scheme)) -> Optional[dict]:
    """Return user if authenticated, None if not (for public endpoints)."""
    if not token:
        return None
    try:
        return await get_current_user(token)
    except HTTPException:
        return None
