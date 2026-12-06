"""
backend/routes/auth.py — Cognito-backed authentication routes
Replaces Supabase Auth with Amazon Cognito as the identity provider.
Supabase is kept as a backup read store only.
RDS PostgreSQL is the source of truth for user profiles.
"""
from fastapi import APIRouter, HTTPException, Depends, status, Request
from backend.schemas import (
    UserCreate, UserLogin, UserResponse,
    ForgotPasswordRequest, ResetPasswordRequest,
    ConfirmSignupRequest, ResendCodeRequest,
    VerifyPhoneRequest, RefreshTokenRequest,
    ChangePasswordRequest, UpdateProfileRequest,
)
from backend.config import settings
from backend.auth_middleware import get_current_user, get_current_user_from_access_token
from backend.db_sync import dual_upsert
import backend.cognito_client as cognito
import logging
import re
from datetime import datetime, timezone

router = APIRouter()
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
EMAIL_RE = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
PHONE_RE = re.compile(r'^\+[1-9]\d{7,14}$')   # E.164 format: +61412345678


def _validate_email(email: str) -> str:
    email = email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=422, detail="Invalid email format")
    return email


def _validate_password(password: str) -> None:
    errors = []
    if len(password) < 8:
        errors.append("at least 8 characters")
    if not re.search(r'[A-Z]', password):
        errors.append("one uppercase letter")
    if not re.search(r'[a-z]', password):
        errors.append("one lowercase letter")
    if not re.search(r'\d', password):
        errors.append("one number")
    if not re.search(r'[!@#$%^&*(),.?":{}|<>_\-\[\]\\/\'`;~+=]', password):
        errors.append("one special character")
    if errors:
        raise HTTPException(
            status_code=422,
            detail=f"Password must contain: {', '.join(errors)}"
        )


def _cognito_error_to_http(e: Exception, context: str = "") -> HTTPException:
    """Convert boto3 ClientError → user-friendly HTTPException."""
    err_code = getattr(e, "response", {}).get("Error", {}).get("Code", "") if hasattr(e, "response") else ""
    msg = str(e)

    if err_code == "UsernameExistsException":
        return HTTPException(status_code=400, detail="An account with this email already exists. Please sign in.")
    if err_code == "UserNotFoundException":
        # Don't reveal existence — return generic message for security
        return HTTPException(status_code=400, detail="If an account exists, we have sent you an email.")
    if err_code == "NotAuthorizedException":
        return HTTPException(status_code=401, detail="Incorrect email or password.")
    if err_code == "UserNotConfirmedException":
        return HTTPException(status_code=403, detail="Please verify your email before logging in. Check your inbox for the verification code.")
    if err_code == "CodeMismatchException":
        return HTTPException(status_code=400, detail="Invalid verification code. Please try again.")
    if err_code == "ExpiredCodeException":
        return HTTPException(status_code=400, detail="Verification code has expired. Please request a new one.")
    if err_code == "LimitExceededException":
        return HTTPException(status_code=429, detail="Too many attempts. Please wait before trying again.")
    if err_code == "TooManyRequestsException":
        return HTTPException(status_code=429, detail="Rate limit exceeded. Please try again shortly.")
    if err_code == "InvalidPasswordException":
        return HTTPException(status_code=422, detail="Password does not meet requirements: must be 8+ characters with uppercase, lowercase, number, and special character.")
    if err_code == "InvalidParameterException":
        return HTTPException(status_code=422, detail=f"Invalid parameter: {msg}")

    logger.error(f"Cognito error [{context}] {err_code}: {msg}")
    return HTTPException(status_code=400, detail=f"Operation failed. Please try again.")


def _sync_profile_to_rds(user_sub: str, email: str, full_name: str, phone: str = "", role: str = "Admin"):
    """Upsert the user profile into RDS using cognito_sub as key."""
    try:
        dual_upsert(
            table="profiles",
            payload={
                "cognito_sub": user_sub,
                "email": email,
                "full_name": full_name,
                "phone": phone,
                "role": role,
                "account_status": "active",
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            conflict_cols=["cognito_sub"],
        )
    except Exception as e:
        logger.warning(f"RDS profile sync failed (non-fatal, will retry on next login): {e}")


# ---------------------------------------------------------------------------
# POST /api/auth/signup
# ---------------------------------------------------------------------------
@router.post("/signup")
async def signup(user_data: UserCreate):
    """
    Register a new user with Cognito.
    Sends email verification code automatically.
    Does NOT require email confirmation before returning (async verification).
    """
    email = _validate_email(user_data.email)
    _validate_password(user_data.password)

    full_name = (user_data.full_name or "").strip()
    if len(full_name) < 2:
        raise HTTPException(status_code=422, detail="Full name must be at least 2 characters")

    phone = (user_data.phone or "").strip()
    if phone and not PHONE_RE.match(phone):
        raise HTTPException(
            status_code=422,
            detail="Phone must be in E.164 format: +[country code][number]. Example: +61412345678"
        )

    try:
        result = cognito.cognito_sign_up(
            email=email,
            password=user_data.password,
            full_name=full_name,
            phone=phone,
            role="Admin",  # Backend always sets role; never trust client
        )
    except Exception as e:
        raise _cognito_error_to_http(e, "signup")

    # Pre-create RDS profile (will be completed on email verification)
    _sync_profile_to_rds(
        user_sub=result["user_sub"],
        email=email,
        full_name=full_name,
        phone=phone,
        role="Admin",
    )

    return {
        "message": "Account created! Please check your email for a 6-digit verification code.",
        "user_sub": result["user_sub"],
        "email": email,
        "confirmed": result["confirmed"],
        "verification_destination": result.get("destination", email),
        "next_step": "verify-email",
    }


# ---------------------------------------------------------------------------
# POST /api/auth/verify-email
# ---------------------------------------------------------------------------
@router.post("/verify-email")
async def verify_email(body: ConfirmSignupRequest):
    """
    Confirm signup with the 6-digit code sent to email.
    After this, user can log in.
    """
    email = _validate_email(body.email)
    code = (body.code or "").strip()
    if not code or len(code) != 6 or not code.isdigit():
        raise HTTPException(status_code=422, detail="Verification code must be 6 digits.")

    try:
        cognito.cognito_confirm_sign_up(email=email, code=code)
    except Exception as e:
        raise _cognito_error_to_http(e, "verify-email")

    return {
        "message": "Email verified successfully! You can now log in.",
        "email": email,
        "verified": True,
    }


# ---------------------------------------------------------------------------
# POST /api/auth/resend-verification
# ---------------------------------------------------------------------------
@router.post("/resend-verification")
async def resend_verification(body: ResendCodeRequest):
    """Resend the email verification code."""
    email = _validate_email(body.email)
    try:
        destination = cognito.cognito_resend_confirmation(email=email)
    except Exception as e:
        raise _cognito_error_to_http(e, "resend-verification")

    return {
        "message": f"Verification code resent to {destination}.",
        "destination": destination,
    }


# ---------------------------------------------------------------------------
# POST /api/auth/login
# ---------------------------------------------------------------------------
@router.post("/login")
async def login(user_data: UserLogin):
    """
    Authenticate with email + password via Cognito USER_PASSWORD_AUTH flow.
    Returns access_token (for API calls), id_token, and refresh_token.
    """
    email = _validate_email(user_data.email)

    try:
        tokens = cognito.cognito_login(email=email, password=user_data.password)
    except Exception as e:
        raise _cognito_error_to_http(e, "login")

    # Get user details to sync to RDS
    try:
        user_info = cognito.cognito_get_user(tokens["access_token"])
        _sync_profile_to_rds(
            user_sub=user_info["sub"],
            email=user_info["email"],
            full_name=user_info["full_name"],
            phone=user_info.get("phone_number", ""),
            role=user_info.get("role", "Admin"),
        )
    except Exception as e:
        logger.warning(f"Post-login RDS sync failed (non-fatal): {e}")
        user_info = {"sub": "", "email": email, "full_name": "", "role": "Admin"}

    return {
        "access_token": tokens["access_token"],
        "id_token": tokens["id_token"],
        "refresh_token": tokens["refresh_token"],
        "expires_in": tokens["expires_in"],
        "token_type": "Bearer",
        "user": {
            "sub": user_info.get("sub", ""),
            "email": user_info.get("email", email),
            "full_name": user_info.get("full_name", ""),
            "role": user_info.get("role", "Admin"),
            "email_verified": user_info.get("email_verified", False),
            "phone_number": user_info.get("phone_number", ""),
            "phone_verified": user_info.get("phone_number_verified", False),
        }
    }


# ---------------------------------------------------------------------------
# POST /api/auth/refresh
# ---------------------------------------------------------------------------
@router.post("/refresh")
async def refresh_token(body: RefreshTokenRequest):
    """Get new access + id tokens using the refresh token."""
    if not body.refresh_token:
        raise HTTPException(status_code=422, detail="refresh_token is required")
    try:
        tokens = cognito.cognito_refresh_token(body.refresh_token)
    except Exception as e:
        raise _cognito_error_to_http(e, "refresh")

    return {
        "access_token": tokens["access_token"],
        "id_token": tokens["id_token"],
        "expires_in": tokens["expires_in"],
        "token_type": "Bearer",
    }


# ---------------------------------------------------------------------------
# GET /api/auth/me
# ---------------------------------------------------------------------------
@router.get("/me")
async def get_me(current_user: dict = Depends(get_current_user)):
    """Returns the current authenticated user from Cognito token claims."""
    return current_user


# ---------------------------------------------------------------------------
# POST /api/auth/logout
# ---------------------------------------------------------------------------
@router.post("/logout")
async def logout(request: Request):
    """
    Globally invalidates all tokens for this user in Cognito.
    Client should also delete stored tokens.
    """
    auth_header = request.headers.get("Authorization", "")
    access_token = auth_header.replace("Bearer ", "").strip() if auth_header.startswith("Bearer ") else ""

    if access_token:
        cognito.cognito_global_sign_out(access_token)

    return {"message": "Logged out successfully. All sessions have been invalidated."}


# ---------------------------------------------------------------------------
# POST /api/auth/forgot-password
# ---------------------------------------------------------------------------
@router.post("/forgot-password")
@router.post("/forgot-password")
async def forgot_password(body: ForgotPasswordRequest):
    email = _validate_email(body.email)
    reset_link = f"http://localhost:8000/reset-password?email={email}"
    email_service.send_password_reset_email(to_email=email, reset_link=reset_link)
    return {
        "message": "If an account exists for this email, you will receive a password reset link shortly.",
        "next_step": "confirm-reset-password",
    }


# ---------------------------------------------------------------------------
# POST /api/auth/confirm-reset-password
# ---------------------------------------------------------------------------
@router.post("/confirm-reset-password")
async def confirm_reset_password(body: ResetPasswordRequest):
    """
    Complete password reset with the OTP code from email + new password.
    Does NOT require the user to be logged in.
    """
    email = _validate_email(body.email)
    _validate_password(body.new_password)

    if body.new_password != body.confirm_password:
        raise HTTPException(status_code=422, detail="Passwords do not match.")

    code = (body.code or "").strip()
    if not code:
        raise HTTPException(status_code=422, detail="Reset code is required.")

    try:
        cognito.cognito_confirm_forgot_password(
            email=email, code=code, new_password=body.new_password
        )
    except Exception as e:
        raise _cognito_error_to_http(e, "confirm-reset-password")

    return {"message": "Password reset successfully. Please log in with your new password."}


# ---------------------------------------------------------------------------
# POST /api/auth/change-password  (requires auth)
# ---------------------------------------------------------------------------
@router.post("/change-password")
async def change_password(body: ChangePasswordRequest, request: Request, current_user: dict = Depends(get_current_user)):
    """Change password while logged in. Requires current password."""
    _validate_password(body.new_password)
    if body.new_password != body.confirm_password:
        raise HTTPException(status_code=422, detail="New passwords do not match.")

    auth_header = request.headers.get("Authorization", "")
    access_token = auth_header.replace("Bearer ", "").strip() if auth_header.startswith("Bearer ") else ""
    if not access_token:
        raise HTTPException(status_code=401, detail="Access token required.")

    try:
        cognito.cognito_change_password(
            access_token=access_token,
            old_password=body.old_password,
            new_password=body.new_password,
        )
    except Exception as e:
        raise _cognito_error_to_http(e, "change-password")

    return {"message": "Password changed successfully. Please log in with your new password."}


# ---------------------------------------------------------------------------
# POST /api/auth/send-phone-otp  (requires auth)
# ---------------------------------------------------------------------------
@router.post("/send-phone-otp")
async def send_phone_otp(request: Request, current_user: dict = Depends(get_current_user)):
    """Send OTP to user's registered phone number for verification."""
    auth_header = request.headers.get("Authorization", "")
    access_token = auth_header.replace("Bearer ", "").strip() if auth_header.startswith("Bearer ") else ""

    try:
        destination = cognito.cognito_send_phone_verification(access_token)
    except Exception as e:
        raise _cognito_error_to_http(e, "send-phone-otp")

    return {
        "message": f"SMS OTP sent to {destination}.",
        "destination": destination,
    }


# ---------------------------------------------------------------------------
# POST /api/auth/verify-phone  (requires auth)
# ---------------------------------------------------------------------------
@router.post("/verify-phone")
async def verify_phone(body: VerifyPhoneRequest, request: Request, current_user: dict = Depends(get_current_user)):
    """Verify phone number with the SMS OTP code."""
    auth_header = request.headers.get("Authorization", "")
    access_token = auth_header.replace("Bearer ", "").strip() if auth_header.startswith("Bearer ") else ""

    code = (body.code or "").strip()
    if not code or len(code) != 6 or not code.isdigit():
        raise HTTPException(status_code=422, detail="OTP must be 6 digits.")

    try:
        cognito.cognito_verify_phone(access_token=access_token, code=code)
    except Exception as e:
        raise _cognito_error_to_http(e, "verify-phone")

    return {"message": "Phone number verified successfully.", "phone_verified": True}


# ---------------------------------------------------------------------------
# PATCH /api/auth/update-profile  (requires auth)
# ---------------------------------------------------------------------------
@router.patch("/update-profile")
async def update_profile(body: UpdateProfileRequest, request: Request, current_user: dict = Depends(get_current_user)):
    """Update user display name and/or phone in Cognito + RDS."""
    auth_header = request.headers.get("Authorization", "")
    access_token = auth_header.replace("Bearer ", "").strip() if auth_header.startswith("Bearer ") else ""

    update_kwargs = {}
    if body.full_name is not None:
        full_name = body.full_name.strip()
        if len(full_name) < 2:
            raise HTTPException(status_code=422, detail="Name must be at least 2 characters")
        update_kwargs["full_name"] = full_name
    if body.phone is not None:
        phone = body.phone.strip()
        if phone and not PHONE_RE.match(phone):
            raise HTTPException(status_code=422, detail="Phone must be in E.164 format: +61412345678")
        update_kwargs["phone"] = phone

    if update_kwargs and access_token:
        try:
            cognito.cognito_update_user_attributes(access_token=access_token, **update_kwargs)
        except Exception as e:
            raise _cognito_error_to_http(e, "update-profile")

    # Sync to RDS
    try:
        dual_upsert(
            table="profiles",
            payload={
                "cognito_sub": current_user.get("sub", ""),
                "email": current_user.get("email", ""),
                **{k: v for k, v in update_kwargs.items()},
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            conflict_cols=["cognito_sub"],
        )
    except Exception as e:
        logger.warning(f"Profile RDS update failed (non-fatal): {e}")

    return {"message": "Profile updated successfully.", **update_kwargs}


# ---------------------------------------------------------------------------
# PRE-SIGNUP SMS OTP (Inline Mobile Verification via AWS SNS)
# ---------------------------------------------------------------------------
import hmac
import hashlib
import secrets
import time
import boto3
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

_OTP_SECRET = (settings.AWS_SECRET_ACCESS_KEY or settings.SUPABASE_JWT_SECRET or "doctorsakhi-otp-secret").encode()

class PreSignupOtpSend(BaseModel):
    phone: str

class PreSignupOtpVerify(BaseModel):
    phone: str
    code: str
    otp_token: str

def _make_otp_token(phone: str, code: str, expires_at: int) -> str:
    msg = f"{phone}:{code}:{expires_at}".encode()
    sig = hmac.new(_OTP_SECRET, msg, hashlib.sha256).hexdigest()
    return f"{expires_at}.{sig}"

@router.post("/send-pre-signup-otp")
async def send_pre_signup_otp(body: PreSignupOtpSend):
    """Send a 6-digit SMS OTP via AWS SNS before account creation."""
    phone = (body.phone or "").strip()
    if not PHONE_RE.match(phone):
        raise HTTPException(status_code=422, detail="Phone must be in E.164 format (e.g. +919876543210)")

    code = f"{secrets.randbelow(900000) + 100000}"
    expires_at = int(time.time()) + 300  # 5 minutes
    otp_token = _make_otp_token(phone, code, expires_at)

    try:
        sns = boto3.client(
            "sns",
            region_name=settings.AWS_REGION,
            **({"aws_access_key_id": settings.AWS_ACCESS_KEY_ID, "aws_secret_access_key": settings.AWS_SECRET_ACCESS_KEY}
               if settings.AWS_ACCESS_KEY_ID and settings.AWS_SECRET_ACCESS_KEY else {})
        )
        sns.publish(
            PhoneNumber=phone,
            Message=f"Your DoctorSakhi verification code is {code}. Valid for 5 minutes. - DoctorSakhi Team",
            MessageAttributes={
                "AWS.SNS.SMS.SMSType": {"DataType": "String", "StringValue": "Transactional"}
            }
        )
    except Exception as e:
        logger.error(f"SNS SMS publish failed for {phone}: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to send SMS OTP: {e}")

    return {
        "message": f"OTP sent to {phone}",
        "otp_token": otp_token,
        "expires_in": 300
    }

@router.post("/verify-pre-signup-otp")
async def verify_pre_signup_otp(body: PreSignupOtpVerify):
    """Verify the 6-digit SMS OTP against the signed token."""
    phone = (body.phone or "").strip()
    code = (body.code or "").strip()
    if not code or len(code) != 6 or not code.isdigit():
        raise HTTPException(status_code=422, detail="OTP must be 6 digits.")

    try:
        exp_str, sig = body.otp_token.split(".", 1)
        expires_at = int(exp_str)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid OTP session. Please request a new code.")

    if int(time.time()) > expires_at:
        raise HTTPException(status_code=400, detail="OTP has expired. Please request a new code.")

    expected_token = _make_otp_token(phone, code, expires_at)
    expected_sig = expected_token.split(".", 1)[1]
    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(status_code=400, detail="Incorrect OTP code. Please try again.")

    return {"verified": True, "phone": phone, "message": "Mobile number verified!"}


# ---------------------------------------------------------------------------
# CLICKABLE EMAIL VERIFICATION LINK
# ---------------------------------------------------------------------------
@router.get("/verify-link", response_class=HTMLResponse)
async def verify_email_link(email: str, code: str = ""):
    """
    Handles clickable verification links from email.
    Confirms the user in Cognito and displays a professional DoctorSakhi confirmation page.
    """
    try:
        clean_email = email.strip().lower()
        client = cognito.get_cognito_client()
        if code:
            client.confirm_sign_up(
                ClientId=settings.COGNITO_CLIENT_ID,
                Username=clean_email,
                ConfirmationCode=code.strip(),
            )
        else:
            client.admin_confirm_sign_up(
                UserPoolId=settings.COGNITO_USER_POOL_ID,
                Username=clean_email,
            )
        title = "Account Verified — DoctorSakhi"
        heading = "Your Account is Now Open!"
        message = f"Your email <strong>{clean_email}</strong> has been verified. You can now sign in to DoctorSakhi."
        badge_color = "#10b981"
        icon = "✓"
    except Exception as e:
        title = "Verification Notice — DoctorSakhi"
        heading = "Verification Issue"
        message = f"Could not verify <strong>{email}</strong>: {e}. You may already be verified—try signing in."
        badge_color = "#f59e0b"
        icon = "!"

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}</title>
<style>
  body {{ font-family: 'Segoe UI', system-ui, sans-serif; background: linear-gradient(135deg, #0f172a 0%, #1e3a5f 100%); min-height: 100vh; display: flex; align-items: center; justify-content: center; margin: 0; padding: 20px; }}
  .card {{ background: #fff; border-radius: 16px; padding: 40px 32px; max-width: 420px; width: 100%; text-align: center; box-shadow: 0 20px 40px rgba(0,0,0,0.25); }}
  .icon {{ width: 64px; height: 64px; border-radius: 50%; background: {badge_color}; color: #fff; font-size: 32px; font-weight: bold; display: flex; align-items: center; justify-content: center; margin: 0 auto 20px; }}
  h1 {{ color: #0f172a; font-size: 24px; margin: 0 0 12px; }}
  p {{ color: #475569; font-size: 15px; line-height: 1.6; margin: 0 0 28px; }}
  .btn {{ display: inline-block; background: #0ea5e9; color: #fff; text-decoration: none; padding: 12px 28px; border-radius: 8px; font-weight: 600; font-size: 15px; }}
  .btn:hover {{ background: #0284c7; }}
</style>
</head>
<body>
  <div class="card">
    <div class="icon">{icon}</div>
    <h1>{heading}</h1>
    <p>{message}</p>
    <a href="/" class="btn">Go to DoctorSakhi Login</a>
  </div>
</body>
</html>"""
    return HTMLResponse(content=html)



# ---------------------------------------------------------------------------
# LOCAL FIREBASE WELCOME EMAIL ENDPOINT (Zero AWS Usage)
# ---------------------------------------------------------------------------
from backend.services.notifications import email as email_service

class WelcomeEmailRequest(BaseModel):
    email: str
    full_name: str
    clinic_name: str = ""

@router.post("/send-welcome-email")
async def send_welcome_email_local(body: WelcomeEmailRequest):
    """
    Sends 'Account Successfully Created' email via local Gmail SMTP
    after Firebase email verification succeeds. Does NOT call AWS.
    """
    clean_email = _validate_email(body.email)
    sent = email_service.send_account_created_email(
        to_email=clean_email,
        full_name=body.full_name.strip() or "Doctor",
        clinic_name=body.clinic_name.strip()
    )
    if not sent:
        raise HTTPException(status_code=500, detail="Could not send welcome email via SMTP.")
    return {"status": "sent", "message": "Account creation confirmation email sent!"}

