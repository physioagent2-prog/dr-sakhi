import { useState } from "react";
import { api } from "../api";
import { Alert, Empty, Loading, PageHeader } from "../components/ui";
import { formatDate, formatTime } from "../format";
import { useApi } from "../hooks";

export default function Trash() {
  const { data, error, loading, reload } = useApi(api.trash);
  const [actionError, setActionError] = useState("");

  async function restore(id: string) {
    setActionError("");
    try {
      await api.restoreAppointment(id);
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Trash" subtitle="Cancelled appointments are removed for good one hour after cancelling." />
      <Alert>{error || actionError}</Alert>
      {loading && !data && <Loading />}
      {data && data.length === 0 && <Empty>The trash is empty.</Empty>}
      {data && data.length > 0 && (
        <section className="card">
          <ul className="list">
            {data.map((a) => (
              <li key={a.id} className="list-row">
                <span className="grow">
                  <strong>{a.patient_name}</strong>
                  <small className="muted block">
                    {formatDate(a.date)} at {formatTime(a.time)} · Session {a.session_number}
                  </small>
                </span>
                <button className="btn btn-sm" onClick={() => void restore(a.id)}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
