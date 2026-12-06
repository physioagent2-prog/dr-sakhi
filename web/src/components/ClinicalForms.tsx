import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../api";
import { formatDate } from "../format";
import type { Assessment, Exercise, SessionPlan, TreatmentPlan } from "../types";
import { Alert, Field, Loading } from "./ui";

type Editable<T> = Omit<T, "id" | "patient_id" | "created_at" | "updated_at">;

/** Loads the record for one session, keeps a local draft and saves it back. */
function useClinicalRecord<T extends { updated_at?: string }>(
  load: () => Promise<T | null>,
  save: (draft: Editable<T>) => Promise<T>,
  empty: Editable<T>,
) {
  const [draft, setDraft] = useState<Editable<T>>(empty);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    load()
      .then((r) => {
        if (r) {
          setDraft({ ...empty, ...r });
          setSavedAt(r.updated_at ?? null);
        }
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await save(draft);
      setSavedAt(r.updated_at ?? null);
      setNotice("Saved");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return { draft, setDraft, savedAt, loading, busy, error, notice, submit };
}

function FormShell({
  title,
  savedAt,
  busy,
  error,
  notice,
  onSubmit,
  children,
}: {
  title: string;
  savedAt: string | null;
  busy: boolean;
  error: string;
  notice: string;
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <form className="card" onSubmit={onSubmit}>
      <div className="card-header">
        <h2>{title}</h2>
        <small className="muted">{savedAt ? `Last saved ${formatDate(savedAt)}` : "Not saved yet"}</small>
      </div>
      <div className="form-grid">{children}</div>
      <Alert>{error}</Alert>
      <Alert kind="success">{notice}</Alert>
      <div className="modal-actions">
        <span className="grow" />
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

const PAIN_TYPES = ["Sharp", "Dull", "Burning", "Throbbing", "Radiating", "Stiffness", "Tingling"];

export function AssessmentForm({ patientId, session }: { patientId: string; session: number }) {
  const r = useClinicalRecord<Assessment>(
    () => api.latestAssessment(patientId, session),
    (d) => api.saveAssessment(patientId, { ...d, session_number: session }),
    {
      session_number: session,
      chief_complaint: "",
      pain_score: 0,
      onset: "",
      pain_types: [],
      symptoms: "",
      posture_observation: "",
      range_of_motion: "",
      special_tests: "",
      functional_limitations: "",
      transcript: "",
    },
  );
  if (r.loading) return <Loading />;
  const d = r.draft;
  const text = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    r.setDraft({ ...d, [k]: e.target.value });
  const togglePain = (t: string) =>
    r.setDraft({ ...d, pain_types: d.pain_types.includes(t) ? d.pain_types.filter((x) => x !== t) : [...d.pain_types, t] });

  return (
    <FormShell title={`Assessment · session ${session}`} {...r} onSubmit={r.submit}>
      <Field label="Chief complaint" full>
        <textarea rows={2} value={d.chief_complaint} onChange={text("chief_complaint")} />
      </Field>
      <Field label={`Pain score: ${d.pain_score}/10`}>
        <input type="range" min={0} max={10} value={d.pain_score} onChange={(e) => r.setDraft({ ...d, pain_score: Number(e.target.value) })} />
      </Field>
      <Field label="Onset">
        <input value={d.onset} onChange={text("onset")} placeholder="e.g. 3 months ago, after lifting" />
      </Field>
      <div className="field field-full">
        <span className="field-label">Pain type</span>
        <div className="chips">
          {PAIN_TYPES.map((t) => (
            <button type="button" key={t} className={`chip${d.pain_types.includes(t) ? " on" : ""}`} onClick={() => togglePain(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <Field label="Associated symptoms">
        <textarea rows={3} value={d.symptoms} onChange={text("symptoms")} />
      </Field>
      <Field label="Posture observation">
        <textarea rows={3} value={d.posture_observation} onChange={text("posture_observation")} />
      </Field>
      <Field label="Range of motion">
        <textarea rows={3} value={d.range_of_motion} onChange={text("range_of_motion")} />
      </Field>
      <Field label="Special tests">
        <textarea rows={3} value={d.special_tests} onChange={text("special_tests")} />
      </Field>
      <Field label="Functional limitations" full>
        <textarea rows={3} value={d.functional_limitations} onChange={text("functional_limitations")} />
      </Field>
      <Field label="Session notes / transcript" full>
        <textarea rows={5} value={d.transcript} onChange={text("transcript")} />
      </Field>
    </FormShell>
  );
}

const MODALITIES = ["Manual therapy", "Exercise therapy", "TENS", "Ultrasound", "Heat", "Cold", "Dry needling", "Taping"];

export function SessionPlanForm({ patientId, session }: { patientId: string; session: number }) {
  const r = useClinicalRecord<SessionPlan>(
    () => api.latestSessionPlan(patientId, session),
    (d) => api.saveSessionPlan(patientId, { ...d, session_number: session }),
    {
      session_number: session,
      short_term_goals: "",
      long_term_goals: "",
      frequency: "",
      duration_weeks: null,
      modalities: [],
      therapist_notes: "",
      status: "Active",
    },
  );
  if (r.loading) return <Loading />;
  const d = r.draft;
  const text = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    r.setDraft({ ...d, [k]: e.target.value });
  const toggle = (m: string) =>
    r.setDraft({ ...d, modalities: d.modalities.includes(m) ? d.modalities.filter((x) => x !== m) : [...d.modalities, m] });

  return (
    <FormShell title={`Session plan · session ${session}`} {...r} onSubmit={r.submit}>
      <Field label="Short-term goals">
        <textarea rows={3} value={d.short_term_goals} onChange={text("short_term_goals")} />
      </Field>
      <Field label="Long-term goals">
        <textarea rows={3} value={d.long_term_goals} onChange={text("long_term_goals")} />
      </Field>
      <Field label="Frequency">
        <input value={d.frequency} onChange={text("frequency")} placeholder="e.g. 3 times a week" />
      </Field>
      <Field label="Duration (weeks)">
        <input
          type="number"
          min={1}
          max={104}
          value={d.duration_weeks ?? ""}
          onChange={(e) => r.setDraft({ ...d, duration_weeks: e.target.value ? Number(e.target.value) : null })}
        />
      </Field>
      <div className="field field-full">
        <span className="field-label">Modalities</span>
        <div className="chips">
          {MODALITIES.map((m) => (
            <button type="button" key={m} className={`chip${d.modalities.includes(m) ? " on" : ""}`} onClick={() => toggle(m)}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <Field label="Status">
        <select value={d.status} onChange={text("status")}>
          <option>Active</option>
          <option>Draft</option>
          <option>Completed</option>
        </select>
      </Field>
      <Field label="Therapist notes" full>
        <textarea rows={4} value={d.therapist_notes} onChange={text("therapist_notes")} />
      </Field>
    </FormShell>
  );
}

const NEW_EXERCISE: Exercise = { name: "", sets: 3, reps: 10, notes: "" };

export function TreatmentPlanForm({ patientId, session }: { patientId: string; session: number }) {
  const r = useClinicalRecord<TreatmentPlan>(
    () => api.latestTreatmentPlan(patientId, session),
    (d) => api.saveTreatmentPlan(patientId, { ...d, session_number: session, exercises: d.exercises.filter((x) => x.name.trim()) }),
    { session_number: session, appointment_id: null, content: "", exercises: [], status: "Active" },
  );
  if (r.loading) return <Loading />;
  const d = r.draft;
  const setEx = (i: number, patch: Partial<Exercise>) =>
    r.setDraft({ ...d, exercises: d.exercises.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  return (
    <FormShell title={`Treatment plan · session ${session}`} {...r} onSubmit={r.submit}>
      <Field label="Plan" full>
        <textarea rows={6} value={d.content} onChange={(e) => r.setDraft({ ...d, content: e.target.value })} />
      </Field>
      <div className="field field-full">
        <span className="field-label">Home exercises</span>
        {d.exercises.length === 0 && <small className="muted">No exercises yet.</small>}
        {d.exercises.map((x, i) => (
          <div className="exercise-row" key={i}>
            <input placeholder="Exercise" aria-label="Exercise name" value={x.name} onChange={(e) => setEx(i, { name: e.target.value })} />
            <input type="number" min={0} aria-label="Sets" value={x.sets} onChange={(e) => setEx(i, { sets: Number(e.target.value) })} />
            <span className="muted">×</span>
            <input type="number" min={0} aria-label="Reps" value={x.reps} onChange={(e) => setEx(i, { reps: Number(e.target.value) })} />
            <input placeholder="Notes" aria-label="Exercise notes" value={x.notes} onChange={(e) => setEx(i, { notes: e.target.value })} />
            <button
              type="button"
              className="icon-btn"
              aria-label="Remove exercise"
              onClick={() => r.setDraft({ ...d, exercises: d.exercises.filter((_, j) => j !== i) })}
            >
              ×
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => r.setDraft({ ...d, exercises: [...d.exercises, { ...NEW_EXERCISE }] })}>
          + Add exercise
        </button>
      </div>
      <Field label="Status">
        <select value={d.status} onChange={(e) => r.setDraft({ ...d, status: e.target.value as TreatmentPlan["status"] })}>
          <option>Active</option>
          <option>Draft</option>
          <option>Completed</option>
        </select>
      </Field>
    </FormShell>
  );
}
