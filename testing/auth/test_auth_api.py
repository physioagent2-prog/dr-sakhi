from fastapi.testclient import TestClient
from unittest.mock import patch, MagicMock
from backend.main import app

client = TestClient(app)

def test_signup_validation_failure():
    resp = client.post("/api/auth/signup", json={
        "email": "invalid-email",
        "password": "short",
        "full_name": "Dr"
    })
    assert resp.status_code == 422

@patch("backend.cognito_client.cognito_sign_up")
@patch("backend.routes.auth._sync_profile_to_rds")
def test_signup_success(mock_sync, mock_signup):
    mock_signup.return_value = {
        "user_sub": "11111111-2222-3333-4444-555555555555",
        "confirmed": False,
        "destination": "doctor@movebetter.com"
    }

    resp = client.post("/api/auth/signup", json={
        "email": "doctor@movebetter.com",
        "password": "ValidPassword123!",
        "full_name": "Dr. Move Better",
        "phone": "+61412345678"
    })
    assert resp.status_code == 200
    data = resp.json()
    assert data["user_sub"] == "11111111-2222-3333-4444-555555555555"
    assert data["next_step"] == "verify-email"
    mock_sync.assert_called_once()

@patch("backend.cognito_client.cognito_forgot_password")
def test_forgot_password_anti_enumeration(mock_forgot):
    mock_forgot.return_value = "d***@movebetter.com"

    resp = client.post("/api/auth/forgot-password", json={
        "email": "doctor@movebetter.com"
    })
    assert resp.status_code == 200
    assert "If an account exists" in resp.json()["message"]
