import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import AppointmentForm from "../components/AppointmentForm";
import { AssessmentForm, SessionPlanForm, TreatmentPlanForm } from "../components/ClinicalForms";
import PatientForm from "../components/PatientForm";
import { Alert, Empty, Loading, StatusBadge } from "../components/ui";
import { age, formatDate, formatTime, initials } from "../format";
import { useApi } from "../hooks";
import type { Appointment } from "../types";

const TABS = ["Overview", "Assessment", "Session plan", "Treatment plan"] as const;
type Tab = (typeof TABS)[number];

export default function PatientDetail() {
  const { id = "" } = useParams();
  const { data, error, loading, reload } = useApi(() => api.patientProfile(id), [id]);
  const [tab, setTab] = useState<Tab>("Overview");
  const [editing, setEditing] = useState(false);
  const [booking, setBooking] = useState(false);
  const [openAppt, setOpenAppt] = useState<Appointment | null>(null);
  const [session, setSession] = useState<number | null>(null);

  if (loading && !data) return <Loading />;
  if (error) return <Alert>{error}</Alert>;
  if (!data) return null;

  const { patient, appointments } = data;
  const maxSession = Math.max(1, ...appointments.map((a) => a.session_number));
  const currentSession = session ?? maxSession;

  return (
    <>
      <Link to="/patients" className="back-link">
        ← Patients
      </Link>
      <div className="patient-header card">
        <span className="avatar avatar-lg">{initials(patient.full_name)}</span>
        <div className="grow">
          <h1>{patient.full_name}</h1>
          <p className="muted">
            {[patient.gender, patient.date_of_birth && `${age(patient.date_of_birth)} yrs`, patient.phone, patient.occupation]
              .filter(Boolean)
              .join(" · ") || "No details yet"}
          </p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button className="btn btn-primary" onClick={() => setBooking(true)}>
            + Book session
          </button>
        </div>
      </div>

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
        {tab !== "Overview" && (
          <label className="session-picker">
            Session
            <input
              type="number"
              min={1}
              max={999}
              value={currentSession}
              onChange={(e) => setSession(Math.max(1, Number(e.target.value) || 1))}
              aria-label="Session number"
            />
          </label>
        )}
      </div>

      {tab === "Overview" && (
        <div className="grid-2">
          <section className="card">
            <h2>Details</h2>
            <dl className="details">
              <dt>Date of birth</dt>
              <dd>{formatDate(patient.date_of_birth)}</dd>
              <dt>Phone</dt>
              <dd>{patient.phone || "—"}</dd>
              <dt>Email</dt>
              <dd>{patient.email || "—"}</dd>
              <dt>Address</dt>
              <dd>{patient.address || "—"}</dd>
              <dt>Medical history</dt>
              <dd className="pre">{patient.medical_history || "—"}</dd>
            </dl>
          </section>
          <section className="card">
            <h2>Appointments</h2>
            {appointments.length === 0 ? (
              <Empty>No appointments yet.</Empty>
            ) : (
              <ul className="list">
                {appointments.map((a) => (
                  <li key={a.id} className="list-row clickable" onClick={() => setOpenAppt(a)}>
                    <span className="grow">
                      <strong>
                        {formatDate(a.date)} · {formatTime(a.time)}
                      </strong>
                      <small className="muted block">
                        Session {a.session_number} · {a.session_type}
                      </small>
                    </span>
                    <StatusBadge status={a.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {tab === "Assessment" && <AssessmentForm key={`a${currentSession}`} patientId={id} session={currentSession} />}
      {tab === "Session plan" && <SessionPlanForm key={`s${currentSession}`} patientId={id} session={currentSession} />}
      {tab === "Treatment plan" && <TreatmentPlanForm key={`t${currentSession}`} patientId={id} session={currentSession} />}

      {editing && (
        <PatientForm
          patient={patient}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void reload();
          }}
        />
      )}
      {(booking || openAppt) && (
        <AppointmentForm
          patientId={id}
          appointment={openAppt ?? undefined}
          nextSessionNumber={appointments.length ? maxSession + 1 : 1}
          onClose={() => {
            setBooking(false);
            setOpenAppt(null);
          }}
          onSaved={() => {
            setBooking(false);
            setOpenAppt(null);
            void reload();
          }}
        />
      )}
    </>
  );
}
