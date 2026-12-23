import pytest
from botocore.exceptions import ClientError

from app import repository
from app.config import get_settings

JPEG = b"\xff\xd8\xff\xe0" + bytes(range(256)) * 40
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"1" * 500


def _create(client, auth, patient, session=1, pages=2):
    r = client.post(f"/api/patients/{patient['id']}/scans", headers=auth, json={
        "session_number": session,
        "pages": [{"text": f"Chief complaint: knee pain {n}", "confidence": 0.93} for n in range(pages)]})
    assert r.status_code == 201, r.text
    return r.json(), f"/api/patients/{patient['id']}/scans"


def test_scan_keeps_text_and_original_pages_in_order(client, auth, patient):
    scan, url = _create(client, auth, patient)
    assert scan["saved_pages"] == []
    assert client.put(f"{url}/{scan['id']}/pages/2", headers=auth, content=WEBP).status_code == 204
    assert client.put(f"{url}/{scan['id']}/pages/1", headers=auth, content=JPEG).status_code == 204
    assert client.put(f"{url}/{scan['id']}/pages/1", headers=auth, content=JPEG).status_code == 204  # a retry is safe

    saved = client.get(f"{url}?session_number=1", headers=auth).json()
    assert len(saved) == 1 and saved[0]["saved_pages"] == [1, 2]
    assert [p["text"][-1] for p in saved[0]["pages"]] == ["0", "1"] and saved[0]["pages"][0]["confidence"] == 0.93
    r = client.get(f"{url}/{scan['id']}/pages/1", headers=auth)
    assert r.content == JPEG and r.headers["content-type"] == "image/jpeg" and "no-store" in r.headers["cache-control"]
    assert client.get(f"{url}/{scan['id']}/pages/2", headers=auth).headers["content-type"] == "image/webp"
    assert client.get(f"{url}?session_number=2", headers=auth).json() == []


def test_scan_does_not_disturb_other_records(client, auth, patient):
    scan, url = _create(client, auth, patient)
    client.put(f"{url}/{scan['id']}/pages/1", headers=auth, content=JPEG)
    base = f"/api/patients/{patient['id']}"
    r = client.put(f"{base}/assessments", headers=auth, json={"session_number": 1, "chief_complaint": "x", "entry_mode": "scan"})
    assert r.status_code == 200 and r.json()["entry_mode"] == "scan"
    assert len(client.get(f"{base}/assessments", headers=auth).json()) == 1
    assert client.get(f"{base}/voice-notes", headers=auth).json() == []
    assert client.get(f"{base}/profile", headers=auth).status_code == 200


def test_scan_rejects_bad_input(client, auth, patient):
    scan, url = _create(client, auth, patient)
    page = f"{url}/{scan['id']}/pages"
    assert client.put(f"{page}/1", headers={**auth, "Content-Type": "image/jpeg"}, content=b"<svg onload=x>").status_code == 415
    assert client.put(f"{page}/1", headers=auth, content=b"").status_code == 415
    big = JPEG[:4] + b"0" * (get_settings().SCAN_MAX_PAGE_KB * 1024)
    assert client.put(f"{page}/1", headers=auth, content=big).status_code == 413
    assert client.put(f"{page}/3", headers=auth, content=JPEG).status_code == 404
    assert client.put(f"{url}/nope/pages/1", headers=auth, content=JPEG).status_code == 404
    assert client.get(f"{page}/1", headers=auth).status_code == 404
    assert client.post(url, headers=auth, json={"pages": []}).status_code == 422
    assert client.post(url, headers=auth, json={"pages": [{"text": "x"}] * 11}).status_code == 422


def test_scan_delete_removes_text_and_pictures(client, auth, patient):
    scan, url = _create(client, auth, patient)
    client.put(f"{url}/{scan['id']}/pages/1", headers=auth, content=JPEG)
    assert client.delete(f"{url}/{scan['id']}", headers=auth).status_code == 204
    assert client.get(url, headers=auth).json() == []
    assert client.get(f"{url}/{scan['id']}/pages/1", headers=auth).status_code == 404
    assert client.delete(f"{url}/{scan['id']}", headers=auth).status_code == 404


def test_scan_is_private_to_the_clinic(client, auth, patient):
    scan, url = _create(client, auth, patient)
    client.put(f"{url}/{scan['id']}/pages/1", headers=auth, content=JPEG)
    assert client.get(url).status_code == 401
    r = client.post("/api/auth/signup", json={"email": "other@example.com", "password": "Secret@123", "full_name": "Other"})
    other = {"Authorization": f"Bearer {r.json()['access_token']}"}
    for call in (client.get(url, headers=other), client.get(f"{url}/{scan['id']}/pages/1", headers=other),
                 client.delete(f"{url}/{scan['id']}", headers=other)):
        assert call.status_code == 404


def test_scan_page_limit_and_busy_database(client, auth, patient, monkeypatch):
    scan, url = _create(client, auth, patient)
    page = f"{url}/{scan['id']}/pages/1"

    def busy(*args, **kwargs):
        raise ClientError({"Error": {"Code": "ProvisionedThroughputExceededException", "Message": "slow down"}}, "PutItem")

    with monkeypatch.context() as m:
        m.setattr(repository.ClinicRepo, "save_scan_page", busy)
        r = client.put(page, headers=auth, content=JPEG)
        assert r.status_code == 503 and r.headers["retry-after"]
    monkeypatch.setenv("SCAN_HOURLY_PAGES", "2")
    get_settings.cache_clear()
    assert client.put(page, headers=auth, content=JPEG).status_code == 204
    assert client.put(page, headers=auth, content=JPEG).status_code == 429
    get_settings.cache_clear()


@pytest.mark.parametrize("path", ["/api/health"])
def test_camera_is_allowed_for_our_own_pages_only(client, path):
    assert "camera=(self)" in client.get(path).headers["permissions-policy"]
