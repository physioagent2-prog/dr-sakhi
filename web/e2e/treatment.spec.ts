/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession } from "./session";

// The Treatment Plan page of the clinic app: patient, instructions, assistant, plan, approval, staff, booking, PDFs, dashboard.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.TX_SHOTS;

test.describe.configure({ timeout: 60_000 });
test.use({ actionTimeout: 8_000, ...(SHOTS ? { deviceScaleFactor: 2 } : {}) });
const signIn = demoSession(API);
const shot = async (page: Page, name: string, sel?: string) => {
  if (!SHOTS) return;
  const opts = { path: `${SHOTS}/${test.info().project.name}-${name}.png`, style: `#toast-container${sel ? ", #a-nav, .header" : ""} { display: none !important } * { animation: none !important }` };
  await (sel ? page.locator(sel).screenshot(opts) : page.screenshot(opts));
};
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const long = (day: string) => { const d = new Date(day + "T00:00:00"); return `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "long" })} ${d.getFullYear()}`; };
/** The Monday n weeks from next week on. */
const monday = (n: number) => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7) + 7 * n); return iso(d); };
const after = (day: string, n: number) => { const d = new Date(day + "T00:00:00"); d.setDate(d.getDate() + n); return iso(d); };

async function open(page: Page, assessment: object | null = {}) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const headers = await signIn(page);
  const call = async (path: string, method = "GET", data?: object) => {
    const r = await page.request.fetch(API + path, { method, headers, data });
    expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
    return r.status() === 204 ? null : r.json();
  };
  const tag = `${test.info().project.name} ${Date.now() % 1e6}`;
  await call("/clinic/profile", "PUT", {
    clinic: { name: "Move Better Physiotherapy Clinic", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210",
      working_days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], opening_time: "09:00", closing_time: "19:00", break_start: "13:00", break_end: "14:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [{ name: "Resistance bands", quantity: 4 }], staff_counts: { physiotherapists: 2 },
    staff: [{ name: `Neha ${tag}`, role: "Physiotherapist" }, { name: `Ravi ${tag}`, role: "Front desk" }],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 }, trash_days: 60 });
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", "register", "assessment", "treatment-plan", "billing", "admin"], updated_at: new Date().toISOString() } });
  const name = `Asha ${tag}`;
  const patient = await call("/patients", "POST", { full_name: name, gender: "Female", date_of_birth: "1970-05-01", phone: `9${String(Date.now()).slice(-9)}`, medical_history: "Type 2 diabetes" });
  if (assessment) await call(`/patients/${patient.id}/assessments`, "PUT", { session_number: 1, chief_complaint: "Right knee pain climbing stairs", pain_score: 5, onset: "3 months", range_of_motion: "Knee flexion 110", status: "completed", ...assessment });
  const go = async () => {
    await page.goto(APP);
    await page.waitForSelector("#app-section", { state: "visible" });
    await page.evaluate(() => (window as any).DSShell.go("treatment-plan"));
    await expect(page.locator("#txp-search")).toBeVisible();
  };
  const pick = async () => { await page.fill("#txp-search", name); await page.locator(".txp-pt", { hasText: name }).click(); await expect(page.locator(".txp-ctx h3").first()).toHaveText(name); };
  return { errors, call, name, tag, patient, go, pick, neha: `Neha ${tag}`, ravi: `Ravi ${tag}` };
}
const toast = (page: Page) => page.locator("#toast-container");
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("from choosing a patient to the appointment plan PDF", async ({ page }) => {
  const c = await open(page);
  await c.go();
  // nothing about costs, tokens or limits
  await expect(page.locator("#treatment-plan")).not.toContainText(/\bAI\b|\$|\btokens?\b|\bversions?\b/);
  await shot(page, "1-search");
  await c.pick();
  await expect(page.locator(".txp-ctx")).toContainText("Right knee pain climbing stairs");
  await expect(page.locator(".txp-ctx")).toContainText("Type 2 diabetes");
  expect((await c.call(`/treatment/patients/${c.patient.id}/context`)).plans).toEqual([]);   // choosing a patient makes no plan
  await expect(page.locator("#txp-plan")).toBeEmpty();
  await shot(page, "2-patient");

  // the first message is ready in the chat; instructions, a question back, an answer, Proceed
  await expect(page.locator("#txp-q")).toHaveValue(`Start creating a treatment plan for ${c.name}.`);
  await page.locator("#txp-chat").scrollIntoViewIfNeeded();
  await shot(page, "2-chat-start");
  await page.fill("#txp-instr-text", "Avoid sit to stand");
  await page.click("#txp-submit");
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("is not recorded");
  await expect(page.locator(".txp-proceed button")).toHaveText("Proceed without this");
  await expect(page.locator("#txp-q")).toHaveValue("");
  await page.fill("#txp-q", "She walks with a stick");
  await page.keyboard.press("Enter");
  await expect(page.locator(".txp-msg.user")).toContainText("She walks with a stick");
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("We can start making the treatment plan");
  await page.locator("#txp-chat").scrollIntoViewIfNeeded();
  await shot(page, "3-assistant");
  await page.route("**/generate", async (r) => { await new Promise((f) => setTimeout(f, 1200)); await r.continue(); });
  await page.getByRole("button", { name: "Proceed", exact: true }).click();
  await expect(page.locator("#txp-making h3")).toHaveText("Generating the treatment plan");
  await shot(page, "4-making", "#txp-making");
  await expect(page.locator("#txp-making.done h3")).toHaveText("Treatment plan ready");
  await shot(page, "5-ready", "#txp-making");
  // the chat shows the strategy first; the plan appears after a yes
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("Treatment plan strategy: 4 weeks, 2 sessions per week, 8 sessions in total");
  await expect(page.locator("#txp-editor")).toHaveCount(0);
  await expect(page.locator("#txp-show")).toBeInViewport();
  if (SHOTS) await page.waitForTimeout(700);
  await shot(page, "5-confirm");
  await page.click("#txp-show");
  await expect(page.locator("#txp-editor")).toBeVisible();
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("Let me know if you have any question");
  await expect(page.locator(".txp-quick .txp-chip")).toHaveCount(6);

  // the plan: patient-specific length, instructions kept, no session-wise parts
  await expect(page.locator(".txp-tabs button")).toHaveText(["Strategy", "Phases", "Exercises", "Home programme", "Safety", "Plan History"]);
  await expect(page.locator("#txp-total")).toHaveText("8");
  await expect(page.locator("#treatment-plan")).not.toContainText(/Session 0?1\b|Regenerate|fresh draft|token/i);
  await shot(page, "6-strategy", "#txp-editor");
  const week = page.locator('[data-bind="strategy.duration_weeks"]');
  await week.fill("3");
  await expect(page.locator("#txp-total")).toHaveText("6");
  await week.blur();
  await page.getByRole("tab", { name: "Exercises" }).click();
  await expect(page.locator(".txp-ex")).toHaveCount(2);
  await expect(page.locator("#txp-tab")).not.toContainText("Sit to stand");
  await page.locator(".txp-ex summary").first().click();
  await shot(page, "7-exercises", "#txp-editor");
  await expect(page.locator("#txp-save-state")).toHaveText("Saved");
  for (const [tab, name] of [["Phases", "8-phases"], ["Home programme", "8-home"], ["Safety", "8-safety"]]) { await page.getByRole("tab", { name: tab }).click(); await shot(page, name, "#txp-editor"); }

  // "None" with more words is not missing equipment; a real gap is advice the doctor may overrule (below)
  await page.getByRole("tab", { name: "Exercises" }).click();
  const uses = page.locator('[data-bind="exercises.0.equipment"]');
  await uses.fill("None (use soft ball if putty unavailable)"); await uses.blur();
  await expect(page.locator("#txp-save-state")).toHaveText("Saved");
  await expect(page.locator("#txp-editor .txp-flag")).toHaveCount(0);
  await uses.fill("Therapy putty"); await uses.blur();
  await expect(page.locator("#txp-editor > .txp-flag.amber")).toContainText("Therapy putty");

  // approve with the fee
  await page.click("#txp-approve");
  await expect(page.locator("#txa")).toContainText(c.name);
  await page.fill("#txa-fee", "abc"); await page.click("#txa-ok");
  await expect(page.locator("#txa-msg")).toContainText("as a number");
  await page.fill("#txa-fee", "500");
  await expect(page.locator("#txa-total")).toHaveText("₹3,000");
  await expect(page.locator("#txa")).toContainText("not a payment received");
  await shot(page, "9-approve");
  await page.click("#txa-ok");
  await expect(page.locator("#txa-notes")).toContainText("Please check these exercises");
  await expect(page.locator("#txa-notes")).toContainText("Equipment not available: Therapy putty");
  await expect(page.locator("#txa-msg")).toBeEmpty();
  await expect(page.locator("#txa-ok")).toHaveText("Approve anyway");
  await expect(page.locator("#txp-state")).not.toHaveText("Approved");
  await shot(page, "9-notes");
  // the exercises are one tap away, and coming back asks again
  await page.locator("#txa-notes").getByText("Go to the exercises").click();
  await expect(page.locator("#txa")).toHaveCount(0);
  await expect(page.locator(".txp-ex").first()).toBeVisible();
  await page.click("#txp-approve");
  await page.fill("#txa-fee", "500");
  await page.click("#txa-ok");
  await expect(page.locator("#txa-ok")).toHaveText("Approve anyway");
  await page.click("#txa-ok");
  await expect(page.locator("#txp-state")).toHaveText("Approved");
  await expect(page.locator("#txp-editor > .txp-flag")).toHaveCount(0);

  // staff member: everyone in the clinic, one chosen
  await expect(page.locator(".txs-card")).toContainText([c.neha]);
  await expect(page.locator(".txs-card", { hasText: c.ravi })).toContainText("Front desk");
  await page.locator("#txp-care").scrollIntoViewIfNeeded();
  await shot(page, "10-staff", "#txp-care");
  // Neha has another patient on the second Monday at 10:00
  const other = await c.call("/patients", "POST", { full_name: `Bina ${c.tag}` });
  const neha = (await c.call("/appointments/options")).members.find((m: any) => m.name === c.neha);
  await c.call("/appointments", "POST", { patient_id: other.id, date: monday(1), time: "10:00", staff_id: neha.id, status: "Confirmed", session_type: "Session 1", session_number: 1 });
  await page.locator(".txs-card", { hasText: c.neha }).click();
  await expect(page.locator(".txs-one")).toContainText(c.neha);

  // all six at once: first week, then weekly; the taken Monday moves to the next free time
  await page.getByRole("button", { name: "Schedule 6 appointments" }).click();
  await expect(page.locator("#ps-overlay")).toBeVisible();
  const goTo = async (day: string) => {
    for (let i = 0; i < 3 && !(await page.locator(`#ps-cal [data-day="${day}"]`).count()); i++) {
      const shown = await page.locator("#ps-cal [data-day]").first().getAttribute("data-day");
      await page.locator("#ps-overlay .cal-nav")[day < shown! ? "first" : "last"]().click();
    }
    await page.locator(`#ps-cal [data-day="${day}"]`).click();
  };
  const time = (t: string) => page.locator("#ps-times .time-pill", { hasText: t });
  await goTo(monday(1));
  await expect(time("10:00 AM")).toHaveClass(/booked/);
  await expect(page.locator("#ps-note")).toContainText(`Bina ${c.tag}`);
  await expect(page.locator(`#ps-cal [data-day="${after(monday(1), 6)}"]`)).toHaveClass(/disabled|cal-date/);
  await goTo(monday(0));
  await time("10:00 AM").click();
  await goTo(after(monday(0), 3));
  await time("4:30 PM").click();
  await page.click("#ps-fill");
  await expect(page.locator("#ps-count")).toHaveText("6 of 6 chosen");
  await expect(page.locator(".ps-row")).toHaveCount(6);
  await expect(page.locator(".ps-row").nth(2)).toContainText("Next free time");
  await page.locator(".ps-status").last().click();
  await expect(page.locator(".ps-status").last()).toHaveText("Pending");
  await shot(page, "11-booking");
  await page.click("#ps-book");
  await expect(page.locator("#ps-overlay")).toHaveCount(0);

  // the summary, with the words the doctor asked for
  const rows = page.locator(".txs-row");
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText("Session 1");
  await expect(rows.first()).toContainText(long(monday(0)));
  await expect(rows.first()).toContainText("10:00 AM");
  await expect(rows.first()).toContainText("Scheduled");
  await expect(rows.last()).toContainText("Pending");
  await page.locator("#txp-care").scrollIntoViewIfNeeded();
  await shot(page, "12-summary", "#txp-care");
  await noSideScroll(page);

  // one session: another time, then cancelled, then a new time
  await rows.nth(1).click();
  await expect(page.locator("#sched-header-title")).toHaveText("Reschedule appointment");
  await expect(page.locator("#sched-staff option:checked")).toContainText(c.neha);
  await expect(page.locator("#status-pill-row .status-pill:visible")).toHaveText([/Scheduled/, /Pending/, /Completed/, /Missed/, /Cancelled/]);
  await page.locator("#time-slot-grid .time-pill", { hasText: "5:00 PM" }).click();
  await shot(page, "13-reschedule");
  await page.click("#sched-done-btn");
  await expect(rows.nth(1)).toContainText("5:00 PM");
  await rows.nth(2).click();
  await page.locator("#status-pill-row [data-status=Cancelled]").click();
  await page.click("#sched-done-btn");
  await expect(rows.nth(2)).toContainText("Cancelled");
  await expect(page.getByRole("button", { name: "Schedule 1 more" })).toBeVisible();

  // PDF
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Generate Appointment Plan PDF" }).click()]);
  expect(file.suggestedFilename()).toBe(`Appointment plan - ${c.name}.pdf`);
  if (SHOTS) await file.saveAs(`${SHOTS}/appointment-plan.pdf`);

  // the dashboard has the same numbers, and its changes come back here
  await page.evaluate(() => (window as any).DSShell.go("dashboard"));
  const board = page.locator(".pb-row", { hasText: c.name });
  await expect(board).toContainText("3 weeks · 2 a week · 6 sessions");
  await expect(board).toContainText(c.neha);
  await expect(board).toContainText("4 coming"); await expect(board).toContainText("1 pending"); await expect(board).toContainText("1 cancelled");
  await expect(page.locator(".np-row", { hasText: c.name })).toHaveCount(0);
  await board.scrollIntoViewIfNeeded();
  await shot(page, "14-dashboard");
  await page.evaluate((d) => (window as any).setBoardFilterDate(d), monday(0));
  const onBoard = page.locator("#appointments-board-list .a-row", { hasText: c.name });
  await expect(onBoard).toContainText(c.neha);
  await onBoard.getByText("Reschedule").click();
  await page.locator("#status-pill-row [data-status=Completed]").click();
  await page.click("#sched-done-btn");
  await expect(board).toContainText("1 done");
  await board.click();
  await expect(rows.first()).toContainText("Completed");
  await noSideScroll(page);
  expect(c.errors).toEqual([]);
});

test("a change of an approved plan needs a new approval, and Plan History keeps both", async ({ page }) => {
  const c = await open(page);
  await c.go(); await c.pick();
  // no instructions submitted: Send, answer, and "we can start" makes the plan; what was only typed still counts
  await page.fill("#txp-instr-text", "Avoid bridging");
  await page.locator("#txp-chat").getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".txp-msg.user")).toContainText(c.name);
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("is not recorded");
  await page.fill("#txp-q", "No medicines"); await page.keyboard.press("Enter");
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("We can start making the treatment plan");
  await expect(page.locator(".txp-proceed button")).toBeInViewport();
  if (SHOTS) await page.waitForTimeout(700);
  await shot(page, "3-chat-ready");
  await page.fill("#txp-q", "chalo sharu karo"); await page.keyboard.press("Enter");
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("4 weeks, 2 sessions per week", { timeout: 15_000 });
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await expect(page.locator("#txp-q")).toBeFocused();
  await page.fill("#txp-q", "Make it 5 weeks and 3 sessions per week"); await page.keyboard.press("Enter");
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("5 weeks, 3 sessions per week, 15 sessions in total", { timeout: 15_000 });
  await expect(page.locator("#txp-editor")).toHaveCount(0);
  if (SHOTS) await page.waitForTimeout(700);
  await shot(page, "5-changed");
  await page.fill("#txp-q", "haan"); await page.keyboard.press("Enter");
  await expect(page.locator("#txp-editor")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Exercises" }).click();
  await expect(page.locator("#txp-tab")).not.toContainText("Bridging");
  await page.getByRole("tab", { name: "Strategy" }).click();
  await page.click("#txp-approve"); await page.click("#txa-ok");
  await expect(page.locator("#txp-state")).toHaveText("Approved");
  await expect(page.locator("#txp-approve")).toBeHidden();

  // a suggestion of the assistant changes nothing until the doctor applies it
  await page.fill("#txp-q", "Can we reduce the intensity?"); await page.keyboard.press("Enter");
  const change = page.locator(".txp-prop");
  await expect(change).toContainText("Sit to stand: 1 set");
  await expect(page.locator("#txp-state")).toHaveText("Approved");
  await shot(page, "15-suggestion", "#txp-chat");
  await change.getByText("Apply").click();
  await expect(change).toContainText("Applied");
  await expect(page.locator("#txp-state")).toHaveText("Changed since approval");
  await page.getByRole("tab", { name: "Plan History" }).click();
  const hist = page.locator(".txp-hrow");
  await expect(hist).toHaveCount(4);           // with the first one, which was changed in the chat
  await expect(hist.nth(1)).toContainText("Approved");
  await expect(page.locator("#txp-tab")).not.toContainText(/version|\bAI\b/i);
  await shot(page, "16-history", "#txp-editor");
  await hist.nth(1).getByText("View").click();
  await expect(page.locator("#txp-modal")).toContainText("Sit to stand: 2 sets");
  await page.locator("#txp-modal").getByText("Close").click();
  await hist.nth(1).getByText("Use this plan").click();
  await expect(toast(page)).toContainText("back as a draft");

  // new instructions: the assistant offers to make the plan again, with one button
  await page.fill("#txp-instr-text", "Avoid sit to stand"); await page.click("#txp-submit");
  await expect(page.locator(".txp-msg.assistant").last()).toContainText("make the plan again");
  await page.getByRole("button", { name: "Proceed", exact: true }).click();
  await expect(page.locator("#txp-making")).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole("tab", { name: "Exercises" }).click();
  await expect(page.locator("#txp-tab")).not.toContainText("Sit to stand");
  // what was typed is kept when the page is left at once
  await page.getByRole("tab", { name: "Strategy" }).click();
  await page.locator('[data-bind="doctor_notes"]').fill("Walk ten minutes a day");
  await page.getByText("Change patient").click();
  await expect(page.locator(".txp-pt", { hasText: c.name })).toContainText("Draft");
  await c.pick();
  await expect(page.locator('[data-bind="doctor_notes"]')).toHaveValue("Walk ten minutes a day");
  expect(c.errors).toEqual([]);
});

test("voice, red flags and a patient without an assessment", async ({ page }) => {
  let c = await open(page, null);
  await c.go(); await c.pick();
  await expect(page.locator("#txp-instr")).toContainText("Complete the assessment first");
  await expect(page.locator("#txp-chat")).toBeEmpty();

  c = await open(page, { symptoms: "New saddle numbness and bladder retention" });
  await page.addInitScript(() => {     // a microphone with a plain tone; the server's answer is given below
    (navigator as any).mediaDevices.getUserMedia = async () => { const x = new AudioContext(), o = x.createOscillator(), d = x.createMediaStreamDestination(); o.connect(d); o.start(); return d.stream; };
  });
  await page.route("**/voice-notes?**", (r) => r.fulfill({ status: 201, json: { id: "n1", patient_id: c.patient.id, session_number: 1, created_at: "", transcript: "Prefers home exercises", clinical_notes: "", fields: {} } }));
  await c.go(); await c.pick();
  await page.fill("#txp-instr-text", "Avoid squats");
  await page.click("#txp-instr-mic");
  await expect(page.locator("#txp-instr-mic")).toContainText("Stop");
  await page.waitForTimeout(1300);
  await page.click("#txp-instr-mic");
  await expect(page.locator("#txp-instr-text")).toHaveValue("Avoid squats\nPrefers home exercises");
  await page.click("#txp-submit");
  await expect(page.locator(".txp-proceed")).toBeVisible();
  await page.locator(".txp-proceed button").click();
  await expect(toast(page)).toContainText("reviewed the red flags");
  await expect(page.locator("#txp-editor")).toHaveCount(0);
  await page.check("#txp-ack");
  await page.locator(".txp-proceed button").click();
  await page.click("#txp-show");
  await expect(page.locator("#txp-editor")).toBeVisible();
  expect(c.errors).toEqual([]);
});

test("earlier messages of the Treatment Assistant: the bar on the right, a drag, and back to the newest one", async ({ page }) => {
  const c = await open(page);
  const at = `/treatment/patients/${c.patient.id}/plans`, plan = await c.call(at, "POST", { assessment_session: 1 }), url = `${at}/${plan.id}`;
  for (let i = 1; i <= 7; i++) await c.call(`${url}/chat`, "POST", { message: `Message number ${i}: she had some pain after the last session and rested for a day, then walked again.` });
  await c.go(); await c.pick();
  const box = page.locator("#txp-msgs"), rail = page.locator("#txp-rail"), thumb = rail.locator("i"), latest = page.locator("#txp-latest"), first = page.locator(".txp-msg").first();
  const top = () => box.evaluate((b) => Math.round(b.scrollTop)), end = () => box.evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop));
  await page.locator("#txp-chat").scrollIntoViewIfNeeded();
  await expect(rail).toBeVisible(); await expect(latest).toBeHidden();
  await expect.poll(end).toBeLessThanOrEqual(1);                                    // it opens at the newest message
  await page.locator(".txp-chat-in").scrollIntoViewIfNeeded();
  const t = (await thumb.boundingBox())!, r = (await rail.boundingBox())!, b = (await box.boundingBox())!;
  expect(t.y + t.height).toBeGreaterThan(r.y + r.height - 3); expect(r.x + r.width).toBeLessThanOrEqual(b.x + b.width + 1);
  await page.mouse.move(t.x + 4, t.y + t.height / 2); await page.mouse.down(); await page.mouse.move(t.x + 4, r.y - 40, { steps: 6 }); await page.mouse.up();
  expect(await top()).toBe(0); await expect(first).toContainText("Message number 1"); await expect(latest).toBeVisible();
  await shot(page, "chat-scroll");
  // writing an answer does not take the doctor away from what they are reading; sending it does
  await page.fill("#txp-q", "Is that enough?"); expect(await top()).toBe(0);
  await page.mouse.click(r.x + r.width - 10, r.y + r.height / 2); expect(await top()).toBeGreaterThan(100);      // a tap on the bar
  await box.evaluate((x) => { x.scrollTop = 0; });
  await latest.click(); await expect.poll(end).toBeLessThanOrEqual(3); await expect(latest).toBeHidden();
  await box.evaluate((x) => { x.scrollTop = 0; });
  await page.keyboard.press("Tab"); await page.locator("#txp-q").press("Enter");
  await expect(page.locator(".txp-msg.user").last()).toContainText("Is that enough?"); await expect.poll(end).toBeLessThanOrEqual(1);
  await noSideScroll(page);
  expect(c.errors).toEqual([]);
});
