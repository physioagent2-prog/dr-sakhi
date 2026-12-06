import { useState, type FormEvent } from "react";
import { api } from "../api";
import type { Patient, PatientInput } from "../types";
import { Alert, Field, Modal } from "./ui";

const EMPTY: PatientInput = {
  full_name: "",
  date_of_birth: null,
  gender: "",
  phone: "",
  email: null,
  address: "",
  occupation: "",
  medical_history: "",
};

export default function PatientForm({
  patient,
  onClose,
  onSaved,
}: {
  patient?: Patient;
  onClose: () => void;
  onSaved: (p: Patient) => void;
}) {
  const [form, setForm] = useState<PatientInput>(patient ? { ...EMPTY, ...patient } : EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const set =
    (k: keyof PatientInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      const v = e.target.value;
      setForm({ ...form, [k]: (k === "date_of_birth" || k === "email") && v === "" ? null : v });
    };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSaved(patient ? await api.updatePatient(patient.id, form) : await api.createPatient(form));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={patient ? "Edit patient" : "New patient"} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Full name" full>
          <input required value={form.full_name} onChange={set("full_name")} autoFocus />
        </Field>
        <Field label="Date of birth">
          <input type="date" value={form.date_of_birth ?? ""} onChange={set("date_of_birth")} max={new Date().toISOString().slice(0, 10)} />
        </Field>
        <Field label="Gender">
          <select value={form.gender} onChange={set("gender")}>
            <option value="">—</option>
            <option>Female</option>
            <option>Male</option>
            <option>Other</option>
          </select>
        </Field>
        <Field label="Phone">
          <input type="tel" value={form.phone} onChange={set("phone")} />
        </Field>
        <Field label="Email">
          <input type="email" value={form.email ?? ""} onChange={set("email")} />
        </Field>
        <Field label="Occupation">
          <input value={form.occupation} onChange={set("occupation")} />
        </Field>
        <Field label="Address">
          <input value={form.address} onChange={set("address")} />
        </Field>
        <Field label="Medical history" full>
          <textarea rows={4} value={form.medical_history} onChange={set("medical_history")} />
        </Field>
        <div className="field-full">
          <Alert>{error}</Alert>
        </div>
        <div className="modal-actions field-full">
          <span className="grow" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : patient ? "Save changes" : "Add patient"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
