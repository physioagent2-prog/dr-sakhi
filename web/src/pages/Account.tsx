import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Alert, Field, PageHeader } from "../components/ui";
import { useApi } from "../hooks";

export default function Account() {
  const { user, setUser } = useAuth();
  const health = useApi(api.health);
  const [profile, setProfile] = useState({ full_name: user?.full_name ?? "", phone: user?.phone ?? "" });
  const [pw, setPw] = useState({ current: "", next: "" });
  const [msg, setMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [pwMsg, setPwMsg] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    try {
      setUser(await api.updateMe(profile));
      setMsg({ kind: "success", text: "Profile saved" });
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    try {
      await api.changePassword(pw.current, pw.next);
      setPw({ current: "", next: "" });
      setPwMsg({ kind: "success", text: "Password changed" });
    } catch (err) {
      setPwMsg({ kind: "error", text: (err as Error).message });
    }
  }

  return (
    <>
      <PageHeader title="Account" subtitle={user?.email} />
      <div className="grid-2">
        <form className="card stack" onSubmit={saveProfile}>
          <h2>Profile</h2>
          <Field label="Full name">
            <input required value={profile.full_name} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })} />
          </Field>
          <Field label="Phone">
            <input value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />
          </Field>
          {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
          <button className="btn btn-primary">Save profile</button>
        </form>
        <form className="card stack" onSubmit={changePassword}>
          <h2>Change password</h2>
          <Field label="Current password">
            <input type="password" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          </Field>
          <Field label="New password" hint="8+ characters with upper and lower case letters, a number and a special character">
            <input type="password" required minLength={8} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          </Field>
          {pwMsg && <Alert kind={pwMsg.kind}>{pwMsg.text}</Alert>}
          <button className="btn btn-primary">Change password</button>
        </form>
      </div>
      {health.data && (
        <p className="muted small">
          Version {health.data.version} · {health.data.environment} environment · database {health.data.database}
        </p>
      )}
    </>
  );
}
