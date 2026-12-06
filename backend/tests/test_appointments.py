from datetime import date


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
    assert r.json()["status"] == "Pending"


def test_dashboard(client, auth, patient):
    today = date.today().isoformat()
    book(client, auth, patient, date=today, time="09:00", status="Confirmed")
    book(client, auth, patient, date=today, time="10:00")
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
    repository.create_appointment(data, "A")
    import pytest

    with pytest.raises(repository.SlotTaken):
        repository.create_appointment(data, "B")


def test_slot_freed_after_reschedule(client, auth, patient):
    first = book(client, auth, patient).json()
    client.patch(f"/api/appointments/{first['id']}", headers=auth, json={"time": "15:00"})
    assert book(client, auth, patient).status_code == 201  # 10:00 is free again
    assert book(client, auth, patient, time="15:00").status_code == 409
