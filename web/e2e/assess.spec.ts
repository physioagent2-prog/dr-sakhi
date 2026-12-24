/// <reference lib="dom" />
import { expect, test, type Cookie, type Page } from "@playwright/test";

// The assessment form (sections 2 to 9 of the clinic's paper form and the doctor's own notes), voice notes and the patient's record.
// On the second backend: clinic.spec.ts and scan.spec.ts use up the sign-ins the first one allows.
const APP = "http://127.0.0.1:8001/app/", API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.ASSESS_SHOTS;

test.describe.configure({ timeout: 90_000 });
let signedIn: Cookie[] | null = null;       // one sign-in for the file: the server allows ten in 15 minutes
test.afterEach(async ({ context }) => { const c = await context.cookies(); if (c.length) signedIn = c; });

const shot = async (page: Page, name: string, full = false) => { if (!SHOTS) return; await page.evaluate(() => document.querySelectorAll(".mb-toast").forEach((t) => t.remove())); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, fullPage: full }); };

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (signedIn) await page.context().addCookies(signedIn);
  const signIn = signedIn ? await page.request.post(`${API}/auth/refresh`, { headers: { "X-Requested-With": "drsakhi" } })
    : await page.request.post(`${API}/auth/login`, { data: { email: "demo@example.com", password: "Demo1234" } });
  expect(signIn.ok(), await signIn.text()).toBe(true);
  const headers = { Authorization: `Bearer ${(await signIn.json()).access_token}` };
  const call = async (path: string, method = "GET", data?: object) => {
    const r = await page.request.fetch(API + path, { method, headers, data });
    expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
    return r.json();
  };
  await call("/clinic/profile", "PUT", {
    clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 }, trash_days: 60 });
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["dashboard", "register", "assessment", "treatment-plan", "billing", "admin"], updated_at: new Date().toISOString() } });
  const history = { "Known conditions (check all that apply)": ["Diabetes", "Thyroid", "Asthma/COPD"], "Current medications": "Metformin", "Allergies": "", "Previous injuries or surgeries": "", "Blood group": "B+" };
  const patient = await call("/patients", "POST", { full_name: `Asha ${test.info().project.name} ${Date.now() % 1e6}`, gender: "Female", phone: `9${String(Date.now()).slice(-9)}`, medical_history: JSON.stringify(history) });
  await page.goto(APP);
  await page.waitForSelector("#app-section", { state: "visible" });
  await page.evaluate((id) => (window as any).addAssessmentFor(id), patient.id);
  await expect(page.locator("#as-existing-banner")).toContainText("New assessment");
  const latest = () => call(`/patients/${patient.id}/assessments/latest?session_number=1`);
  const savedHistory = async () => JSON.parse((await call(`/patients/${patient.id}`)).medical_history);
  return { errors, call, patient, latest, savedHistory };
}
const field = (page: Page, key: string) => page.locator(`#as-form [data-f=${key}]`);
const pick = (page: Page, key: string, ...values: string[]) => Promise.all(values.map((v) => page.locator(`[name="as-${key}"][value="${v}"]`).check()));

test("every section of the paper form is on the page, saved, and shown in the patient's record", async ({ page }) => {
  const c = await open(page);
  expect(await page.locator("#assessment-session-select option").allTextContents()).toEqual(expect.arrayContaining(["Assessment", "Session 2", "Session 3"]));
  await page.click("#mode-btn-manual");
  await expect(page.locator("#as-form h4")).toHaveText(["Diagnosis and referral", "Medical history", "Present complaint", "Functional assessment",
    "Posture and observation", "Range of motion (ROM)", "Muscle strength (MMT)", "Special tests and nerves", "Assessment summary", "Reports and notes"]);
  await expect(page.locator("#as-form")).not.toContainText(/treatment plan|modalities/i);
  // Nothing is chosen before the doctor chooses it; what the record already has is there
  await expect(page.locator('[name="as-pain_intensity"]:checked')).toHaveCount(0);
  await expect(page.locator('[name="as-conditions"]:checked')).toHaveCount(3);          // Diabetes, Thyroid disorder, Other
  await expect(page.locator("#as-conditions-other")).toHaveValue("Asthma/COPD");
  await expect(page.locator("#as-medications")).toHaveValue("Metformin");

  await page.fill("#as-diagnosis", "Right knee osteoarthritis");
  await pick(page, "affected_side", "Right");
  await pick(page, "conditions", "Hypertension");
  await page.fill("#as-allergies", "Penicillin");
  await page.fill("#as-blood_pressure", "140/90");
  await page.fill("#as-chief_complaint", "Knee pain on stairs");
  await pick(page, "onset", "Gradual");
  await page.fill("#as-duration", "3 months");
  await field(page, "pain_intensity").locator(".af-score label").nth(5).click();
  await field(page, "pain_worst").locator(".af-score label").nth(8).click();
  await field(page, "pain_worst").locator(".af-score label").nth(8).click();             // a second tap takes the answer back
  await pick(page, "associated_symptoms", "Swelling");
  await page.locator('[name="as-associated_symptoms"][value="None"]').check();
  await expect(page.locator('[name="as-associated_symptoms"]:checked')).toHaveValue("None");   // "None" and a symptom exclude each other
  await pick(page, "gait", "Other"); await page.fill("#as-gait-other", "Uses a stick");
  const knee = page.locator('#as-rom-tbody tr[data-joint="Knee"]');
  await knee.locator(".rom-active").fill("100"); await knee.locator(".rom-pain").selectOption("Mild"); await knee.locator(".rom-limit").fill("Stiff at end");
  await field(page, "rom").locator("[data-af=add-rom]").click();
  await page.locator(".rom-joint-name").fill("Knee flexion, left"); await page.locator(".rom-custom-row .rom-active").fill("120");
  await page.locator(".mmt-muscle").first().fill("Quadriceps"); await page.locator(".mmt-right").first().fill("3+/5");
  await page.fill("#as-problem_list", "Pain on stairs\nUnable to squat");
  await page.fill("#as-reports", "MRI: small meniscus tear");
  await page.fill("#as-doctor_notes", "Review after 2 weeks");
  await page.evaluate(() => { window.scrollTo(0, 0); });
  await shot(page, "1-form", true);
  // Nothing may be wider than the screen
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.locator("#as-form .af-section").evaluateAll((all) => all.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => (s as HTMLElement).dataset.section))).toEqual([]);

  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("Assessment completed", { timeout: 10_000 });
  const a = await c.latest();
  expect(a).toMatchObject({ chief_complaint: "Knee pain on stairs", onset: "Gradual", pain_score: 5, symptoms: "None", entry_mode: "manual", status: "completed" });
  expect(a.range_of_motion).toBe("Knee: active 100, pain mild, limitation Stiff at end; Knee flexion, left: active 120");
  expect(a.extra).toMatchObject({ diagnosis: "Right knee osteoarthritis", affected_side: "Right", duration: "3 months", pain_worst: "", gait: "Other: Uses a stick", blood_pressure: "140/90",
    mmt: [{ muscle: "Quadriceps", left: "", right: "3+/5", grade: "" }], reports: "MRI: small meniscus tear" });
  expect(a.extra.conditions).toBeUndefined();
  // Medical history goes to the patient's record, and answers this form does not ask for stay there
  expect(await c.savedHistory()).toEqual({ "Known conditions (check all that apply)": ["Hypertension", "Diabetes", "Thyroid disorder", "Other: Asthma/COPD"], "Current medications": "Metformin", "Allergies": "Penicillin", "Previous injuries or surgeries": "", "Blood group": "B+" });
  await expect(page.locator("#as-problem_list")).toHaveValue("Pain on stairs\nUnable to squat");   // loaded again as saved
  await expect(knee.locator(".rom-limit")).toHaveValue("Stiff at end");
  await expect(page.locator("#as-gait-other")).toHaveValue("Uses a stick");

  // The patient's record shows it, and can change it there
  await page.evaluate((id) => (window as any).openViewPanel(id), c.patient.id);
  const card = page.locator("#vp-as-1");
  await card.locator(".vp-as-head").click();
  await expect(card).toContainText("Right knee osteoarthritis"); await expect(card).toContainText("Quadriceps"); await expect(card).toContainText("Unable to squat");
  await expect(card).not.toContainText("Pain at its worst");                              // not recorded, so not shown
  await expect(page.locator("#vp-history-conditions")).toContainText("Hypertension");
  await card.scrollIntoViewIfNeeded(); await shot(page, "2-record");
  await card.getByText("Edit here").click();
  await expect(page.locator("#vp-ed1-diagnosis")).toHaveValue("Right knee osteoarthritis");
  await page.fill("#vp-ed1-findings", "Weak quadriceps");
  await page.locator("#vp-ed1-findings").scrollIntoViewIfNeeded(); await shot(page, "3-record-edit");
  await page.click("#vp-ed-save");
  await expect(card).toContainText("Weak quadriceps");
  expect((await c.latest()).extra).toMatchObject({ findings: "Weak quadriceps", diagnosis: "Right knee osteoarthritis" });
  await page.click("#vp-edit-btn");
  await expect(page.locator('[name="vp-conditions"]:checked')).toHaveCount(4);
  await page.locator('[name="vp-conditions"][value="Arthritis"]').check();
  await page.locator("#vp-history-form").scrollIntoViewIfNeeded(); await shot(page, "4-history-edit");
  expect(c.errors).toEqual([]);
});

test("voice notes fill the same sections and never replace what the doctor wrote", async ({ page }) => {
  const c = await open(page);
  await page.click("#mode-btn-manual");
  await page.fill("#as-referred_by", "Dr. A Rao"); await page.fill("#as-chief_complaint", "Knee pain"); await pick(page, "onset", "Sudden"); await pick(page, "pain_types", "Dull");
  await page.route("**/voice-notes?**", (r) => r.fulfill({ status: 201, json: { id: "n1", patient_id: c.patient.id, session_number: 1, created_at: "", transcript: "knee pain three months, gradual, aching, sharp, takes amlodipine",
    clinical_notes: "Duration:\n- 3 months", fields: { referred_by: "Dr. Row", onset: "Gradual", duration: "3 months", pain_types: ["Sharp", "aching"], pain_intensity: 6, medications: "Amlodipine", mmt: [{ muscle: "Quadriceps", left: "", right: "3+", grade: "" }], reports: "<b>MRI</b> normal" } } }));
  await page.click("#mode-btn-audio");
  await expect(page.locator("#pt-panel")).toHaveClass(/open/);
  await page.setInputFiles("#pt-audio-file", { name: "visit.m4a", mimeType: "audio/mp4", buffer: Buffer.from("x".repeat(3000)) });
  await expect(page.locator("#pt-filled")).toContainText("Filled in the form: Medications, Duration, Pain type, Pain intensity now, Muscle strength, Reports and scans (MRI, X-ray).");
  await expect(page.locator("#pt-filled")).toContainText("Kept as you had it: Referred by (doctor), Onset");
  await expect(page.locator("#pt-notes")).toHaveValue(/CLINICAL NOTES[\s\S]*FULL TRANSCRIPT/);
  await page.waitForTimeout(500); await page.locator("#pt-filled").scrollIntoViewIfNeeded(); await shot(page, "5-voice");
  await page.click("#pt-filled button");
  await expect(page.locator("#pt-panel")).not.toHaveClass(/open/);
  await expect(page.locator('[name="as-onset"]:checked')).toHaveValue("Sudden");
  await expect(page.locator("#as-pain_types-other")).toHaveValue("aching");
  await expect(page.locator("#as-medications")).toHaveValue("Metformin\nAmlodipine");
  await page.fill("#as-findings", "Checked by hand");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("audio script", { timeout: 10_000 });
  const a = await c.latest();
  expect(a).toMatchObject({ entry_mode: "voice", chief_complaint: "Knee pain", onset: "Sudden", pain_score: 6, pain_types: ["Sharp", "Dull", "Other: aching"] });
  expect(a.extra).toMatchObject({ duration: "3 months", findings: "Checked by hand", reports: "<b>MRI</b> normal" });
  expect(a.transcript).toContain("FULL TRANSCRIPT");
  expect((await c.savedHistory())["Current medications"]).toBe("Metformin\nAmlodipine");
  expect(c.errors).toEqual([]);
});
