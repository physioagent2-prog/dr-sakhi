import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <section className="auth-brand">
        <img className="brand-mark-lg" src="/favicon.svg" alt="Dr. Sakhi" />
        <h2>Better clinic management. More time for patient care.</h2>
        <p>Patients, appointments, assessments and treatment plans in one place.</p>
      </section>
      <section className="auth-panel">
        <div className="auth-card">{children}</div>
      </section>
    </div>
  );
}
