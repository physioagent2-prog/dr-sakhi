/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession } from "./session";

// Scheduling, cancelling and restoring in the clinic app (frontend/, served at /app/).
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.SCHED_SHOTS;

test.describe.configure({ timeout: 90_000 });

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, style: "#toast-container { display: none }" });
};
const inDays = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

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
  await call("/clinic/profile", "PUT", {
    clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 }, trash_days: 60 });
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", "register", "assessment", "treatment-plan", "billing", "admin"], updated_at: new Date().toISOString() } });
  const name = `Asha ${test.info().project.name} ${Date.now() % 1e6}`;
  const patient = await call("/patients", "POST", { full_name: name, gender: "Female", phone: `9${String(Date.now()).slice(-9)}` });
  const book = (data: object) => call("/appointments", "POST", { patient_id: patient.id, ...data });
  const appts = async () => (await call(`/patients/${patient.id}/profile`)).appointments;
  const go = async () => { await page.goto(APP); await page.waitForSelector("#app-section", { state: "visible" }); };
  return { errors, call, name, patient, book, appts, go };
}
const row = (page: Page, name: string) => page.locator(".np-row", { hasText: name });
const onBoard = (page: Page, name: string) => page.locator("#appointments-board-list .a-row", { hasText: name });
const pills = (page: Page) => page.locator("#status-pill-row .status-pill:visible");
const pickTime = async (page: Page) => {
  await page.evaluate(() => (window as any).changeMonth(1));
  await page.locator("#cal-grid .cal-date:not(.disabled):not(.empty)").nth(test.info().project.name === "mobile" ? 16 : 15).click();
  await page.locator("#time-slot-grid .time-pill:not(.booked)").first().click();
};
const toast = (page: Page) => page.locator("#toast-container");

test("the first appointment is the assessment: Scheduled or Cancelled, no session to choose", async ({ page }) => {
  const c = await open(page);
  await c.book({ session_type: "Initial Assessment" });
  await c.go();
  await expect(page.locator(".b-mini-stats .m-stat-lbl")).toHaveText(["Total", "Scheduled", "Pending", "Completed"]);
  await row(page, c.name).locator('[data-np="schedule"]').click();
  await expect(page.locator("#sched-header-title")).toHaveText("Schedule appointment");
  await expect(pills(page)).toHaveText([/Scheduled/, /Cancelled/]);
  await expect(page.locator("#status-pill-row .active")).toContainText("Scheduled");
  await expect(page.locator("#sched-done-btn")).toBeDisabled();
  const session = page.locator("#sched-session-number");
  await expect(session).toBeHidden();
  await expect(page.locator("#sched-overlay .sched-section-title:visible")).toHaveText(["1. Staff member", "2. Select Date", "3. Select Time", "4. Set Status"]);
  await pickTime(page);
  await expect(page.locator("#s-session")).toHaveText("Assessment");
  await expect(page.locator("#s-staff-row")).toBeHidden();      // nobody chosen yet
  // The picked day stands out from the free days around it
  const colour = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor);
  await expect.poll(async () => (await colour("#cal-grid .cal-date.active")) !== (await colour("#cal-grid .cal-date.available:not(.active)"))).toBe(true);
  await shot(page, "1-schedule-top");
  await page.locator("#sched-summary").scrollIntoViewIfNeeded();
  await shot(page, "2-schedule");
  await page.click("#sched-done-btn");
  await expect(toast(page)).toContainText(`Appointment scheduled for ${c.name}.`);
  await expect(row(page, c.name)).toHaveCount(0);
  const [a] = await c.appts();
  expect([a.status, a.session_type, a.session_number]).toEqual(["Confirmed", "Initial Assessment", 1]);

  // An appointment that is already booked can still get another session and be Pending; the record uses the same words
  await page.evaluate((d) => (window as any).setBoardFilterDate(d), a.date);
  await expect(onBoard(page, c.name)).toContainText("Assessment");
  await expect(onBoard(page, c.name).locator(".a-badge")).toHaveText("Scheduled");
  await onBoard(page, c.name).getByText("Reschedule").click();
  await expect(pills(page)).toHaveText([/Scheduled/, /Pending/, /Completed/, /Missed/, /Cancelled/]);
  await expect(session.locator("option:checked")).toHaveText("Assessment");
  expect((await session.locator("option").allTextContents()).slice(0, 4)).toEqual(["Assessment", "Session 1", "Session 2", "Session 3"]);
  await session.selectOption({ label: "Session 1" });
  await page.click("#sched-done-btn");
  await expect(onBoard(page, c.name)).toContainText("Session 1");
  await onBoard(page, c.name).getByText("Reschedule").click();
  await session.selectOption({ label: "Assessment" });
  await page.click("#sched-done-btn");
  await expect(onBoard(page, c.name)).toContainText("Assessment");
  await onBoard(page, c.name).getByText("View").click();
  await expect(page.locator("#vp-history-list")).toContainText("Assessment");
  await expect(page.locator("#vp-history-list")).toContainText("Scheduled");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(c.errors).toEqual([]);
});

test("a pending appointment is on its day until it is confirmed; one whose day has passed waits under New patients", async ({ page }) => {
  const c = await open(page), date = inDays(40), time = test.info().project.name === "mobile" ? "14:30" : "15:30";
  const a = await c.book({ date, time, session_type: "Session 3", session_number: 3 });
  await c.go();
  await expect(row(page, c.name)).toHaveCount(0);
  await page.evaluate((d) => (window as any).setBoardFilterDate(d), date);
  await expect(onBoard(page, c.name).locator(".a-badge")).toHaveText("Pending");
  await expect(page.locator("#ms-pending")).toHaveText("1");
  await onBoard(page, c.name).getByText("Reschedule").click();
  await expect(page.locator("#s-datetime")).toContainText(String(Number(date.slice(8))));
  await expect(page.locator("#time-slot-grid .selected")).toHaveCount(1);
  await expect(page.locator("#sched-session-number option:checked")).toHaveText("Session 3");
  await expect(page.locator("#status-pill-row .active")).toContainText("Pending");
  await page.locator("#status-pill-row [data-status=Confirmed]").click();
  await page.click("#sched-done-btn");
  await expect(onBoard(page, c.name).locator(".a-badge")).toHaveText("Scheduled");

  await c.call(`/appointments/${a.id}`, "PATCH", { date: inDays(-4), time, status: "Pending" });      // not a day that billing.spec.ts books on
  await page.evaluate(() => (window as any).loadDashboard());
  await expect(row(page, c.name)).toContainText("Waiting for Session 3");
  expect(c.errors).toEqual([]);
});

test("cancelling a patient's only appointment warns first, and restore brings both back", async ({ page }) => {
  const c = await open(page), date = inDays(41), time = test.info().project.name === "mobile" ? "09:30" : "10:30";
  await c.book({ date, time, status: "Confirmed", session_type: "Assessment" });
  await c.go();
  await page.evaluate((d) => (window as any).setBoardFilterDate(d), date);
  const cancel = async () => {
    await onBoard(page, c.name).getByText("Reschedule").click();
    await page.locator("#status-pill-row [data-status=Cancelled]").click();
    await expect(page.locator("#status-hint")).toContainText("restore it for 2 months");
    await page.click("#sched-done-btn");
  };
  const warning = page.locator("#cancel-warning");
  await cancel();
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(c.name);
  const lastDay = new Date(Date.now() + 60 * 86_400_000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  await expect(page.locator("#cancel-warning-date")).toHaveText(lastDay);
  await shot(page, "3-warning");
  await warning.getByText("Keep appointment").click();
  await expect(warning).toBeHidden();
  expect((await c.appts())[0].status).toBe("Confirmed");
  await page.click("#sched-done-btn");
  await warning.getByRole("button", { name: "Cancel appointment" }).click();
  await expect(toast(page)).toContainText(`restore it from Trash until ${lastDay}`);
  await expect(onBoard(page, c.name)).toHaveCount(0);

  await page.click("#trash-fab");
  const item = page.locator(".trash-list-item", { hasText: c.name });
  await expect(page.locator("#trash-panel")).toContainText("Restore within 2 months");
  await expect(item).toContainText("Assessment");
  await page.waitForTimeout(400);  // the drawer slides in
  await shot(page, "4-trash");
  await item.getByText("Restore").click();
  await expect(toast(page)).toContainText("Restored and scheduled for");
  await page.evaluate(() => (window as any).closeTrashDrawer());
  await expect(onBoard(page, c.name).locator(".a-badge")).toHaveText("Scheduled");

  // With another appointment there is nothing to warn about
  await c.book({ date: inDays(42), time, status: "Confirmed", session_type: "Session 1" });
  await cancel();
  await expect(onBoard(page, c.name)).toHaveCount(0);
  expect((await c.call("/patients")).some((p: any) => p.id === c.patient.id)).toBe(true);
  expect(c.errors).toEqual([]);
});

test("restoring when the old time is taken: a new time, or no time", async ({ page }) => {
  const c = await open(page), date = inDays(43), time = test.info().project.name === "mobile" ? "11:00" : "11:30";
  const first = await c.book({ date, time, status: "Confirmed", session_type: "Session 2", session_number: 2 });
  await c.call(`/appointments/${first.id}`, "DELETE");
  const other = await c.call("/patients", "POST", { full_name: `Ravi ${Date.now() % 1e6}`, gender: "Male" });
  await c.call("/appointments", "POST", { patient_id: other.id, date, time, status: "Confirmed" });
  await c.go();
  const restore = async () => {
    await page.click("#trash-fab");
    await page.locator(".trash-list-item", { hasText: c.name }).getByText("Restore").click();
    await expect(page.locator("#sched-header-title")).toHaveText("Restore: pick a new time");
  };
  await restore();
  await expect(pills(page)).toHaveText([/Scheduled/, /Pending/, /Restore without a time/]);
  await shot(page, "5-restore");
  await page.getByRole("button", { name: "Back", exact: true }).click();  // changed their mind: it stays in the trash
  expect((await c.call(`/appointments/${first.id}`)).status).toBe("Cancelled");
  await restore();
  await page.getByText("Restore without a time", { exact: true }).click();
  await page.click("#sched-done-btn");
  await expect(row(page, c.name)).toContainText("Waiting for Session 2");
  await page.evaluate(() => (window as any).closeTrashDrawer());

  // The next scheduling is a normal one again
  await row(page, c.name).locator('[data-np="schedule"]').click();
  await expect(pills(page)).toHaveText([/Scheduled/, /Pending/, /Cancelled/]);
  await pickTime(page);
  await page.click("#sched-done-btn");
  await expect(row(page, c.name)).toHaveCount(0);
  await c.call(`/appointments/${first.id}`, "PATCH", { date: inDays(44), time });
  await c.call(`/appointments/${first.id}`, "DELETE");
  await c.call("/appointments", "POST", { patient_id: other.id, date: inDays(44), time, status: "Confirmed" });
  await page.evaluate(() => (window as any).loadDashboard());
  await restore();
  await pickTime(page);
  await page.locator("#sched-session-number").selectOption({ label: "Session 3" });
  await page.click("#sched-done-btn");
  await expect(toast(page)).toContainText("is restored and scheduled for");
  const a = await c.call(`/appointments/${first.id}`);
  expect([a.status, a.session_type, a.session_number]).toEqual(["Confirmed", "Session 3", 3]);
  expect(c.errors).toEqual([]);
});

test("the clinic chooses how long cancelled appointments are kept", async ({ page }) => {
  const c = await open(page);
  await c.go();
  await page.evaluate(() => (window as any).ClinicProfile.openProfile());
  const section = page.locator(".cp-card", { hasText: "Cancelled appointments" });
  await expect(section).toContainText("2 months");
  await section.getByText("Edit").click();
  const choice = page.locator("#cp-trash_days");
  expect(await choice.locator("option").allTextContents()).toEqual(["7 days", "15 days", "1 month", "2 months", "3 months", "6 months"]);
  await expect(choice.locator("option:checked")).toHaveText("2 months");
  await choice.scrollIntoViewIfNeeded();
  await shot(page, "6-clinic-details");
  await choice.selectOption({ label: "1 month" });
  await page.locator("[data-act=save]").click();
  await expect.poll(async () => (await c.call("/clinic/profile")).trash_days).toBe(30);
  await expect(page.locator("#trash-panel")).toContainText("Restore within 1 month;");
  await page.evaluate(() => (window as any).DSHelp.open("dashboard"));
  await expect(page.locator("#ds-help .ds-guide[open]")).toContainText("holds cancelled items for 1 month");
  await page.reload();
  await page.waitForSelector("#app-section", { state: "visible" });
  await expect(page.locator("#trash-panel")).toContainText("Restore within 1 month;");
  expect(c.errors).toEqual([]);
});
