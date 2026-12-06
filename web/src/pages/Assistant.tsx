import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import { Alert, PageHeader } from "../components/ui";
import { useApi } from "../hooks";

interface Msg {
  role: "user" | "assistant";
  text: string;
}

export default function Assistant() {
  const health = useApi(api.health);
  const patients = useApi(api.patients);
  const [patientId, setPatientId] = useState("");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setMessages((m) => [...m, { role: "user", text }]);
    setInput("");
    setBusy(true);
    setError("");
    try {
      const { reply } = await api.chat(text, patientId);
      setMessages((m) => [...m, { role: "assistant", text: reply }]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const enabled = health.data?.ai_enabled;

  return (
    <>
      <PageHeader title="AI assistant" subtitle="Ask clinical questions, optionally with a patient's records as context." />
      {health.data && !enabled && (
        <Alert kind="info">
          The AI assistant is turned off. It uses Amazon Bedrock, which is charged per request, so it stays off until you
          set <code>AI_ENABLED=true</code> and <code>BEDROCK_MODEL_ID</code> in the backend settings.
        </Alert>
      )}
      <section className="card chat">
        <div className="chat-toolbar">
          <select value={patientId} onChange={(e) => setPatientId(e.target.value)} aria-label="Patient context">
            <option value="">No patient context</option>
            {(patients.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </div>
        <div className="chat-log">
          {messages.length === 0 && <p className="muted center">Try: "Suggest a home exercise plan for chronic low back pain."</p>}
          {messages.map((m, i) => (
            <div key={i} className={`bubble bubble-${m.role}`}>
              {m.text}
            </div>
          ))}
          {busy && <div className="bubble bubble-assistant muted">Thinking…</div>}
          <div ref={endRef} />
        </div>
        <Alert>{error}</Alert>
        <form className="chat-input" onSubmit={send}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a question" disabled={!enabled || busy} aria-label="Message" />
          <button className="btn btn-primary" disabled={!enabled || busy || !input.trim()}>
            Send
          </button>
        </form>
      </section>
    </>
  );
}
