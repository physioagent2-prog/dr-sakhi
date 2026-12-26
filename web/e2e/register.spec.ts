/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession } from "./session";

// Registering a patient in the clinic app (frontend/, served at /app/) and the dashboard's New patients list.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.REG_SHOTS;

test.describe.configure({ timeout: 90_000 });

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true, style: "#toast-container { display: none }" });
};
const newPhone = () => `9${String(Date.now()).slice(-9)}`;
const yearsAgo = (n: number) => { const d = new Date(); return `${d.getFullYear() - n}-01-01`; };

const signIn = demoSession(API);

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const headers = await signIn(page);
  const call = async (path: string, method = "GET", data?: object) => {
    const r = await page.request.fetch(API + path, { method, headers, data });
    expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
    return r.json();
  };
  const profile = await call("/clinic/profile", "PUT", {
    clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 } });
  expect(profile).toBeTruthy();
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", "register", "assessment", "treatment-plan", "billing", "admin"], updated_at: new Date().toISOString() } });
  await page.goto(APP);
  await page.waitForSelector("#app-section", { state: "visible" });
  await page.locator('#a-nav [data-go="register"]').click();
  await expect(page.locator("#reg-name")).toBeVisible();
  return { errors, call, name: `Meena ${test.info().project.name} ${Date.now() % 1e6}` };
}
const fill = async (page: Page, name: string, phone: string) => {
  await page.fill("#reg-name", name); await page.fill("#reg-dob", yearsAgo(34));
  await page.selectOption("#reg-gender", "Female"); await page.fill("#reg-phone", phone);
};
const row = (page: Page, name: string) => page.locator(".np-row", { hasText: name });
const find = async (call: (p: string) => Promise<any>, name: string) => (await call("/patients")).filter((p: any) => p.full_name === name);

test("required fields, age from the date of birth and a ten-digit number", async ({ page }) => {
  const c = await open(page);
  await expect(page.locator("#register")).not.toContainText("Medical history");
  await page.click("#reg-save");
  for (const f of ["name", "age", "gender", "phone"]) await expect(page.locator(`#reg-${f}-err`)).not.toBeEmpty();
  await shot(page, "1-required");
  await page.fill("#reg-dob", yearsAgo(34));
  await expect(page.locator("#reg-age")).toHaveValue("34");
  await expect(page.locator("#reg-age")).toHaveJSProperty("readOnly", true);
  await page.fill("#reg-dob", "");
  await expect(page.locator("#reg-age")).toHaveValue("");
  await page.fill("#reg-dob", `${new Date().getFullYear() + 1}-01-01`);
  await page.locator("#reg-dob").blur();
  await expect(page.locator("#reg-dob-err")).toContainText("future");
  await page.fill("#reg-phone", "98765"); await page.locator("#reg-phone").blur();
  await expect(page.locator("#reg-phone-err")).toContainText("10 digits");
  await page.fill("#reg-phone", "+91 98765 43210");
  await expect(page.locator("#reg-phone")).toHaveValue("9876543210");
  await expect(page.locator("#reg-phone-err")).toBeEmpty();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(c.errors).toEqual([]);
});

test("save, see them under New patients, then start the assessment", async ({ page }) => {
  const c = await open(page), phone = newPhone();
  await fill(page, c.name, phone);
  await page.fill("#reg-problem", "Knee pain <b>for</b> 2 weeks"); await page.fill("#reg-occupation", "Teacher"); await page.fill("#reg-referred", "Dr. A Rao"); await page.fill("#reg-address", "4 Ring Road, Surat");
  await shot(page, "2-filled");
  await page.click("#reg-save");
  await expect(page.locator("#reg-done-title")).toHaveText(`${c.name} is saved`);
  await shot(page, "3-saved");
  await page.click("#reg-again");
  await expect(page.locator("#reg-name")).toHaveValue("");

  await page.locator('#a-nav [data-go="dashboard"]').click();
  await expect(row(page, c.name)).toContainText(`34 y · Female · +91 ${phone}`);
  await expect(row(page, c.name)).toContainText("Knee pain <b>for</b> 2 weeks");
  await shot(page, "4-dashboard");
  await row(page, c.name).locator('[data-np="view"]').click();
  await expect(page.locator("#vp-occ")).toHaveText("Teacher");
  await expect(page.locator("#vp-referred")).toHaveText("Dr. A Rao");
  await expect(page.locator("#vp-problem")).toContainText("Knee pain");
  await page.evaluate(() => (window as any).closeViewPanel());

  await row(page, c.name).locator('[data-np="assess"]').click();
  await expect(page.locator("#as-chief_complaint")).toHaveValue("Knee pain <b>for</b> 2 weeks");
  await page.evaluate(() => (window as any).selectAssessmentMode("manual"));
  await expect(page.locator("#as-referred_by")).toHaveCount(0);                        // asked at registration only, and it stays there
  await page.evaluate(() => (window as any).saveAssessment("draft"));
  const [p] = await find(c.call, c.name);
  await expect.poll(async () => (await c.call(`/patients/${p.id}`)).extra.referred_by).toBe("Dr. A Rao");
  expect((await c.call(`/patients/${p.id}/assessments/latest?session_number=1`)).extra.referred_by).toBeUndefined();
  await expect.poll(async () => (await c.call(`/patients/${p.id}/profile`)).appointments.map((a: any) => a.status)).toEqual(["Confirmed"]);
  await page.locator('#a-nav [data-go="dashboard"]').click();
  await expect(row(page, c.name)).toHaveCount(0);
  await expect(page.locator("#appointments-board-list")).toContainText(c.name);
  expect(c.errors).toEqual([]);
});

test("typed age, a shared number, booking right after saving, and editing", async ({ page }) => {
  const c = await open(page), phone = newPhone();
  await fill(page, c.name, phone);
  await page.fill("#reg-dob", ""); await page.fill("#reg-age", "61");
  await page.click("#reg-save");
  await page.click("#reg-again");
  const second = `${c.name} son`;
  await fill(page, second, phone);
  await page.click("#reg-save");
  await expect(page.locator("#reg-dup")).toContainText(c.name);
  await expect(page.locator("#reg-dup")).toContainText("61 y");
  await shot(page, "5-same-number");
  expect(await find(c.call, second)).toHaveLength(0);
  await page.click("#reg-dup [data-anyway]");
  await expect(page.locator("#reg-done-title")).toHaveText(`${second} is saved`);

  await page.click("#reg-book");
  await expect(page.locator("#s-name")).toHaveText(second);
  await expect(page.locator("#status-pill-row .status-pill:visible")).toHaveText([/Scheduled/, /Cancelled/]);
  await expect(page.locator("#sched-session-number")).toBeHidden();
  await expect(page.locator("#status-pill-row .active")).toContainText("Scheduled");
  await page.evaluate(() => (window as any).changeMonth(1));
  await page.locator("#cal-grid .cal-date:not(.disabled):not(.empty)").nth(test.info().project.name === "mobile" ? 11 : 10).click();
  await page.locator("#time-slot-grid .time-pill:not(.booked)").first().click();
  await page.click("#sched-done-btn");
  await expect(page.locator("#toast-container")).toContainText(`Appointment scheduled for ${second}.`);
  await expect(row(page, second)).toHaveCount(0);
  await expect(row(page, c.name)).toHaveCount(1);
  expect((await find(c.call, second)).length).toBe(1);

  await row(page, c.name).locator('[data-np="view"]').click();
  await expect(page.locator("#vp-age")).toHaveText("61");
  await page.click("#vp-edit-btn");
  await expect(page.locator("#vp-edit-occupation")).toHaveValue("");
  await page.fill("#vp-edit-referred", "Dr. B Shah");
  await page.fill("#vp-edit-problem", "Back pain"); await page.locator("#vp-edit-actions .done-btn").click();
  await expect(page.locator("#vp-problem")).toHaveText("Back pain");
  await expect(page.locator("#vp-referred")).toHaveText("Dr. B Shah");
  const [saved] = await find(c.call, c.name);

  const renamed = `${c.name} Patel`, save = page.locator("#vp-edit-actions .done-btn");
  await page.click("#vp-edit-btn");
  await expect(page.locator("#vp-edit-phone")).toHaveValue(phone);
  await expect(page.locator("#vp-edit-form .reg-tel span")).toHaveText("+91");
  const look = (form: string) => page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} .reg-f`)).map((f) => ["label", "input, select, textarea"].map((q) => {
    const e = f.querySelector(q)!, c = getComputedStyle(e);
    return [q === "label" ? e.textContent : e.getAttribute("placeholder"), c.fontSize, c.fontWeight, c.fontFamily, c.color, c.textTransform, c.borderRadius, c.padding, c.minHeight, c.backgroundColor].join("|");
  })), form);
  await page.locator('#vp-edit-dob').fill(yearsAgo(61));  // an age from the date of birth is shaded: give both forms one
  await page.locator('#reg-dob').evaluate((e: HTMLInputElement, v) => { e.value = v; e.dispatchEvent(new Event("input")); }, yearsAgo(61));
  expect(await look("#vp-edit-form")).toEqual(await look("#patient-reg-form"));
  await page.locator('#vp-edit-dob').fill(""); await page.fill("#vp-edit-age", "61");
  await page.fill("#vp-edit-name", " "); await save.click();
  await expect(page.locator("#vp-edit-name-err")).toContainText("full name");
  await page.fill("#vp-edit-name", renamed);
  await page.fill("#vp-edit-phone", "98765"); await save.click();
  await expect(page.locator("#vp-edit-phone-err")).toContainText("10 digits");
  await page.fill("#vp-edit-phone", "9876501234");
  if (SHOTS) await page.locator("#view-panel").screenshot({ path: `${SHOTS}/${test.info().project.name}-6-edit-profile.png`, style: "#toast-container { display: none }" });
  await save.click();
  await expect(page.locator("#vp-name")).toHaveText(renamed);
  await expect(page.locator("#vp-phone")).toHaveText("+91 9876501234");
  await expect(page.locator("#vp-edit-name")).toBeHidden();
  if (SHOTS) await page.locator("#view-panel").screenshot({ path: `${SHOTS}/${test.info().project.name}-7-view.png`, style: "#toast-container { display: none }" });
  const after = await c.call(`/patients/${saved.id}/profile`);
  expect(after.appointments[0].patient_name).toBe(renamed);
  expect(after.patient.extra.age).toBe(61);
  await page.evaluate(() => (window as any).closeViewPanel());
  await expect(row(page, renamed)).toHaveCount(1);
  expect([saved.occupation, saved.address, saved.extra.age, saved.extra.problem]).toEqual(["", "", 61, "Back pain"]);
  expect(c.errors).toEqual([]);
});

test("a slow, older dashboard refresh never brings back a patient who was just booked", async ({ page }) => {
  const c = await open(page);
  await fill(page, c.name, newPhone());
  await page.click("#reg-save");
  await expect(page.locator("#reg-done-title")).toBeVisible();
  await page.locator('#a-nav [data-go="dashboard"]').click();
  await expect(row(page, c.name)).toHaveCount(1);

  // The first refresh reads the appointments before the booking, but its answer arrives last
  let release = () => {}, held = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/appointments", async (route) => {
    if (held || route.request().method() !== "GET") return route.continue();
    held = true;
    const old = await route.fetch();
    await gate;
    await route.fulfill({ response: old });
  });
  await page.evaluate(() => { (window as any).slow = (window as any).loadDashboard(); });
  await expect.poll(() => held).toBe(true);
  const [p] = await find(c.call, c.name);
  const [a] = (await c.call(`/patients/${p.id}/profile`)).appointments;
  await page.waitForTimeout(500);  // the held answer has been read from the server by now
  await c.call(`/appointments/${a.id}`, "PATCH", { date: `${new Date().getFullYear() + 1}-06-15`, time: test.info().project.name === "mobile" ? "09:10" : "09:20", status: "Confirmed" });
  await page.evaluate(() => (window as any).loadDashboard());
  await expect(row(page, c.name)).toHaveCount(0);
  release();
  await page.evaluate(() => (window as any).slow);
  await expect(row(page, c.name)).toHaveCount(0);
  expect(c.errors).toEqual([]);
});

test("the profile circle shows the person's letters, and the clinic keeps its own", async ({ page }) => {
  const { call } = await open(page);
  const me = await call("/auth/me");
  const letters = (name: string) => page.evaluate((n) => (window as any).Page.initials(n), name);
  expect(await letters("Simran")).toBe("S");
  expect(await letters("Dr. Simran Patel")).toBe("SP");
  expect(await letters("Dikshant Pareshkumar Patel")).toBe("DPP");
  expect(await letters("dr simran k. patel shah")).toBe("SKP");             // three at most
  expect(await letters("Drishti Rao")).toBe("DR");                          // a name that starts like the title
  expect(await letters("front.desk@example.com")).toBe("FD");
  await expect(page.locator("#a-avatar")).toHaveText(await letters(me.full_name));
  await page.locator("#a-avatar").click();
  await expect(page.locator("#a-sheet .who .av")).toHaveText(await letters(me.full_name));
  if (process.env.REG_SHOTS) await page.screenshot({ path: `${process.env.REG_SHOTS}/${test.info().project.name}-circle.png` });
  const clinic = (name: string) => page.evaluate((n) => (window as any).ClinicProfile.clinicInitials(n), name);
  expect(await clinic("Move Better Physiotherapy Clinic")).toBe("MBP");     // the mark of a clinic without a logo
  expect(await clinic("Smith's Centre of Rehab & Sports")).toBe("SCR");
});
