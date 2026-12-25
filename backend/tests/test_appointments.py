from datetime import timedelta

from app.billing.calc import today_ist


def book(client, auth, patient, **kw):
    body = {"patient_id": patient["id"], "date": "2030-01-01", "time": "10:00", **kw}
    return client.post("/api/appointments", headers=auth, json=body)


def test_book_and_list(client, auth, patient):
    r = book(client, auth, patient, status="Confirmed")
    assert r.status_code == 201
    assert r.json()["patient_name"] == "Asha Mehta"
    assert len(client.get("/api/appointments", headers=auth).json()) == 1


def test_slot_conflict(client, auth, patient):
    assert book(client, auth, patient).status_code == 201
    r = book(client, auth, patient)
    assert r.status_code == 409
    assert "already booked" in r.json()["detail"]


def test_bad_time_rejected(client, auth, patient):
    assert book(client, auth, patient, time="25:00").status_code == 422


def test_reschedule_conflict(client, auth, patient):
    book(client, auth, patient)
    second = book(client, auth, patient, time="11:00").json()
    r = client.patch(f"/api/appointments/{second['id']}", headers=auth, json={"time": "10:00"})
    assert r.status_code == 409
    r = client.patch(f"/api/appointments/{second['id']}", headers=auth, json={"time": "12:00", "status": "Confirmed"})
    assert r.status_code == 200
    assert r.json()["time"] == "12:00"


def test_cancel_trash_restore(client, auth, patient):
    appt = book(client, auth, patient).json()
    r = client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    assert r.json()["status"] == "Cancelled"
    assert client.get("/api/appointments", headers=auth).json() == []
    trash = client.get("/api/appointments/trash", headers=auth).json()
    assert [t["id"] for t in trash] == [appt["id"]]
    # the slot is free again
    assert book(client, auth, patient).status_code == 201
    # restoring now clashes with the new booking
    assert client.post(f"/api/appointments/{appt['id']}/restore", headers=auth).status_code == 409


def test_restore(client, auth, patient):
    appt = book(client, auth, patient).json()
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth)
    assert r.status_code == 200
    # Back in its own time, so it is scheduled again
    assert (r.json()["status"], r.json()["date"], r.json()["time"]) == ("Confirmed", appt["date"], appt["time"])


def test_restore_of_a_patient_who_never_had_a_time(client, auth, patient):
    appt = client.post("/api/appointments", headers=auth, json={"patient_id": patient["id"]}).json()
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth)
    assert (r.json()["status"], r.json()["date"]) == ("Pending", "")


def test_dashboard(client, auth, patient):
    today = today_ist().isoformat()
    book(client, auth, patient, date=today, time="09:00", status="Confirmed")
    # A pending appointment that has a coming date and time is on the appointments board; one without waits for a time
    book(client, auth, patient, date=(today_ist() + timedelta(days=1)).isoformat(), time="10:00")
    book(client, auth, patient, date=(today_ist() - timedelta(days=1)).isoformat(), time="10:00")
    stats = client.get("/api/dashboard/stats", headers=auth).json()
    assert stats["today_appointments"] == 1
    assert stats["pending_appointments"] == 1
    assert stats["total_patients"] == 1
    assert len(stats["today_schedule"]) == 1


def test_slot_lock_blocks_race(client, auth, patient):
    """Even if the friendly pre-check is skipped (two requests at once), the database refuses a double booking."""
    from app import repository

    data = {"patient_id": patient["id"], "date": "2030-02-02", "time": "09:00", "session_type": "Review",
            "session_number": 1, "status": "Pending", "notes": ""}
    user = repository.get_user_by_email("therapist@example.com")
    repo = repository.ClinicRepo(user["id"], user["id"])
    repo.create_appointment(data, "A")
    import pytest

    with pytest.raises(repository.SlotTaken):
        repo.create_appointment(data, "B")


def test_slot_freed_after_reschedule(client, auth, patient):
    first = book(client, auth, patient).json()
    client.patch(f"/api/appointments/{first['id']}", headers=auth, json={"time": "15:00"})
    assert book(client, auth, patient).status_code == 201  # 10:00 is free again
    assert book(client, auth, patient, time="15:00").status_code == 409


def test_trash_keeps_2_months_and_takes_lone_patient_along(client, auth, patient):
    import time

    appt = book(client, auth, patient).json()
    before = int(time.time())
    r = client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    expires = r.json()["expires_at"]
    assert 60 * 86400 - 5 <= expires - before <= 60 * 86400 + 5
    # The patient had nothing else, so the profile is in the trash too: hidden from lists, still openable
    assert client.get("/api/patients", headers=auth).json() == []
    assert client.get(f"/api/patients/{patient['id']}", headers=auth).status_code == 200
    # Restore brings both back
    client.post(f"/api/appointments/{appt['id']}/restore", headers=auth)
    assert [p["id"] for p in client.get("/api/patients", headers=auth).json()] == [patient["id"]]
    assert client.get("/api/appointments", headers=auth).json()[0].get("expires_at") is None


def test_clinic_chooses_how_long_the_trash_keeps_items(client, auth, patient):
    import time

    def days_left(appt):
        return round((appt["expires_at"] - time.time()) / 86400)

    def choose(days):
        r = client.put("/api/clinic/profile/draft", headers=auth, json={"trash_days": days} if days else {})
        return r.json().get("trash_days") if r.status_code == 200 else r.status_code

    first, second = book(client, auth, patient).json(), book(client, auth, patient, time="11:00").json()
    old = client.delete(f"/api/appointments/{first['id']}", headers=auth).json()
    assert days_left(old) == 60
    assert choose(15) == 15
    assert client.get("/api/dashboard/stats", headers=auth).json()["trash_days"] == 15
    assert days_left(client.delete(f"/api/appointments/{second['id']}", headers=auth).json()) == 15
    # What was in the trash before the change keeps its delete date, even when it is touched again
    assert client.delete(f"/api/appointments/{first['id']}", headers=auth).json()["expires_at"] == old["expires_at"]
    assert choose(None) == 15  # an app page opened before this setting existed doesn't reset it
    assert choose(10) == 422


def test_cancel_preview_says_if_the_patient_goes_too(client, auth, patient):
    import time

    appt = book(client, auth, patient).json()
    url = f"/api/appointments/{appt['id']}/cancel-preview"
    r = client.get(url, headers=auth).json()
    assert r["patient_goes_too"] is True
    assert round((r["expires_at"] - time.time()) / 86400) == 60
    assert client.get(f"/api/appointments/{appt['id']}", headers=auth).json()["status"] == appt["status"]
    book(client, auth, patient, time="11:00")
    assert client.get(url, headers=auth).json()["patient_goes_too"] is False


def test_trash_never_takes_patient_with_other_records(client, auth, patient):
    appt = book(client, auth, patient).json()
    client.put(f"/api/patients/{patient['id']}/assessments", headers=auth, json={"chief_complaint": "Knee pain"})
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    assert [p["id"] for p in client.get("/api/patients", headers=auth).json()] == [patient["id"]]


def test_new_data_takes_patient_out_of_trash(client, auth, patient):
    appt = book(client, auth, patient).json()
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    assert client.get("/api/patients", headers=auth).json() == []
    book(client, auth, patient, time="11:00")
    assert len(client.get("/api/patients", headers=auth).json()) == 1


def test_expired_trash_is_gone(client, auth, patient, monkeypatch):
    import time

    from app import repository

    appt = book(client, auth, patient).json()
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    later = time.time() + 60 * 86400 + 60  # DynamoDB TTL may lag; reads already treat it as deleted
    monkeypatch.setattr(repository, "_now", lambda: int(later))
    assert client.get("/api/appointments/trash", headers=auth).json() == []
    assert client.get(f"/api/patients/{patient['id']}", headers=auth).status_code == 404


def test_restore_when_old_slot_taken_asks_for_new_slot(client, auth, patient):
    appt = book(client, auth, patient).json()
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    other = client.post("/api/patients", headers=auth, json={"full_name": "Ravi Patel", "gender": "Male"}).json()
    book(client, auth, other)  # takes 2030-01-01 10:00
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth)
    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "restore_slot_taken" and "Ravi Patel" in r.json()["detail"]["message"]
    # the new slot is also taken -> plain 409
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth, json={"date": "2030-01-01", "time": "10:00"})
    assert r.status_code == 409
    # a free slot works, and the patient is back
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth, json={"date": "2030-01-02", "time": "11:30"})
    assert r.status_code == 200
    assert (r.json()["status"], r.json()["date"], r.json()["time"]) == ("Confirmed", "2030-01-02", "11:30")
    assert r.json().get("expires_at") is None
    assert patient["id"] in [p["id"] for p in client.get("/api/patients", headers=auth).json()]


def test_restore_past_slot_and_restore_as_pending(client, auth, patient):
    appt = book(client, auth, patient, date="2020-05-05", status="Pending").json()
    client.delete(f"/api/appointments/{appt['id']}", headers=auth)
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "restore_date_passed"
    past = {"date": "2020-05-06", "time": "10:00"}
    assert client.post(f"/api/appointments/{appt['id']}/restore", headers=auth, json=past).status_code == 400
    r = client.post(f"/api/appointments/{appt['id']}/restore", headers=auth, json={"unschedule": True})
    assert r.status_code == 200
    assert (r.json()["status"], r.json()["date"], r.json()["time"]) == ("Pending", "", "")


def test_restore_gone(client, auth, patient):
    r = client.post("/api/appointments/nope/restore", headers=auth)
    assert r.status_code == 404 and r.json()["detail"]["code"] == "restore_gone"
