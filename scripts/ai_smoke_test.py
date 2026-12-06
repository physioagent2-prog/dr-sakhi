"""Live smoke test of AI treatment planning on the TEST server (never prod).

Makes a throwaway test account with a fictional patient, then: generate plan (1 AI call), approve,
Session 01 chat (1 call), record Session 01 outcome, generate Session 02 (1 call), PDF.
About 3-4 model calls in total (a few US cents at most). Usage: python scripts/ai_smoke_test.py <base-url>
Servers using Cognito need an existing verified test login: set SMOKE_EMAIL and SMOKE_PASSWORD.
Honours SSL_CERT_FILE for corporate/antivirus TLS inspection.
"""
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request

BASE = sys.argv[1].rstrip("/")
if "test" not in BASE and "127.0.0.1" not in BASE and "v6qir35r66hufrqd37psuno7vq0zxqqz" not in BASE:
    sys.exit("Refusing: this script is for the test server only.")
CTX = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE") or None)
H = {"Content-Type": "application/json"}


def call(method, path, body=None, raw=False, timeout=200):
    req = urllib.request.Request(BASE + path, method=method, headers=H,
                                 data=json.dumps(body).encode() if body is not None else None)
    t = time.time()
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=timeout) as r:
            data = r.read()
            return r.status, (data if raw else json.loads(data or b"null")), round(time.time() - t, 1)
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(txt), round(time.time() - t, 1)
        except ValueError:
            return e.code, txt, round(time.time() - t, 1)


def step(name, res, ok=(200, 201)):
    code, body, secs = res
    print(f"[{'OK ' if code in ok else 'ERR'}] {name}: HTTP {code} in {secs}s")
    if code not in ok:
        print("      ", json.dumps(body)[:800])
    return body if code in ok else None


email = os.environ.get("SMOKE_EMAIL", "")
if email:
    b = step("sign in test account", call("POST", "/api/auth/login",
             {"email": email, "password": os.environ["SMOKE_PASSWORD"]}))
else:
    email = f"aismoke{int(time.time())}@{os.environ.get('SMOKE_DOMAIN', 'example.com')}"
    b = step("signup throwaway account", call("POST", "/api/auth/signup",
             {"email": email, "password": "Smoke@12345", "full_name": "Dr Smoke Test"}))
if not b:
    sys.exit(1)
H["Authorization"] = "Bearer " + b["access_token"]
step("clinic profile", call("PUT", "/api/clinic/profile", {
    "clinic": {"name": "Smoke Test Physio", "type": "Physiotherapy clinic", "address": "1 Test St", "city": "Pune",
               "phone": "+91 90000 00000", "working_days": ["Mon", "Tue"], "opening_time": "09:00",
               "closing_time": "18:00"},
    "services": {"selected": ["Orthopaedic"]}, "infrastructure": {"treatment_rooms": 2},
    "equipment": [{"name": "Resistance bands", "quantity": 4}, {"name": "Exercise bike", "quantity": 1},
                  {"name": "Parallel bars", "quantity": 1}],
    "staff_counts": {"physiotherapists": 2}, "capacity": {"session_duration_mins": 45}}))
p = step("fictional patient", call("POST", "/api/patients", {
    "full_name": "Test Patient", "date_of_birth": "1972-03-10", "gender": "Female",
    "medical_history": "Type 2 diabetes, controlled"}))
pid = p["id"]
step("completed assessment", call("PUT", f"/api/patients/{pid}/assessments", {
    "session_number": 1, "chief_complaint": "Right knee pain on stairs and squatting", "pain_score": 5,
    "onset": "3 months, gradual", "range_of_motion": "Knee flexion 110 deg, extension full",
    "functional_limitations": "Stairs, getting up from floor", "special_tests": "Patellar grind positive",
    "status": "completed"}))
plan = step("open plan", call("POST", f"/api/treatment/patients/{pid}/plans", {"assessment_session": 1}))
B = f"/api/treatment/patients/{pid}/plans/{plan['id']}"

g = step("GENERATE PLAN (AI)", call("POST", B + "/generate", {"acknowledge_flags": True}))
if not g:
    sys.exit(1)
plan = g["plan"]
c = plan["content"]
print("      model usage:", json.dumps(g.get("usage")))
print("      exercises:", [e["name"] + (" [FLAGS: " + "; ".join(e.get("flags") or []) + "]" if e.get("flags") else "")
                         for e in c["exercises"]])
print("      phases:", [ph["name"] for ph in c.get("phases", [])])
print("      issues:", g.get("issues"))
s1 = step("session 01", call("GET", B + "/sessions/1"))["session"]
print("      S01 minutes:", s1["content"]["total_minutes"], "blocks sum:", sum(x["minutes"] for x in s1["content"]["blocks"]))

r = call("POST", B + "/approve", {"version": plan["version"]})
if r[0] == 422:
    print("      approval refused (expected if AI picked unavailable kit):", json.dumps(r[1])[:400])
    for e in c["exercises"]:
        if e.get("flags"):
            e["review"] = "rejected"
    plan = step("reject flagged exercises", call("PUT", B, {"version": plan["version"], "content": c}))["plan"]
    r = call("POST", B + "/approve", {"version": plan["version"]})
plan = step("approve plan", r)["plan"]

ch = step("SESSION 01 CHAT (AI)", call("POST", B + "/sessions/1/chat",
          {"message": "Patient is anxious about pain. Can we reduce the intensity of the first exercise?"}))
if ch:
    a = ch["messages"][-1]
    print("      reply:", a.get("text", a.get("content", ""))[:300])
    print("      proposal:", a.get("proposal_status"), a.get("proposal_summary", ""))
    if a.get("proposal_status") == "pending":
        step("approve chat proposal", call("POST", B + f"/sessions/1/chat/{a['id']}/decision", {"decision": "approve"}))
s1 = step("session 01 reload", call("GET", B + "/sessions/1"))["session"]
step("record session 01 outcome", call("PUT", B + "/sessions/1/progress", {
    "version": s1["version"], "completed": True,
    "progress": {"completed_exercise_ids": [e["id"] for e in s1["content"]["exercises"]], "pain_before": 5,
                 "pain_after": 3, "objectives_met": "yes", "patient_feedback": "Felt easier"}}))
step("create session 02", call("POST", B + "/sessions", {}))
s2 = step("GENERATE SESSION 02 (AI)", call("POST", B + "/sessions/2/generate", {}))
if s2:
    print("      previous decision:", s2["previous"]["baseline_decision"], "| AI recommendation:",
          s2["session"]["content"].get("recommendation"))
    print("      S02 changes:", [(e["name"], e.get("session_change")) for e in s2["session"]["content"]["exercises"]])
code, pdf, secs = call("POST", B + "/pdf", raw=True)
print(f"[{'OK ' if code == 200 else 'ERR'}] PDF: HTTP {code}, {len(pdf) if code == 200 else 0} bytes")
u = step("usage", call("GET", "/api/treatment/usage"))
print("      ", json.dumps(u))
print("Throwaway account:", email)
