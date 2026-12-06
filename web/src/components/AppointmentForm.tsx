import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { todayISO } from "../format";
import type { Appointment, AppointmentStatus, Patient } from "../types";
import { Alert, Field, Modal } from "./ui";

const SESSION_TYPES = ["Initial Assessment", "Follow-up", "Review", "Home visit", "Online consultation"];

interface Props {
  appointment?: Appointment;
  patientId?: string;
  nextSessionNumber?: number;
  onClose: () => void;
  onSaved: (a: Appointment) => void;
}

export default function AppointmentForm({ appointment, patientId, nextSessionNumber, onClose, onSaved }: Props) {
  const editing = Boolean(appointment);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [form, setForm] = useState({
    patient_id: appointment?.patient_id ?? patientId ?? "",
    date: appointment?.date ?? todayISO(),
    time: appointment?.time ?? "10:00",
    session_type: appointment?.session_type ?? (nextSessionNumber && nextSessionNumber > 1 ? "Follow-up" : "Initial Assessment"),
    session_number: appointment?.session_number ?? nextSessionNumber ?? 1,
    status: (appointment?.status ?? "Confirmed") as AppointmentStatus,
    notes: appointment?.notes ?? "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing && !patientId) api.patients().then(setPatients).catch((e: Error) => setError(e.message));
  }, [editing, patientId]);

  const set =
    (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm({ ...form, [k]: k === "session_number" ? Number(e.target.value) : e.target.value });

  async function run(action: () => Promise<Appointment>) {
    setBusy(true);
    setError("");
    try {
      onSaved(await action());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.patient_id) return setError("Choose a patient");
    if (appointment) {
      const { patient_id: _ignored, ...changes } = form;
      void run(() => api.updateAppointment(appointment.id, changes));
    } else {
      void run(() => api.bookAppointment({ ...form, status: form.status === "Pending" ? "Pending" : "Confirmed" }));
    }
  }

  return (
    <Modal title={editing ? `Appointment · ${appointment!.patient_name}` : "Book appointment"} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        {!editing && !patientId && (
          <Field label="Patient" full>
            <select required value={form.patient_id} onChange={set("patient_id")} aria-label="Patient">
              <option value="">Select a patient…</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name} {p.phone ? `· ${p.phone}` : ""}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Date">
          <input type="date" required value={form.date} onChange={set("date")} />
        </Field>
        <Field label="Time">
          <input type="time" required step={300} value={form.time} onChange={set("time")} />
        </Field>
        <Field label="Session type">
          <select value={form.session_type} onChange={set("session_type")}>
            {[...new Set([...SESSION_TYPES, form.session_type])].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="Session number">
          <input type="number" min={1} max={999} required value={form.session_number} onChange={set("session_number")} />
        </Field>
        <Field label="Status" full>
          <select value={form.status} onChange={set("status")}>
            <option>Pending</option>
            <option>Confirmed</option>
            {editing && <option>Completed</option>}
          </select>
        </Field>
        <Field label="Notes" full>
          <textarea rows={3} value={form.notes} onChange={set("notes")} />
        </Field>
        <div className="field-full">
          <Alert>{error}</Alert>
        </div>
        <div className="modal-actions field-full">
          {appointment && (
            <button
              type="button"
              className="btn btn-danger-ghost"
              disabled={busy}
              onClick={() => void run(() => api.cancelAppointment(appointment.id))}
            >
              Cancel appointment
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Book"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
