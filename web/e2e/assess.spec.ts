/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession } from "./session";

// The assessment form (sections 2 to 9 of the clinic's paper form and the doctor's own notes), voice notes and the patient's record.
const APP = "http://127.0.0.1:8001/app/", API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.ASSESS_SHOTS;

test.describe.configure({ timeout: 90_000 });
const signIn = demoSession(API);

const shot = async (page: Page, name: string, full = false) => { if (!SHOTS) return; await page.evaluate(() => document.querySelectorAll(".mb-toast").forEach((t) => t.remove())); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, fullPage: full }); };

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const headers = await signIn(page);
  const call = async (path: string, method = "GET", data?: object) => {
    const r = await page.request.fetch(API + path, { method, headers, data });
    expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
    return r.json();
  };
  await call("/clinic/profile", "PUT", {
    clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 }, trash_days: 60 });
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", "register", "assessment", "treatment-plan", "billing", "admin"], updated_at: new Date().toISOString() } });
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
  await expect(page.locator("#assessment label[for=assessment-patient-search]")).toContainText("Select patient");
  await expect(page.locator("[data-tour=as-picker] select, [data-tour=as-picker] .as-chip")).toHaveCount(0);          // one assessment per patient: no session to choose
  await page.click("#mode-btn-manual");
  await expect(page.locator("#as-form h4")).toHaveText(["Diagnosis", "Medical history", "Present complaint", "Functional assessment",
    "Posture and observation", "Range of motion (ROM)", "Muscle strength (MMT)", "Special tests and nerves", "Assessment summary", "Reports", "Extra details"]);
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

test("recordings are added to one box; Proceed only reminds, and everything is organised behind it", async ({ page }) => {
  const c = await open(page);
  const said = ["Knee pain three months, gradual, aching. Takes amlodipine. It is worse on the stairs and better after rest.", "Reflexes are normal. <b>MRI</b> normal."];
  const first = { chief_complaint: "Right knee pain", onset: "Gradual", duration: "3 months", pain_types: ["Sharp", "aching"], medications: "Amlodipine", rom: [{ joint: "Knee", active: "100", passive: "", pain: "Mild", limitation: "" }] };
  let n = 0; const sorted: string[] = []; let answer: object = first;
  await page.route("**/voice-notes?**", (r) => { const i = n++; expect(r.request().url()).toContain("sort=false"); return r.fulfill({ status: 201, json: { id: `n${i}`, patient_id: c.patient.id, session_number: 1, created_at: "", transcript: said[i], clinical_notes: "", fields: {} } }); });
  await page.route("**/voice-notes/organise", (r) => { sorted.push(r.request().postDataJSON().text); return r.fulfill({ json: { fields: answer } }); });
  const record = () => page.setInputFiles("#pt-audio-file", { name: "visit.m4a", mimeType: "audio/mp4", buffer: Buffer.from("x".repeat(3000)) });
  const box = page.locator("#an-text"), missing = page.locator("#an-missing"), proceed = page.getByRole("button", { name: "Proceed" });

  await page.click("#mode-btn-audio");
  await expect(page.locator("#an-voice-title")).toHaveText("Tap to record");
  await expect(page.locator("#as-form")).toBeHidden(); await expect(page.locator("#as-save")).toBeHidden();
  await proceed.click();                                                                 // an empty box: nothing happens
  await expect(missing).toBeHidden();
  await shot(page, "5-voice-start");
  await record(); await expect(box).toHaveValue(said[0]);
  expect(sorted).toEqual([]);
  await proceed.click();
  await expect(missing).toContainText("A few more details about the patient"); await expect(missing).not.toContainText("Referred by");
  await expect(missing.locator("li").first()).toHaveText("Diagnosis");
  await expect(missing.locator("li", { hasText: "Present complaint" })).toHaveText(/^Present complaintPain intensity now, What makes it worse, What makes it better, Associated symptoms$/);
  await expect(missing.locator("li", { hasText: "Medical history" })).toHaveText(/^Medical historyAllergies, Previous injuries or surgeries$/);     // diabetes is already in the record
  await expect(missing).toContainText("Reflexes"); await expect(missing).not.toContainText("Range of motion");
  await page.waitForTimeout(600); await shot(page, "6-voice-reminder", true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Back to the box: the next recording is added below, and all of it is organised together
  await missing.getByRole("button", { name: "Add more" }).click();
  await expect(missing).toBeHidden();
  await record(); await expect(box).toHaveValue(said.join("\n"));
  await box.press("Control+End"); await box.pressSequentially(" Lives alone.");
  answer = { ...first, reflexes: "Normal", reports: "<b>MRI</b> normal", doctor_notes: "Lives alone" };
  await proceed.click();
  await expect(missing).toBeVisible(); await expect(missing).not.toContainText("Reflexes");
  const all = said.join("\n") + " Lives alone.";
  expect(sorted).toEqual([said[0], all]);
  await missing.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#as-existing-banner")).toContainText("from a recording", { timeout: 10_000 });
  expect(sorted).toHaveLength(2);                                                         // not asked twice for the same words
  const a = await c.latest();
  expect(a).toMatchObject({ entry_mode: "voice", status: "completed", chief_complaint: "", pain_score: null, onset: "", transcript: all });   // the form was not filled
  expect(a.extra.note).toMatchObject({ source: "voice", rows: { chief_complaint: "Right knee pain", pain_types: "Sharp, aching", rom: "Knee: active 100, pain mild", reflexes: "Normal", doctor_notes: "Lives alone" } });
  expect((await c.savedHistory())["Current medications"]).toBe("Metformin");
  await expect(box).toHaveValue(all); await expect(missing).toBeHidden();                 // opens as it was
  await expect(page.locator("#as-generate-plan")).toBeVisible();
  await expect(page.locator("#as-generate-plan")).toContainText("Start treatment plan");

  // The form is there for typing, and is empty
  await page.click("#mode-btn-manual");
  await expect(page.locator("#as-note")).toBeHidden(); await expect(page.locator("#as-save")).toBeVisible(); await expect(proceed).toBeHidden();
  await expect(page.locator("#as-duration")).toHaveValue("");
  await page.click("#mode-btn-audio");

  // Words that can't be sorted now are safe, and continuing still works
  answer = {};
  await box.fill(all + " Just words.");
  await proceed.click();
  await expect(missing).toContainText("Your words are safe");
  await missing.getByRole("button", { name: "Continue" }).click();
  await expect.poll(async () => (await c.latest()).transcript).toBe(all + " Just words.");
  expect((await c.latest()).extra.note).toBeNull();
  answer = first;                                                                         // saved without tapping Proceed: organised all the same
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => (window as any).saveAssessment());
  expect((await c.latest()).extra.note.rows.onset).toBe("Gradual");

  await page.evaluate((id) => (window as any).openViewPanel(id), c.patient.id);
  const card = page.locator("#vp-as-1");
  await expect(card.locator(".vp-as-head")).toContainText("Right knee pain");
  await card.locator(".vp-as-head").click();
  await expect(card).toContainText("Knee: active 100, pain mild"); await expect(card).toContainText("Everything that was said");
  await card.scrollIntoViewIfNeeded(); await shot(page, "8-voice-record");
  expect(c.errors).toEqual([]);
});

test("the microphone: stop shows the words, and nothing can be saved or switched while it runs", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { const x = new AudioContext(), o = x.createOscillator(), d = x.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };
  });
  const c = await open(page);
  await page.route("**/voice-notes?**", (r) => r.fulfill({ status: 201, json: { id: "n", patient_id: c.patient.id, session_number: 1, created_at: "", transcript: "Limps", clinical_notes: "", fields: {} } }));
  await page.click("#mode-btn-audio");
  await page.click("#inline-record-btn");
  await expect(page.locator("#an-voice-title")).toHaveText("Tap to stop");
  await expect(page.locator("#inline-record-timer")).toHaveText("00:01");
  await shot(page, "9-recording");
  await expect(page.locator("#assessment-patient-search")).toBeDisabled();
  expect(await page.evaluate(() => (window as any).saveAssessment())).toBe(false);
  await page.click("#mode-btn-manual");
  await expect(page.locator("#as-note")).toBeVisible();
  await page.click("#inline-record-btn");
  await expect(page.locator("#an-text")).toHaveValue("Limps");
  await expect(page.locator("#assessment-patient-search")).toBeEnabled();

  // One word is not an assessment: 100 characters before Proceed or Save, but a draft can always be saved
  const box = page.locator("#an-text"), count = page.locator("#an-count"), proceed = page.getByRole("button", { name: "Proceed" });
  const save = (status?: string) => page.evaluate((s) => (window as any).saveAssessment(s), status);
  let sorted = 0;
  await page.route("**/voice-notes/organise", (r) => { sorted++; return r.fulfill({ json: { fields: { chief_complaint: "Limps" } } }); });
  await expect(count).toHaveText("5 of 100 characters");
  await proceed.click();
  await expect(page.getByText("95 more characters needed").first()).toBeVisible();
  await shot(page, "10-too-short");
  await expect(page.locator("#an-missing")).toBeHidden(); expect(await save()).toBe(false); expect(sorted).toBe(0);
  await box.fill("Limps" + " ".repeat(120)); await expect(count).toHaveText("5 of 100 characters");      // spaces are not words
  await box.fill("Limps");
  expect(await save("draft")).toBe(true);
  await expect(box).toHaveValue("Limps"); expect(await save()).toBe(false);                               // still too short to finish
  await box.fill("x".repeat(99)); expect(await save()).toBe(false);
  await box.fill("x".repeat(100)); await expect(count).toHaveText("100 characters");
  await proceed.click(); await expect(page.locator("#an-missing")).toBeVisible(); await shot(page, "11-enough");
  expect(await save()).toBe(true); expect((await c.latest()).status).toBe("completed");
  expect(c.errors).toEqual([]);
});

test("one assessment per patient; earlier ones made at later sessions stay easy to open", async ({ page }) => {
  const c = await open(page);
  const save = (n: number, chief_complaint: string) => c.call(`/patients/${c.patient.id}/assessments`, "PUT", { session_number: n, chief_complaint, status: "completed", entry_mode: "manual", extra: { chief_complaint } });
  const complaint = page.locator("#as-chief_complaint"), chips = page.locator("#as-session-chips .as-chip");
  const record = async () => { await page.evaluate((id) => (window as any).openViewPanel(id), c.patient.id); await expect(page.locator("#vp-as-1")).toBeVisible(); };
  await save(1, "First visit pain");
  await page.evaluate((id) => (window as any).addAssessmentFor(id), c.patient.id);
  await expect(complaint).toHaveValue("First visit pain");
  await expect(chips).toHaveCount(0);
  await record(); await expect(page.locator("#vp-add-assessment-btn")).toBeHidden();       // it has one already

  await save(3, "Older record from session 3");
  await page.evaluate((id) => (window as any).addAssessmentFor(id), c.patient.id);
  await expect(complaint).toHaveValue("Older record from session 3");
  await expect(chips).toHaveText(["Assessment · Done", "Session 3 · Done"]);
  await chips.first().click();
  await expect(complaint).toHaveValue("First visit pain");
  await complaint.fill("First visit pain, better"); await page.evaluate(() => (window as any).saveAssessment());
  await expect.poll(async () => (await c.latest()).chief_complaint).toBe("First visit pain, better");
  expect((await c.call(`/patients/${c.patient.id}/assessments`)).map((a: any) => a.chief_complaint).sort()).toEqual(["First visit pain, better", "Older record from session 3"]);
  expect(c.errors).toEqual([]);
});
