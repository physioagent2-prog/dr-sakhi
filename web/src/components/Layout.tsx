import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth";
import { initials } from "../format";

const NAV = [
  { to: "/", label: "Dashboard", icon: "▦", end: true },
  { to: "/patients", label: "Patients", icon: "☺" },
  { to: "/appointments", label: "Appointments", icon: "◷" },
  { to: "/assistant", label: "AI assistant", icon: "✦" },
  { to: "/trash", label: "Trash", icon: "⌫" },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const clinic = user?.clinic_name || "Your clinic";
  const [open, setOpen] = useState(false);

  return (
    <div className="shell">
      <aside className={`sidebar${open ? " open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">{clinic.slice(0, 1).toUpperCase()}</div>
          <div>
            <div className="brand-name">{clinic}</div>
            <div className="brand-sub">Physio clinic</div>
          </div>
        </div>
        <nav>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className="nav-link" onClick={() => setOpen(false)}>
              <span className="nav-icon" aria-hidden>
                {n.icon}
              </span>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <NavLink to="/account" className="user-chip" onClick={() => setOpen(false)}>
            <span className="avatar">{initials(user?.full_name || "?")}</span>
            <span>
              <strong>{user?.full_name}</strong>
              <small>{user?.role}</small>
            </span>
          </NavLink>
          <button className="btn btn-ghost btn-block" onClick={logout}>
            Sign out
          </button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Open menu">
            ☰
          </button>
          <span className="topbar-title">{clinic}</span>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
