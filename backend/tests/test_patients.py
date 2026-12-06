def test_create_list_get_update(client, auth, patient):
    listed = client.get("/api/patients", headers=auth).json()
    assert [p["full_name"] for p in listed] == ["Asha Mehta"]

    got = client.get(f"/api/patients/{patient['id']}", headers=auth).json()
    assert got["phone"] == "123"

    r = client.patch(f"/api/patients/{patient['id']}", headers=auth, json={"full_name": "Asha M", "date_of_birth": "1990-01-02"})
    assert r.status_code == 200
    assert r.json()["full_name"] == "Asha M"
    assert r.json()["date_of_birth"] == "1990-01-02"


def test_missing_patient(client, auth):
    assert client.get("/api/patients/nope", headers=auth).status_code == 404


def test_name_change_updates_appointments(client, auth, patient):
    client.post("/api/appointments", headers=auth, json={"patient_id": patient["id"], "date": "2030-01-01", "time": "10:00"})
    client.patch(f"/api/patients/{patient['id']}", headers=auth, json={"full_name": "Renamed"})
    profile = client.get(f"/api/patients/{patient['id']}/profile", headers=auth).json()
    assert profile["appointments"][0]["patient_name"] == "Renamed"
