from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from .. import repository
from ..schemas import Appointment, AppointmentIn, AppointmentRestore, AppointmentUpdate
from ..security import get_current_user

router = APIRouter(dependencies=[Depends(get_current_user)])


def _require(appt_id: str) -> dict:
    appt = repository.get_appointment(appt_id)
    if appt is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    return appt


def _slot_taken(date: str, time: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, f"{time} on {date} was just booked by someone else")


def _check_slot(date: str, time: str, exclude_id: str = "") -> None:
    if not date or not time:
        return  # an unscheduled request holds no slot
    clash = repository.find_slot_conflict(date, time, exclude_id)
    if clash:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{time} on {date} is already booked for {clash['patient_name']}",
        )


@router.get("", response_model=List[Appointment])
def list_appointments(
    date_from: Optional[str] = Query(default=None, description="YYYY-MM-DD"),
    date_to: Optional[str] = Query(default=None, description="YYYY-MM-DD"),
):
    return repository.list_appointments(date_from=date_from or "", date_to=date_to or "")


@router.get("/trash", response_model=List[Appointment])
def list_cancelled():
    """Cancelled appointments; each is deleted for good 7 days after cancelling."""
    return repository.list_cancelled_appointments()


@router.post("", response_model=Appointment, status_code=status.HTTP_201_CREATED)
def book_appointment(body: AppointmentIn):
    patient = repository.get_patient(body.patient_id)
    if patient is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    data = body.model_dump(mode="json")
    data["date"] = data["date"] or ""
    data["time"] = data["time"] or ""
    _check_slot(data["date"], data["time"])
    try:
        return repository.create_appointment(data, patient_name=patient["full_name"])
    except repository.SlotTaken:
        raise _slot_taken(data["date"], data["time"]) from None


@router.get("/{appt_id}", response_model=Appointment)
def get_appointment(appt_id: str):
    return _require(appt_id)


@router.patch("/{appt_id}", response_model=Appointment)
def update_appointment(appt_id: str, body: AppointmentUpdate):
    appt = _require(appt_id)
    changes = body.model_dump(mode="json", exclude_none=True)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    new_status = changes.get("status", appt["status"])
    if new_status == "Confirmed" and not (changes.get("date", appt["date"]) and changes.get("time", appt["time"])):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Pick a date and time before confirming")
    if new_status != "Cancelled":
        _check_slot(changes.get("date", appt["date"]), changes.get("time", appt["time"]), exclude_id=appt_id)
    return _update(appt_id, changes)


def _update(appt_id: str, changes: dict) -> dict:
    try:
        updated = repository.update_appointment(appt_id, changes)
    except repository.SlotTaken:
        raise HTTPException(status.HTTP_409_CONFLICT, "That time was just booked by someone else") from None
    if updated is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    return updated


@router.delete("/{appt_id}", response_model=Appointment)
def cancel_appointment(appt_id: str):
    """Moves the appointment to the trash. It can be restored for 7 days, then it is deleted for good."""
    _require(appt_id)
    return _update(appt_id, {"status": "Cancelled"})


def _restore_conflict(code: str, message: str, appt: dict) -> HTTPException:
    """409 the app answers by asking for another date and time (or restoring as pending)."""
    return HTTPException(
        status.HTTP_409_CONFLICT,
        {"code": code, "message": message, "date": appt.get("date", ""), "time": appt.get("time", "")},
    )


@router.post("/{appt_id}/restore", response_model=Appointment)
def restore_appointment(appt_id: str, body: Optional[AppointmentRestore] = None):
    """Takes an appointment out of the trash (and its patient, if the patient went with it).

    With no body it goes back to its old date and time. If that time has passed or someone else
    now has it, the answer is 409 with code restore_date_passed / restore_slot_taken, and the app
    asks for a new slot (send date + time) or restores it as pending (send unschedule)."""
    appt = repository.get_appointment(appt_id)
    if appt is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            {"code": "restore_gone", "message": "This item was already deleted for good (it was in the trash for over 7 days)."},
        )
    if appt["status"] != "Cancelled":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Appointment is not cancelled")
    if repository.get_patient(appt["patient_id"]) is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            {"code": "restore_gone", "message": "This patient's profile was already deleted for good."},
        )
    body = body or AppointmentRestore()

    if body.unschedule:
        return _update(appt_id, {"status": "Pending", "date": "", "time": ""})

    if body.date or body.time:
        if not (body.date and body.time):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Pick both a date and a time")
        new_date = body.date.isoformat()
        if new_date < date.today().isoformat():
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Pick today or a later date")
        _check_slot(new_date, body.time, exclude_id=appt_id)
        return _update(appt_id, {"status": body.status, "date": new_date, "time": body.time})

    # Back to the old slot, if it still works
    if appt["date"] and appt["date"] < date.today().isoformat():
        raise _restore_conflict(
            "restore_date_passed",
            f"The old time ({appt['date']} {appt['time']}) has already passed. Pick a new date and time.",
            appt,
        )
    if appt["date"] and appt["time"]:
        clash = repository.find_slot_conflict(appt["date"], appt["time"], exclude_id=appt_id)
        if clash:
            raise _restore_conflict(
                "restore_slot_taken",
                f"{appt['time']} on {appt['date']} is now booked for {clash['patient_name']}. Pick a new date and time.",
                appt,
            )
    return _update(appt_id, {"status": "Pending"})
