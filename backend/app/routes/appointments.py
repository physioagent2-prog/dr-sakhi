from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from .. import repository, scheduling
from ..billing.calc import today_ist
from ..schemas import (
    Appointment,
    AppointmentIn,
    AppointmentRestore,
    AppointmentUpdate,
    CancelPreview,
    SchedulingOptions,
)
from ..security import Context, no_access, require, require_any
from .patients import stale

router = APIRouter()


def _theirs(ctx: Context, appt: dict) -> bool:
    return ctx.can("appointments.all") or appt.get("staff_id") == ctx.staff_id


def shown(ctx: Context, appt: dict) -> dict:
    """The appointment as this person may see it: the copy of the registration in `extra` can hold clinical answers."""
    if appt.get("extra") and not ctx.can("patients.history", "patients.contact"):
        return {**appt, "extra": {k: v for k, v in appt["extra"].items() if k != "clinical_snapshot"}}
    return appt


def visible(ctx: Context, appts: List[dict]) -> List[dict]:
    """Those they may see: every one of the clinic, or only their own."""
    if not ctx.can("appointments.view"):
        return []
    return [shown(ctx, a) for a in appts if _theirs(ctx, a)]


def _only_own(ctx: Context, appt: dict) -> None:
    """Without access to everyone's appointments, one can only be booked for themselves."""
    if not _theirs(ctx, appt):
        raise no_access("appointments.all")


def _require(ctx: Context, appt_id: str) -> dict:
    appt = ctx.repo.get_appointment(appt_id)
    if appt is None or not _theirs(ctx, appt):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    return appt


def _slot_taken(date: str, time: str) -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, f"{time} on {date} was just booked by someone else")


def _check_slot(ctx: Context, appt: dict, exclude_id: str = "") -> None:
    if not appt["date"] or not appt["time"]:
        return  # an unscheduled request holds no slot
    staff_id = appt.get("staff_id") or ""
    clash = ctx.repo.find_slot_conflict(appt["date"], appt["time"], exclude_id, staff_id,
                                        repository.appointment_minutes(appt))
    if clash:
        if staff_id and clash.get("staff_id") == staff_id:
            message = f"{appt['staff_name']} is already booked at {scheduling.clock(clash['time'])} for {clash['patient_name']}"
        else:
            message = f"{appt['time']} on {appt['date']} is already booked for {clash['patient_name']}"
        raise HTTPException(status.HTTP_409_CONFLICT, message)


def staff_fields(ctx: Context, staff_id: str) -> dict:
    """What an appointment keeps about the person who takes it. Only someone active can be chosen."""
    if not staff_id:
        return {"staff_id": "", "staff_name": "", "duration_minutes": 0}
    m = scheduling.member(ctx.repo, staff_id)
    if m is None:
        raise HTTPException(422, {"code": "staff_not_active",
                                  "message": "This staff member is not active in your clinic. Choose someone else."})
    return {"staff_id": m["id"], "staff_name": m["name"], "duration_minutes": scheduling.hours(ctx.repo)["session_minutes"]}


def _check_open(ctx: Context, appt: dict) -> None:
    """With a staff member chosen, the time must be one the clinic is open for. Without one, a walk-in can come any time."""
    if appt.get("staff_id") and appt["date"] and appt["time"]:
        closed = scheduling.closed_reason(scheduling.hours(ctx.repo), appt["date"], appt["time"], repository.appointment_minutes(appt))
        if closed:
            raise HTTPException(422, {"code": "clinic_closed", "message": closed})


@router.get("", response_model=List[Appointment])
def list_appointments(
    date_from: Optional[str] = Query(default=None, description="YYYY-MM-DD"),
    date_to: Optional[str] = Query(default=None, description="YYYY-MM-DD"),
    ctx: Context = Depends(require("appointments.view")),
):
    return visible(ctx, ctx.repo.list_appointments(date_from=date_from or "", date_to=date_to or ""))


@router.get("/trash", response_model=List[Appointment])
def list_cancelled(ctx: Context = Depends(require("appointments.view"))):
    """Cancelled appointments; each is deleted for good at its expires_at."""
    return visible(ctx, ctx.repo.list_cancelled_appointments())


@router.get("/options", response_model=SchedulingOptions)
def scheduling_options(ctx: Context = Depends(require_any("appointments.view", "plans.schedule", "plans.approve", "patients.view"))):
    """The clinic's hours and everyone who can take an appointment, for the scheduler."""
    return scheduling.options(ctx.repo)


@router.post("", response_model=Appointment, status_code=status.HTTP_201_CREATED)
def book_appointment(body: AppointmentIn, ctx: Context = Depends(require("appointments.create"))):
    # The patient must belong to the caller's clinic; another clinic's patient id is simply not found.
    patient = ctx.repo.get_patient(body.patient_id)
    if patient is None or not ctx.sees(patient):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    data = body.model_dump(mode="json")
    data["date"] = data["date"] or ""
    data["time"] = data["time"] or ""
    data.update(staff_fields(ctx, data["staff_id"]))
    _only_own(ctx, data)
    _check_open(ctx, data)
    _check_slot(ctx, data)
    try:
        appt = ctx.repo.create_appointment(data, patient_name=patient["full_name"])
    except repository.SlotTaken:
        raise _slot_taken(data["date"], data["time"]) from None
    ctx.audit("appointment.create", "appointment", appt["id"], patient_id=appt["patient_id"])
    return shown(ctx, appt)


@router.get("/{appt_id}", response_model=Appointment)
def get_appointment(appt_id: str, ctx: Context = Depends(require("appointments.view"))):
    return shown(ctx, _require(ctx, appt_id))


@router.get("/{appt_id}/cancel-preview", response_model=CancelPreview)
def cancel_preview(appt_id: str, ctx: Context = Depends(require("appointments.cancel"))):
    """What cancelling would delete, and when. Changes nothing."""
    return ctx.repo.cancel_preview(_require(ctx, appt_id))


@router.patch("/{appt_id}", response_model=Appointment)
def update_appointment(appt_id: str, body: AppointmentUpdate, ctx: Context = Depends(require("appointments.view"))):
    appt = _require(ctx, appt_id)
    changes = body.model_dump(mode="json", exclude_none=True)
    expected = changes.pop("version", None)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    new_status = changes.get("status", appt["status"])
    _check_may_change(ctx, appt, changes)
    if new_status == "Confirmed" and not (changes.get("date", appt["date"]) and changes.get("time", appt["time"])):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Pick a date and time before confirming")
    if "staff_id" in changes:
        if changes["staff_id"] == (appt.get("staff_id") or ""):
            changes.pop("staff_id")
        else:
            changes.update(staff_fields(ctx, changes["staff_id"]))
    new = {**appt, **changes}
    _only_own(ctx, new)
    if new_status != "Cancelled":
        if any(new.get(k) != appt.get(k) for k in ("date", "time", "staff_id")):
            _check_open(ctx, new)
        _check_slot(ctx, new, exclude_id=appt_id)
    if not changes:
        return shown(ctx, appt)
    return _update(ctx, appt_id, changes, expected)


DONE = ("Completed", "Missed")


def _check_may_change(ctx: Context, appt: dict, changes: dict) -> None:
    """Each kind of change has its own permission. Sending a value that is already saved is not a change."""
    now = {k: v for k, v in changes.items() if v != appt.get(k)}
    new = now.get("status", appt["status"])
    if "status" in now:
        if "Cancelled" in (new, appt["status"]):
            ctx.need("appointments.cancel")
        elif new in DONE or appt["status"] in DONE:
            ctx.need("appointments.status")
        else:
            ctx.need("appointments.reschedule")
    if any(k in now for k in ("date", "time", "staff_id", "session_type", "session_number")):
        ctx.need("appointments.reschedule")
    if any(k in now for k in ("notes", "extra")) and not any(
            ctx.can(f"appointments.{k}") for k in ("reschedule", "status", "create")):
        raise no_access("appointments.reschedule")


def _update(ctx: Context, appt_id: str, changes: dict, expected: Optional[int] = None, action: str = "update") -> dict:
    try:
        updated = ctx.repo.update_appointment(appt_id, changes, expected_version=expected)
    except repository.SlotTaken:
        raise HTTPException(status.HTTP_409_CONFLICT, "That time was just booked by someone else") from None
    except repository.StaleVersion as exc:
        raise stale(exc) from None
    if updated is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    ctx.audit(f"appointment.{action}", "appointment", appt_id, patient_id=updated["patient_id"],
              fields=sorted(changes), status=updated["status"])
    return shown(ctx, updated)


@router.delete("/{appt_id}", response_model=Appointment)
def cancel_appointment(appt_id: str, ctx: Context = Depends(require("appointments.cancel"))):
    """Moves the appointment to the trash. It can be restored until its expires_at, then it is deleted for good."""
    _require(ctx, appt_id)
    return _update(ctx, appt_id, {"status": "Cancelled"}, action="cancel")


def _restore_conflict(code: str, message: str, appt: dict) -> HTTPException:
    """409 the app answers by asking for another date and time (or restoring without a time)."""
    return HTTPException(
        status.HTTP_409_CONFLICT,
        {"code": code, "message": message, "date": appt.get("date", ""), "time": appt.get("time", "")},
    )


@router.post("/{appt_id}/restore", response_model=Appointment)
def restore_appointment(appt_id: str, body: Optional[AppointmentRestore] = None, ctx: Context = Depends(require("appointments.cancel"))):
    """Takes an appointment out of the trash (and its patient, if the patient went with it).

    With no body it goes back to its old date and time. If that time has passed or someone else
    now has it, the answer is 409 with code restore_date_passed / restore_slot_taken, and the app
    asks for a new slot (send date + time) or restores it without a time (send unschedule)."""
    appt = ctx.repo.get_appointment(appt_id)
    if appt is None or not _theirs(ctx, appt):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            {"code": "restore_gone", "message": "This item was already deleted for good because its time in the trash was over."},
        )
    if appt["status"] != "Cancelled":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Appointment is not cancelled")
    if ctx.repo.get_patient(appt["patient_id"]) is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            {"code": "restore_gone", "message": "This patient's profile was already deleted for good."},
        )
    body = body or AppointmentRestore()

    if body.unschedule:
        return _update(ctx, appt_id, {"status": "Pending", "date": "", "time": ""}, action="restore")

    if body.date or body.time:
        if not (body.date and body.time):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Pick both a date and a time")
        new_date = body.date.isoformat()
        if new_date < today_ist().isoformat():
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Pick today or a later date")
        moved = {**appt, "date": new_date, "time": body.time}
        _check_open(ctx, moved)
        _check_slot(ctx, moved, exclude_id=appt_id)
        return _update(ctx, appt_id, {"status": body.status, "date": new_date, "time": body.time}, action="restore")

    # Back to the old slot, if it still works
    if appt["date"] and appt["date"] < today_ist().isoformat():
        raise _restore_conflict(
            "restore_date_passed",
            f"The old time ({appt['date']} {appt['time']}) has already passed. Pick a new date and time.",
            appt,
        )
    if appt["date"] and appt["time"]:
        clash = ctx.repo.find_slot_conflict(appt["date"], appt["time"], appt_id, appt.get("staff_id") or "",
                                            repository.appointment_minutes(appt))
        if clash:
            raise _restore_conflict(
                "restore_slot_taken",
                f"{appt['time']} on {appt['date']} is now booked for {clash['patient_name']}. Pick a new date and time.",
                appt,
            )
    scheduled = appt["date"] and appt["time"]
    return _update(ctx, appt_id, {"status": "Confirmed" if scheduled else "Pending"}, action="restore")
