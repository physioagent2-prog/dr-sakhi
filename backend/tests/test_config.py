import pytest
from pydantic import ValidationError

from app.config import Settings


def test_prod_requires_real_secret():
    with pytest.raises(ValidationError):
        Settings(APP_ENV="prod", _env_file=None)


def test_prod_rejects_in_memory_db():
    with pytest.raises(ValidationError):
        Settings(APP_ENV="prod", JWT_SECRET="x" * 40, USE_IN_MEMORY_DB=True, _env_file=None)


def test_cors_from_comma_list():
    s = Settings(CORS_ORIGINS="https://a.com, https://b.com", _env_file=None)
    assert s.CORS_ORIGINS == ["https://a.com", "https://b.com"]



def test_mobile_app_served_at_app(client):
    for path in ("/app", "/app/", "/app/index.html"):
        r = client.get(path, follow_redirects=False)
        assert r.status_code == 200, path
        assert "Dr. Sakhi" in r.text and "Move Better" not in r.text
    assert client.get("/app/js/api.js").status_code == 200


def test_security_headers(client):
    r = client.get("/app/")
    assert r.headers["Referrer-Policy"] == "no-referrer"
    assert r.headers["X-Frame-Options"] == "DENY"
    assert client.post("/api/auth/login", json={"email": "a@example.com", "password": "x"}).headers["Cache-Control"] == "no-store"


def test_app_pages_are_never_served_stale(client):
    """After an update, phones must not keep an old login screen from their cache."""
    for path in ("/app/", "/app/js/auth.js", "/app/css/auth.css"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert r.headers["cache-control"] == "no-cache", path
        assert r.headers.get("etag"), path  # cheap 304 when nothing changed
    assert client.get("/api/health").headers.get("cache-control") != "no-cache"


def test_app_page_answers_not_modified(client):
    first = client.get("/app/")
    again = client.get("/app/", headers={"If-None-Match": first.headers["etag"]})
    assert again.status_code == 304
