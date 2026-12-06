import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import PatientForm from "../components/PatientForm";
import { Alert, Empty, Loading, PageHeader } from "../components/ui";
import { age, formatDate, initials } from "../format";
import { useApi } from "../hooks";

export default function Patients() {
  const navigate = useNavigate();
  const { data, error, loading } = useApi(api.patients);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter(
      (p) => !q || p.full_name.toLowerCase().includes(q) || p.phone.includes(q) || (p.email ?? "").toLowerCase().includes(q),
    );
  }, [data, query]);

  return (
    <>
      <PageHeader
        title="Patients"
        subtitle={data ? `${data.length} patient${data.length === 1 ? "" : "s"}` : undefined}
        actions={
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            + New patient
          </button>
        }
      />
      <input
        className="search"
        type="search"
        placeholder="Search by name, phone or email"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search patients"
      />
      <Alert>{error}</Alert>
      {loading && !data && <Loading />}
      {data && filtered.length === 0 && (
        <Empty>{data.length === 0 ? "No patients yet. Add your first patient." : "No patients match your search."}</Empty>
      )}
      {filtered.length > 0 && (
        <div className="card table-card">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Age</th>
                <th>Phone</th>
                <th className="hide-sm">Occupation</th>
                <th className="hide-sm">Added</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className="clickable" onClick={() => navigate(`/patients/${p.id}`)}>
                  <td>
                    <Link to={`/patients/${p.id}`} className="name-cell" onClick={(e) => e.stopPropagation()}>
                      <span className="avatar avatar-sm">{initials(p.full_name)}</span>
                      {p.full_name}
                    </Link>
                  </td>
                  <td>{age(p.date_of_birth)}</td>
                  <td>{p.phone || "—"}</td>
                  <td className="hide-sm">{p.occupation || "—"}</td>
                  <td className="hide-sm">{formatDate(p.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <PatientForm onClose={() => setAdding(false)} onSaved={(p) => navigate(`/patients/${p.id}`)} />}
    </>
  );
}
