// k6 load smoke test (free, open source: https://k6.io/docs/get-started/installation/)
//   k6 run -e BASE_URL=http://localhost:8000 tests/load/smoke.js
// Uses the local demo login, so run the backend with SEED_DEMO_DATA=true.
import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  vus: 5,
  duration: "30s",
  thresholds: { http_req_failed: ["rate<0.01"], http_req_duration: ["p(95)<800"] },
};

const BASE = __ENV.BASE_URL || "http://localhost:8000";

export function setup() {
  const res = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email: "demo@example.com", password: "Demo1234" }), {
    headers: { "Content-Type": "application/json" },
  });
  return { token: res.json("access_token") };
}

export default function ({ token }) {
  const params = { headers: { Authorization: `Bearer ${token}` } };
  check(http.get(`${BASE}/api/dashboard/stats`, params), { "dashboard 200": (r) => r.status === 200 });
  check(http.get(`${BASE}/api/patients`, params), { "patients 200": (r) => r.status === 200 });
  check(http.get(`${BASE}/api/appointments`, params), { "appointments 200": (r) => r.status === 200 });
  sleep(1);
}
