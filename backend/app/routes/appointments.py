from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from .. import repository
from ..schemas import Appointment, AppointmentIn, AppointmentUpdate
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
    """Cancelled appointments; each is removed automatically one hour after cancelling."""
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


@router.post("/{appt_id}/restore", response_model=Appointment)
def restore_appointment(appt_id: str):
    appt = _require(appt_id)
    if appt["status"] != "Cancelled":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Appointment is not cancelled")
    _check_slot(appt["date"], appt["time"], exclude_id=appt_id)
    return _update(appt_id, {"status": "Pending"})
