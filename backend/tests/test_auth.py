def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["version"] == "1.0.0"


def test_signup_login_me(client, auth):
    me = client.get("/api/auth/me", headers=auth).json()
    assert me["email"] == "therapist@example.com"
    assert "password_hash" not in me

    r = client.post("/api/auth/login", json={"email": "THERAPIST@example.com", "password": "Secret@123"})
    assert r.status_code == 200
    assert r.json()["access_token"]


def test_wrong_password(client, auth):
    r = client.post("/api/auth/login", json={"email": "therapist@example.com", "password": "nope12345"})
    assert r.status_code == 401


def test_duplicate_signup(client, auth):
    r = client.post(
        "/api/auth/signup",
        json={"email": "therapist@example.com", "password": "Secret@123", "full_name": "Again"},
    )
    assert r.status_code == 409


def test_weak_password_rejected(client):
    r = client.post("/api/auth/signup", json={"email": "a@example.com", "password": "short", "full_name": "A"})
    assert r.status_code == 422


def test_protected_routes_need_token(client):
    assert client.get("/api/patients").status_code == 401
    assert client.get("/api/patients", headers={"Authorization": "Bearer junk"}).status_code == 401


def test_change_password(client, auth):
    r = client.post(
        "/api/auth/change-password", headers=auth, json={"current_password": "Secret@123", "new_password": "Newpass@456"}
    )
    assert r.status_code == 204
    assert client.post("/api/auth/login", json={"email": "therapist@example.com", "password": "Newpass@456"}).status_code == 200


def test_update_profile(client, auth):
    r = client.patch("/api/auth/me", headers=auth, json={"full_name": "Dr. Test"})
    assert r.json()["full_name"] == "Dr. Test"


def test_onboarding_tour_state_saved_on_profile(client, auth):
    assert client.get("/api/auth/me", headers=auth).json()["onboarding"] == {}
    r = client.patch("/api/auth/me", headers=auth,
                     json={"onboarding": {"status": "in_progress", "step": 3, "tips_seen": ["assessment", "assessment"]}})
    assert r.status_code == 200
    assert r.json()["onboarding"]["step"] == 3
    me = client.get("/api/auth/me", headers=auth).json()
    assert me["onboarding"]["status"] == "in_progress" and me["onboarding"]["tips_seen"] == ["assessment"]
    assert me["full_name"]  # other fields untouched
    bad = client.patch("/api/auth/me", headers=auth, json={"onboarding": {"status": "hacked"}})
    assert bad.status_code == 422
