import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import AppointmentForm from "../components/AppointmentForm";
import { Alert, Empty, Loading, PageHeader, StatusBadge } from "../components/ui";
import { formatDate, formatTime, todayISO } from "../format";
import { useApi } from "../hooks";
import type { Appointment, AppointmentStatus } from "../types";

type Range = "upcoming" | "past" | "all";

export default function Appointments() {
  const { data, error, loading, reload } = useApi(() => api.appointments());
  const [range, setRange] = useState<Range>("upcoming");
  const [status, setStatus] = useState<AppointmentStatus | "">("");
  const [editing, setEditing] = useState<Appointment | null>(null);
  const [booking, setBooking] = useState(false);
  const [actionError, setActionError] = useState("");

  const groups = useMemo(() => {
    const today = todayISO();
    const items = (data ?? [])
      .filter((a) => (range === "upcoming" ? a.date >= today : range === "past" ? a.date < today : true))
      .filter((a) => !status || a.status === status);
    if (range === "past") items.reverse();
    const byDate = new Map<string, Appointment[]>();
    for (const a of items) byDate.set(a.date, [...(byDate.get(a.date) ?? []), a]);
    return [...byDate.entries()];
  }, [data, range, status]);

  async function quick(a: Appointment, next: AppointmentStatus) {
    setActionError("");
    try {
      await api.updateAppointment(a.id, { status: next });
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  const done = () => {
    setEditing(null);
    setBooking(false);
    void reload();
  };

  return (
    <>
      <PageHeader
        title="Appointments"
        actions={
          <button className="btn btn-primary" onClick={() => setBooking(true)}>
            + Book appointment
          </button>
        }
      />
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Date range">
          {(["upcoming", "past", "all"] as Range[]).map((r) => (
            <button key={r} className={range === r ? "active" : ""} onClick={() => setRange(r)}>
              {r[0]!.toUpperCase() + r.slice(1)}
            </button>
          ))}
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value as AppointmentStatus | "")} aria-label="Status filter">
          <option value="">All statuses</option>
          <option>Pending</option>
          <option>Confirmed</option>
          <option>Completed</option>
        </select>
      </div>
      <Alert>{error || actionError}</Alert>
      {loading && !data && <Loading />}
      {data && groups.length === 0 && <Empty>No appointments here.</Empty>}
      {groups.map(([date, appts]) => (
        <section key={date} className="card day-group">
          <h2>{date === todayISO() ? `Today · ${formatDate(date)}` : formatDate(date)}</h2>
          <ul className="list">
            {appts.map((a) => (
              <li key={a.id} className="list-row">
                <span className="time-pill">{formatTime(a.time)}</span>
                <span className="grow">
                  <Link to={`/patients/${a.patient_id}`}>
                    <strong>{a.patient_name}</strong>
                  </Link>
                  <small className="muted block">
                    {a.session_type} · Session {a.session_number}
                    {a.notes ? ` · ${a.notes}` : ""}
                  </small>
                </span>
                <StatusBadge status={a.status} />
                <span className="row-actions">
                  {a.status === "Pending" && (
                    <button className="btn btn-sm" onClick={() => void quick(a, "Confirmed")}>
                      Confirm
                    </button>
                  )}
                  {a.status === "Confirmed" && (
                    <button className="btn btn-sm" onClick={() => void quick(a, "Completed")}>
                      Complete
                    </button>
                  )}
                  <button className="btn btn-sm btn-ghost" onClick={() => setEditing(a)}>
                    Edit
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {(editing || booking) && <AppointmentForm appointment={editing ?? undefined} onClose={() => { setEditing(null); setBooking(false); }} onSaved={done} />}
    </>
  );
}
