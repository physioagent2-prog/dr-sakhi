import type {
  Appointment,
  AppointmentInput,
  Assessment,
  DashboardStats,
  Health,
  Patient,
  PatientInput,
  PatientProfile,
  SessionPlan,
  TokenResponse,
  TreatmentPlan,
  User,
} from "./types";

// Empty means "same origin": Vite proxies /api in dev, and the backend serves the built app in production.
const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// The access token (15 minutes) is kept in memory only. The sign-in itself is an HttpOnly refresh cookie
// that the page can't read; refreshSession() swaps it for a new access token (and the server rotates it).
let accessToken: string | null = null;
export const tokenStore = {
  get: () => accessToken,
  set: (t: string) => {
    accessToken = t;
  },
  clear: () => {
    accessToken = null;
  },
};

let refreshing: Promise<TokenResponse> | null = null;
export function refreshSession(): Promise<TokenResponse> {
  if (!refreshing) {
    refreshing = (async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await fetch(`${BASE}/api/auth/refresh`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-Requested-With": "drsakhi" },
        });
        const data = await res.json().catch(() => null);
        if (res.ok) {
          tokenStore.set((data as TokenResponse).access_token);
          return data as TokenResponse;
        }
        if ((data as { detail?: { code?: string } } | null)?.detail?.code === "refresh_race") {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }
        throw new ApiError(res.status, errorMessage(data, res.status));
      }
      throw new ApiError(401, "Your session has expired. Please log in again.");
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

export async function endSession(): Promise<void> {
  const headers: Record<string, string> = { "X-Requested-With": "drsakhi" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  await fetch(`${BASE}/api/auth/logout`, { method: "POST", credentials: "same-origin", headers }).catch(() => undefined);
  tokenStore.clear();
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

function errorMessage(body: unknown, status: number): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  // Sign-in errors come as {code, message} with a friendly message (backend/app/error_messages.py).
  if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") {
    return (detail as { message: string }).message;
  }
  if (Array.isArray(detail)) {
    // FastAPI validation errors: [{loc: [...], msg: "..."}]
    return detail
      .map((d: { loc?: (string | number)[]; msg?: string }) => {
        const field = d.loc?.filter((p) => p !== "body").join(".");
        return field ? `${field.replace(/_/g, " ")}: ${d.msg}` : d.msg;
      })
      .join("; ");
  }
  return status >= 500 ? "Server error. Please try again." : `Request failed (${status})`;
}

async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const headers: Record<string, string> = {};
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server. Is the backend running on port 8000?");
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) {
      const code = (data as { detail?: { code?: string } } | null)?.detail?.code;
      if (code === "token_expired" && !retried) {
        try {
          await refreshSession();
          return request<T>(method, path, body, true);
        } catch {
          /* fall through: signed out */
        }
      }
      onUnauthorized();
    }
    throw new ApiError(res.status, errorMessage(data, res.status));
  }
  return data as T;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== "");
  return entries.length ? "?" + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString() : "";
};

type ClinicalInput<T> = Omit<T, "id" | "patient_id" | "created_at" | "updated_at">;

export const api = {
  health: () => request<Health>("GET", "/health"),

  login: (email: string, password: string) => request<TokenResponse>("POST", "/auth/login", { email, password }),
  signup: (body: { email: string; password: string; full_name: string; phone: string }) =>
    request<TokenResponse>("POST", "/auth/signup", body),
  me: () => request<User>("GET", "/auth/me"),
  updateMe: (body: Partial<Pick<User, "full_name" | "phone">>) => request<User>("PATCH", "/auth/me", body),
  changePassword: (current_password: string, new_password: string) =>
    request<void>("POST", "/auth/change-password", { current_password, new_password }),

  dashboard: () => request<DashboardStats>("GET", "/dashboard/stats"),

  patients: () => request<Patient[]>("GET", "/patients"),
  patient: (id: string) => request<Patient>("GET", `/patients/${id}`),
  patientProfile: (id: string) => request<PatientProfile>("GET", `/patients/${id}/profile`),
  createPatient: (body: PatientInput) => request<Patient>("POST", "/patients", body),
  updatePatient: (id: string, body: Partial<PatientInput>) => request<Patient>("PATCH", `/patients/${id}`, body),

  appointments: (date_from?: string, date_to?: string) =>
    request<Appointment[]>("GET", `/appointments${qs({ date_from, date_to })}`),
  trash: () => request<Appointment[]>("GET", "/appointments/trash"),
  bookAppointment: (body: AppointmentInput) => request<Appointment>("POST", "/appointments", body),
  updateAppointment: (id: string, body: Partial<Omit<Appointment, "id">>) =>
    request<Appointment>("PATCH", `/appointments/${id}`, body),
  cancelAppointment: (id: string) => request<Appointment>("DELETE", `/appointments/${id}`),
  restoreAppointment: (id: string) => request<Appointment>("POST", `/appointments/${id}/restore`),

  latestAssessment: (pid: string, session?: number) =>
    request<Assessment | null>("GET", `/patients/${pid}/assessments/latest${qs({ session_number: session })}`),
  saveAssessment: (pid: string, body: ClinicalInput<Assessment>) =>
    request<Assessment>("PUT", `/patients/${pid}/assessments`, body),
  latestSessionPlan: (pid: string, session?: number) =>
    request<SessionPlan | null>("GET", `/patients/${pid}/session-plans/latest${qs({ session_number: session })}`),
  saveSessionPlan: (pid: string, body: ClinicalInput<SessionPlan>) =>
    request<SessionPlan>("PUT", `/patients/${pid}/session-plans`, body),
  latestTreatmentPlan: (pid: string, session?: number) =>
    request<TreatmentPlan | null>("GET", `/patients/${pid}/treatment-plans/latest${qs({ session_number: session })}`),
  saveTreatmentPlan: (pid: string, body: ClinicalInput<TreatmentPlan>) =>
    request<TreatmentPlan>("PUT", `/patients/${pid}/treatment-plans`, body),

  chat: (message: string, patient_id?: string) =>
    request<{ reply: string }>("POST", "/ai/chat", { message, patient_id: patient_id || null }),
};
