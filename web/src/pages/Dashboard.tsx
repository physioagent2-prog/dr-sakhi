import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import AppointmentForm from "../components/AppointmentForm";
import { Alert, Empty, Loading, PageHeader, StatusBadge } from "../components/ui";
import { formatDate, formatTime } from "../format";
import { useApi } from "../hooks";
import type { Appointment } from "../types";

export default function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useApi(api.dashboard);
  const [confirming, setConfirming] = useState<Appointment | null>(null);
  const [booking, setBooking] = useState(false);

  const greeting = (() => {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  })();

  return (
    <>
      <PageHeader
        title={`${greeting}, ${user?.full_name.split(" ")[0] ?? ""}`}
        subtitle={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
        actions={
          <button className="btn btn-primary" onClick={() => setBooking(true)}>
            + Book appointment
          </button>
        }
      />
      <Alert>{error}</Alert>
      {loading && !data && <Loading />}
      {data && (
        <>
          <div className="stats">
            <Stat label="Today's appointments" value={data.today_appointments} />
            <Stat label="Pending requests" value={data.pending_appointments} tone="warn" />
            <Stat label="Sessions this week" value={data.sessions_this_week} />
            <Stat label="Active patients" value={data.active_patients} sub={`${data.total_patients} total`} />
          </div>

          <div className="grid-2">
            <section className="card">
              <div className="card-header">
                <h2>Today's schedule</h2>
                <Link to="/appointments">All appointments →</Link>
              </div>
              {data.today_schedule.length === 0 ? (
                <Empty>No confirmed appointments today.</Empty>
              ) : (
                <ul className="list">
                  {data.today_schedule.map((a) => (
                    <li key={a.id} className="list-row">
                      <span className="time-pill">{formatTime(a.time)}</span>
                      <span className="grow">
                        <Link to={`/patients/${a.patient_id}`}>
                          <strong>{a.patient_name}</strong>
                        </Link>
                        <small className="muted block">
                          {a.session_type} · Session {a.session_number}
                        </small>
                      </span>
                      <StatusBadge status={a.status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card">
              <div className="card-header">
                <h2>Pending appointments</h2>
              </div>
              {data.pending.length === 0 ? (
                <Empty>Nothing waiting for confirmation.</Empty>
              ) : (
                <ul className="list">
                  {data.pending.map((a) => (
                    <li key={a.id} className="list-row">
                      <span className="grow">
                        <Link to={`/patients/${a.patient_id}`}>
                          <strong>{a.patient_name}</strong>
                        </Link>
                        <small className="muted block">
                          Requested {formatDate(a.date)} at {formatTime(a.time)}
                        </small>
                      </span>
                      <button className="btn btn-sm" onClick={() => setConfirming(a)}>
                        Review
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
      {confirming && (
        <AppointmentForm
          appointment={confirming}
          onClose={() => setConfirming(null)}
          onSaved={() => {
            setConfirming(null);
            void reload();
          }}
        />
      )}
      {booking && (
        <AppointmentForm
          onClose={() => setBooking(false)}
          onSaved={() => {
            setBooking(false);
            void reload();
          }}
        />
      )}
    </>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone?: "warn" }) {
  return (
    <div className={`stat${tone ? ` stat-${tone}` : ""}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
