import pytest
from fastapi import HTTPException
from backend.routes.auth import _validate_email, _validate_password, PHONE_RE

def test_validate_email_valid():
    assert _validate_email("test@example.com") == "test@example.com"
    assert _validate_email("  DOCTOR@MoveBetter.com  ") == "doctor@movebetter.com"

def test_validate_email_invalid():
    with pytest.raises(HTTPException) as exc_info:
        _validate_email("invalid-email")
    assert exc_info.value.status_code == 422

    with pytest.raises(HTTPException) as exc_info:
        _validate_email("user@domain")
    assert exc_info.value.status_code == 422

def test_validate_password_valid():
    # Should not raise exception
    _validate_password("SecurePass123!")
    _validate_password("Clinic@2026")

def test_validate_password_invalid():
    # Too short
    with pytest.raises(HTTPException) as exc_info:
        _validate_password("Ab1!")
    assert exc_info.value.status_code == 422
    assert "at least 8 characters" in exc_info.value.detail

    # Missing uppercase
    with pytest.raises(HTTPException) as exc_info:
        _validate_password("password123!")
    assert exc_info.value.status_code == 422
    assert "one uppercase letter" in exc_info.value.detail

    # Missing special character
    with pytest.raises(HTTPException) as exc_info:
        _validate_password("Password123")
    assert exc_info.value.status_code == 422
    assert "one special character" in exc_info.value.detail

def test_phone_format():
    assert PHONE_RE.match("+919876543210")
    assert PHONE_RE.match("+61412345678")
    assert not PHONE_RE.match("9876543210") # Missing leading +
    assert not PHONE_RE.match("phone123")
