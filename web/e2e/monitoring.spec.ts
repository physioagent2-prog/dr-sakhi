/// <reference lib="dom" />
import { expect, test, type Browser, type Page } from "@playwright/test";
import { demoSession, elsewhere } from "./session";

// Staff access, recovery updates, notifications, patient feedback and monitoring, with the owner and a staff member at the same time.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.TX_SHOTS;

test.describe.configure({ timeout: 60_000 });
test.use({ actionTimeout: 8_000, ...(SHOTS ? { deviceScaleFactor: 2 } : {}) });
const signIn = demoSession(API);
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-mon-${name}.png` }); } };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const DONE = { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", "register", "assessment", "treatment-plan", "billing", "admin"], updated_at: new Date().toISOString() } };

type Call = (path: string, method?: string, data?: object) => Promise<any>;
const caller = (page: Page, headers: Record<string, string>): Call => async (path, method = "GET", data) => {
  const r = await page.request.fetch(API + path, { method, headers, data });
  expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
  return r.status() === 204 ? null : r.json();
};
const watch = (page: Page, errors: string[]) => page.on("pageerror", (e) => errors.push(e.message));
const start = async (page: Page) => { await page.goto(APP); await expect(page.locator("#app-section")).toBeVisible(); await expect(page.locator(".header-info h1")).toHaveText("Move Better Physio"); };

/** A clinic with one staff member of its own, who has an own window. */
async function team(page: Page, browser: Browser, designation: string) {
  const errors: string[] = []; watch(page, errors);
  const call = caller(page, await signIn(page)), tag = `${test.info().project.name}${Date.now() % 1e6}`;
  await call("/clinic/profile", "PUT", {
    clinic: { name: "Move Better Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", phone: "+91 98765 43210", working_days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"] }, infrastructure: { treatment_rooms: 2 }, equipment: [{ name: "Resistance bands", quantity: 4 }], staff_counts: { physiotherapists: 2 }, capacity: { session_duration_mins: 45 } });
  await call("/auth/me", "PATCH", DONE);
  const email = `sara.${tag}@example.com`, name = `Sara ${tag}`;
  await call("/clinic/staff/invites", "POST", { email, full_name: name, designation });
  const window2 = await browser.newContext(test.info().project.use), staff = await window2.newPage(); watch(staff, errors);
  await staff.addLocatorHandler(staff.locator(".bw-hello:not(.bye)"), (hello) => hello.getByRole("button").click());
  const joined = await staff.request.post(`${API}/auth/signup`, { headers: elsewhere(), data: { email, password: "Secret@123", full_name: name } });
  expect(joined.ok(), await joined.text()).toBe(true);
  const me = await joined.json(), theirs = caller(staff, { Authorization: `Bearer ${me.access_token}` });
  await theirs("/auth/me", "PATCH", DONE);
  await theirs("/staff/me", "PUT", { full_name: name, phone: "9800000000", date_of_birth: "1995-02-01", address: "12 Lake Road" });      // or the app opens this page first
  return { errors, call, theirs, tag, name, staff, id: me.user.id as string, close: () => window2.close() };
}

test("one switch of the owner changes one person, at once, in the app and on the server", async ({ page, browser }) => {
  const t = await team(page, browser, "front_desk"), nav = t.staff.locator('#a-nav [data-go="billing"]');
  await start(t.staff);
  await expect(nav).toBeVisible();
  await start(page);
  await page.evaluate(() => (window as any).DSShell.openMenu());
  await page.locator("#a-sheet").getByText("Staff Access").click();
  await page.locator(".sa-row", { hasText: t.name }).click();
  await page.locator(".sa-group", { has: page.locator('[data-id="billing.view"]') }).locator("summary").click();
  await page.locator('[data-act=flip][data-id="billing.view"]').click();
  await shot(page, "1-access");
  await page.locator(".pg-foot [data-act=save]").last().click();
  const sure = page.locator(".pg-ask"); await sure.waitFor({ timeout: 1500 }).then(() => sure.locator(".ds-btn-primary").click(), () => undefined);
  await expect(page.locator(".pg-foot [data-act=save]")).toHaveCount(0);
  // the staff member's open app notices it with its next request, without signing in again
  await t.staff.evaluate(() => (window as any).loadDashboard());
  await expect(nav).toBeHidden();
  const refused = await t.staff.request.get(`${API}/billing/summary`, { headers: { Authorization: (await t.staff.evaluate(async () => `Bearer ${await (window as any).DrSakhiSession.token()}`)) } });
  expect(refused.status()).toBe(403);
  await noSideScroll(page);
  expect(t.errors).toEqual([]);
  await t.close();
});

test("a session is marked, the update reaches the doctor, a question comes back answered, and monitoring counts it", async ({ page, browser }) => {
  const t = await team(page, browser, "physiotherapist");
  const patient = await t.call("/patients", "POST", { full_name: `Asha ${t.tag}`, gender: "Female", date_of_birth: "1970-05-01", phone: "9000000001" });
  await t.call(`/patients/${patient.id}/assessments`, "PUT", { session_number: 1, chief_complaint: "Right knee pain climbing stairs", pain_score: 6, onset: "3 months", range_of_motion: "Knee flexion 110", status: "completed" });
  const at = `/treatment/patients/${patient.id}/plans`, plan = await t.call(at, "POST", { assessment_session: 1 }), url = `${at}/${plan.id}`;
  await t.call(`${url}/generate`, "POST", { acknowledge_flags: true });
  const made = (await t.call(`${url}/show`, "POST", {})).plan;
  await t.call(`${url}/approve`, "POST", { version: made.version });
  const sara = (await t.call("/appointments/options")).members.find((m: any) => m.name === t.name);
  await t.call(`${url}/staff`, "PUT", { staff_id: sara.id });
  // The test clock can't go back, so the session is booked for a later day and marked as done from the plan's own page
  const day = new Date(Date.now() + (test.info().project.name === "mobile" ? 9 : 8) * 864e5).toISOString().slice(0, 10);
  const { appointments } = await t.call(`${url}/appointments`, "POST", { items: [{ session_number: 1, date: day, time: "10:00" }, { session_number: 2, date: day, time: "12:00" }] });
  await t.theirs(`/appointments/${appointments[0].id}`, "PATCH", { status: "Completed" });

  // the staff member writes the update
  const s = t.staff;
  await start(s);
  await s.click("#a-bell"); await s.getByRole("tab", { name: /To write/ }).click();
  await expect(s.locator(".pg").last()).toContainText("All updates are written");   // that session is on a later day
  await s.evaluate((id) => { (window as any).Recovery.write(id); }, appointments[0].id);
  await expect(s.locator(".rc-status")).toBeVisible();
  await s.getByRole("radio", { name: "Condition Worsening" }).click();
  await s.locator('.rc-painrow [data-id="7"]').click();
  await s.fill('[name="comment"]', "Knee is swollen after the stairs");
  await s.fill('[name="concerns"]', "Warm and red since yesterday");
  await shot(s, "2-write"); await noSideScroll(s);
  await s.getByRole("button", { name: "Save update" }).click();
  await expect(s.locator(".rc-status")).toHaveCount(0);

  // the doctor sees it under the bell, asks, and the staff member answers
  await start(page);
  await page.click("#a-bell");
  await page.locator(".nt-row", { hasText: `Condition Worsening: ${patient.full_name}` }).click();
  await expect(page.locator(".rc-head")).toContainText("Condition Worsening");
  await expect(page.locator(".pg").last()).toContainText("Warm and red since yesterday");
  await shot(page, "3-recovery");
  await page.locator(".pg").last().getByRole("button", { name: /^Ask Sara/ }).first().click();
  await page.fill('.pg-ask [name="text"]', "Since which exercise?"); await page.locator(".pg-ask .ds-btn-primary").click();
  await expect(page.locator(".pg-ask")).toHaveCount(0);
  await s.evaluate(() => { (window as any).Page.closeAll(); (window as any).Notices.open("news"); });
  await s.locator(".nt-row", { hasText: "Since which exercise?" }).click();
  await s.locator(".pg").last().getByRole("button", { name: "Reply" }).first().click();
  await s.fill('.pg-ask [name="text"]', "After the step-ups"); await s.locator(".pg-ask .ds-btn-primary").click();
  await expect(s.locator(".pg").last()).toContainText("After the step-ups");

  // monitoring: every tab, the person and the PDF
  await page.evaluate(() => { (window as any).Page.closeAll(); (window as any).Monitoring.open(); });
  await expect(page.locator(".mo-cards").first()).toBeVisible();
  for (const [tab, text] of [["attention", "Warm and red since yesterday"], ["recovery", "Knee is swollen after the stairs"], ["feedback", "Google"], ["staff", t.name]]) {
    await page.locator(`.pg-tabs [data-id=${tab}]`).click();
    await expect(page.locator(".pg").last()).toContainText(text); await noSideScroll(page);
  }
  await page.locator(".mo-person", { hasText: t.name }).click();
  await expect(page.locator(".mo-table").first()).toBeVisible();
  await shot(page, "4-person");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PDF report" }).click()]);
  expect(file.suggestedFilename()).toContain(t.name);
  expect(t.errors).toEqual([]);

  // the patient answers without signing in, once
  const { path } = await t.theirs("/feedback/ask", "POST", { patient_id: patient.id });
  const phone = await browser.newContext(test.info().project.use), p = await phone.newPage();
  await p.goto(new URL(path, APP).href);
  await expect(p.locator("body")).toContainText("Move Better Physio");
  await p.locator('label[for="rating4"]').click();
  await p.fill('[name="comments"]', "Friendly, but a long wait"); await p.getByRole("button", { name: "Send my feedback" }).click();
  await expect(p.locator("body")).toContainText(/Thank you/i);
  await p.goto(new URL(path, APP).href);
  await expect(p.locator('[name="comments"]')).toHaveCount(0);
  await phone.close();
  await page.evaluate(() => { (window as any).Page.closeAll(); (window as any).Notices.open("news"); });
  await expect(page.locator(".nt-row", { hasText: `4 of 5 stars from ${patient.full_name}` })).toBeVisible();
  await t.close();
});
