"""The one-off copy of pre-isolation records into clinic keys: nothing lost, nothing deleted, re-runnable."""

import sys

from app import repository
from scripts import migrate_tenancy


def _legacy(owner_id, pid, aid, name):
    repository._put({"PK": f"PATIENT#{pid}", "SK": "PROFILE", "GSI1PK": "PATIENT", "GSI1SK": f"{name.lower()}#{pid}",
                     "type": "patient", "id": pid, "full_name": name, "created_by": owner_id,
                     "created_at": "2026-01-01T00:00:00+00:00", "updated_at": "2026-01-01T00:00:00+00:00"})
    repository._put({"PK": f"PATIENT#{pid}", "SK": "ASSESSMENT#0001", "type": "assessment", "id": f"as{pid}",
                     "patient_id": pid, "session_number": 1, "chief_complaint": f"{name} pain",
                     "created_at": "2026-01-01T00:00:00+00:00", "updated_at": "2026-01-01T00:00:00+00:00"})
    repository._put({"PK": f"APPT#{aid}", "SK": "APPT", "GSI1PK": "APPT", "GSI1SK": f"2030-01-01#10:00#{aid}",
                     "GSI2PK": f"PATIENT#{pid}", "GSI2SK": f"APPT#2030-01-01#10:00#{aid}", "type": "appointment",
                     "id": aid, "patient_id": pid, "patient_name": name, "date": "2030-01-01", "time": "10:00",
                     "status": "Confirmed", "session_type": "Review", "session_number": 1, "notes": "",
                     "created_at": "2026-01-01T00:00:00+00:00", "updated_at": "2026-01-01T00:00:00+00:00"})
    repository._put({"PK": "SLOT#2030-01-01#10:00" + ("" if pid == "p1" else "x"), "SK": "SLOT", "type": "slot",
                     "appt_id": aid})


def _run(monkeypatch, *args):
    monkeypatch.setattr(sys, "argv", ["migrate", "--table", "drsakhi-test", *args])
    migrate_tenancy.main()


def test_migration_copies_each_patient_into_its_doctors_clinic(client, monkeypatch, capsys):
    from tests.test_security import bearer, device, signup

    a, b = device(client), device(client)
    ta, tb = signup(a, "olda@example.com"), signup(b, "oldb@example.com")
    _legacy(ta["user"]["id"], "p1", "a1", "Asha")
    _legacy(tb["user"]["id"], "p2", "a2", "Bina")
    _legacy("someone-deleted", "p3", "a3", "Orphan")

    assert a.get("/api/patients", headers=bearer(ta)).json() == []  # before: not visible to anyone
    _run(monkeypatch)  # dry run writes nothing
    assert a.get("/api/patients", headers=bearer(ta)).json() == []
    assert "Dry run only" in capsys.readouterr().out

    _run(monkeypatch, "--apply")
    assert [p["full_name"] for p in a.get("/api/patients", headers=bearer(ta)).json()] == ["Asha"]
    assert [p["full_name"] for p in b.get("/api/patients", headers=bearer(tb)).json()] == ["Bina"]
    latest = a.get("/api/patients/p1/assessments/latest", headers=bearer(ta)).json()
    assert latest["chief_complaint"] == "Asha pain"
    assert a.get("/api/appointments", headers=bearer(ta)).json()[0]["id"] == "a1"
    # The slot lock moved too: the old time can't be double-booked
    r = a.post("/api/appointments", headers=bearer(ta), json={"patient_id": "p1", "date": "2030-01-01", "time": "10:00"})
    assert r.status_code == 409
    # Old items are kept, only marked
    old = repository.get_table().get_item(Key={"PK": "PATIENT#p1", "SK": "PROFILE"})["Item"]
    assert old["migrated_to"].startswith("CLINIC#")
    assert repository.get_table().get_item(Key={"PK": "PATIENT#p3", "SK": "PROFILE"}).get("Item")  # orphan kept

    # Running again changes nothing
    _run(monkeypatch, "--apply")
    assert len(a.get("/api/patients", headers=bearer(ta)).json()) == 1

    # Orphans can be given to a clinic explicitly
    _run(monkeypatch, "--orphans-to", "olda@example.com", "--apply")
    assert sorted(p["full_name"] for p in a.get("/api/patients", headers=bearer(ta)).json()) == ["Asha", "Orphan"]
