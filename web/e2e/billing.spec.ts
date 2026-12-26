/// <reference lib="dom" />
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { demoSession } from "./session";
import fs from "node:fs";

// Billing in the clinic app (frontend/, served by the backend at /app/), from completed sessions to a paid invoice.
// The amounts are made up for the test. Everything is the real app and API; only DynamoDB and SES are in memory.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.BILL_SHOTS;

test.describe.configure({ timeout: 120_000 });

const daysAgo = (n: number) => new Date(Date.now() + 5.5 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true, style: "#toast-container { display: none }" });
};

const signIn = demoSession(API);

/** The demo clinic with billing not set up yet, and a new patient with two completed sessions and one still booked. */
async function clinic(page: Page, request: APIRequestContext) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const headers = await signIn(page);
  const post = async (path: string, data: object, method = "POST") => {
    const r = await request.fetch(API + path, { method, headers, ...(method === "GET" ? {} : { data }) });
    expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
    return r.json();
  };
  await post("/clinic/profile", {
    clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic", "Home visit"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 } }, "PUT");
  await post("/auth/me", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "billing"], updated_at: new Date().toISOString() } }, "PATCH");
  const settings = async (more: object) => post("/billing/settings", { ...(await post("/billing/settings", {}, "GET")).settings, gst_mode: "not_set", gstin: "", due_days: 0, ...more }, "PUT");
  await settings({});
  for (const s of await post("/billing/services", {}, "GET")) if (s.active) await post(`/billing/services/${s.id}`, { ...s, active: false }, "PUT");
  const name = `Asha ${test.info().project.name} ${Date.now() % 1e6}`;
  const patient = await post("/patients", { full_name: name, gender: "Female", phone: "+91 90000 00000", address: "4 Ring Road, Surat" });
  // A time of day nobody else has: two patients can't be booked at the same moment.
  const minute = Math.floor(Date.now() / 1000) % 600, time = `${String(8 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  for (const [n, days, done] of [[1, 6, true], [2, 3, true], [3, 1, false]] as const) {
    const a = await post("/appointments", { patient_id: patient.id, date: daysAgo(days), time, session_number: n, session_type: "Follow-up", status: "Confirmed" });
    if (done) await post(`/appointments/${a.id}`, { status: "Completed" }, "PATCH");
  }
  await page.goto(APP);
  await page.waitForSelector("#app-section", { state: "visible" });
  return { errors, patient, name, post, settings };
}
const act = (page: Page, name: string, within = "#billing") => page.locator(`${within} [data-act="${name}"]`).first();
const tab = (page: Page, name: string) => page.locator(`.bil-tabs [data-v="${name}"]`).click();
const nav = (page: Page) => page.locator('#a-nav [data-go="billing"]').click();
async function addPrice(page: Page, name: string, rate: string, kind: string, tax: string, sac: string, bp = "") {
  await page.locator('#billing [data-act="service"]:not([data-id]):not([data-name])').click();
  await page.fill("#sv-name", name); await page.fill("#sv-rate", rate); await page.selectOption("#sv-kind", kind);
  await page.fill("#sv-sac", sac); await page.selectOption("#sv-tax", tax);
  if (bp) await page.fill("#sv-bp", bp);
  await page.click("#bil-ok");
  await expect(page.locator(".bil-item:not(.off)", { hasText: name })).toBeVisible();
}
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("sessions to a paid GST invoice: prices, review, generate, email, payments, PDF", async ({ page, request }) => {
  const c = await clinic(page, request);
  const before = (await c.post("/billing/summary", {}, "GET")).received_today_paise;
  await nav(page);
  await expect(page.locator("#billing")).toContainText("Set up billing first");

  // Settings: nothing about GST is assumed
  await tab(page, "settings");
  await expect(page.locator("input[name=st-mode]:checked")).toHaveCount(0);
  await page.check('input[value="registered"]');
  await page.fill("#st-gstin", "24AAACC1206D1ZX");
  await act(page, "save-settings").click();
  await expect(page.locator(".ds-toast.error")).toContainText("valid 15-character GSTIN");
  await page.fill("#st-gstin", "24AAACC1206D1ZM");
  await page.fill("#st-upi", "sakhi@bank"); await page.fill("#st-due", "7"); await page.fill("#st-sign", "Dr Kavya Rao");
  await page.fill("#st-terms", "Please pay within 7 days.");
  await act(page, "save-settings").click();
  await expect(page.locator(".ds-toast", { hasText: "settings saved" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open clinic details" })).toBeVisible();   // the logo is changed there (brand.spec.ts)
  await shot(page, "1-settings");

  // Prices
  await tab(page, "services");
  await addPrice(page, "Physiotherapy session", "700", "service", "exempt", "999314");
  await addPrice(page, "Wellness massage", "1000", "service", "taxable", "999723", "5");
  await addPrice(page, "Home visit", "300", "charge", "exempt", "999314");
  await shot(page, "2-prices");

  // Draft from the patient panel, with the two completed sessions
  await page.evaluate((id) => (window as any).openViewPanel(id), c.patient.id);
  await page.locator("#view-panel").getByRole("button", { name: "Create invoice" }).click();
  await expect(page.locator("#ed-sessions input[type=checkbox]")).toHaveCount(3);
  await page.selectOption("#ed-price", { label: "Physiotherapy session (₹700.00)" });
  await act(page, "all-sessions").click();
  await expect(page.locator(".bil-line")).toHaveCount(2);
  await page.selectOption("#ed-add", { label: "Home visit (₹300.00)" });
  await page.selectOption("#ed-add", { label: "Wellness massage (₹1,000.00)" });
  await page.selectOption("#ed-dt", "percent"); await page.fill("#ed-dv", "10"); await page.fill("#ed-dr", "Package");
  // 2700 less 10% = 2430, GST 5% on 900 = 45
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹2,475.00");
  await expect(page.locator("#ed-sum")).toContainText("CGST");
  await page.locator('[data-l="2"][data-k="rate"]').fill("3o0");
  await expect(page.locator("#ed-sum")).toContainText("Item 3: enter the rate in rupees.");
  await page.locator('[data-l="2"][data-k="rate"]').fill("300");
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹2,475.00");
  expect(await wide(page)).toBeLessThanOrEqual(0);
  await shot(page, "3-editor");

  // Review, then generate. Nothing was numbered or sent before this.
  await act(page, "review").click();
  await expect(page.locator("#billing")).toContainText("Not numbered yet");
  await expect(page.locator(".bil-totals .final b")).toHaveText("₹2,475.00");
  await shot(page, "4-review");
  await act(page, "issue").click();
  await expect(page.locator("#billing h2").first()).toHaveText(/^INV\/\d\d-\d\d\/\d{4}$/);
  await expect(page.locator(".bil-big b")).toHaveText("₹2,475.00");

  // Email: no address on the record yet; adding it here saves it. This SES has no verified sender, so it must say it failed.
  await act(page, "email").click();
  await page.fill("#em-to", "not-an-address"); await page.click("#bil-ok");
  await expect(page.locator("#bil-err")).toContainText("valid email");
  await page.fill("#em-to", "asha@patient.example"); await page.click("#bil-ok");
  await expect(page.locator(".bil-item", { hasText: "asha@patient.example" }).first()).toContainText("Amazon SES did not accept this email");
  await expect(page.locator("#billing .ds-pill", { hasText: "Failed" })).toBeVisible();

  // Part payment, a look-alike payment that must be confirmed, then the rest
  await act(page, "pay").click();
  await page.fill("#py-amount", "1000"); await page.selectOption("#py-method", "upi"); await page.fill("#py-ref", `UTR ${Date.now()}`);
  await shot(page, "5-payment");
  await page.locator("#bil-ok").dblclick();   // a double tap records one payment
  await expect(page.locator(".bil-big b")).toHaveText("₹1,475.00");
  await expect(page.locator("#billing .ds-pill", { hasText: "Partially paid" })).toBeVisible();
  await act(page, "pay").click();
  await page.fill("#py-amount", "9999"); await page.click("#bil-ok");
  await expect(page.locator("#bil-err")).toContainText("The balance is ₹1,475.00");
  await page.fill("#py-amount", "500"); await page.click("#bil-ok");
  await expect(page.locator(".bil-big b")).toHaveText("₹975.00");
  await act(page, "pay").click();
  await page.fill("#py-amount", "500"); await page.click("#bil-ok");
  await expect(page.locator("#bil-err")).toContainText("already recorded");
  await page.fill("#py-amount", "975"); await page.click("#bil-ok");
  await expect(page.locator(".bil-sticky .ds-pill")).toHaveText("Paid");
  await expect(act(page, "pay")).toHaveCount(0);
  await shot(page, "6-invoice");

  const [file] = await Promise.all([page.waitForEvent("download"), act(page, "pdf", ".bil-side").click()]);
  expect(file.suggestedFilename()).toMatch(/^Invoice - INV-\d\d-\d\d-\d{4} - Asha \w+ \d+\.pdf$/);
  const saved = SHOTS ? `${SHOTS}/invoice.pdf` : await file.path();
  if (SHOTS) await file.saveAs(saved);
  expect(fs.readFileSync(saved).subarray(0, 5).toString()).toBe("%PDF-");

  // The list, the totals and the sessions all agree
  await act(page, "home").click();
  await expect(page.locator(".bil-card").first()).toContainText(c.name);
  await expect(page.locator(".bil-kpi").first()).toContainText(`₹${((before + 247500) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`);
  await page.fill("#bil-q", "nobody");
  await expect(page.locator("#bil-list")).toContainText("No invoices match");
  await page.fill("#bil-q", c.name);
  await expect(page.locator(".bil-card")).toHaveCount(1);
  await shot(page, "7-list");
  await tab(page, "payments");
  await expect(page.locator(".bil-list .bil-item", { hasText: c.name })).toHaveCount(3);
  await act(page, "new").click();
  await page.fill("#bil-pq", c.name); await page.locator(".bil-pick").click();
  await expect(page.locator("#ed-sessions")).toContainText("2 sessions are already on an invoice.");
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(c.errors).toEqual([]);
});

test("a clinic without GST: free charge, cancel with a credit note, corrected copy", async ({ page, request }) => {
  const c = await clinic(page, request);
  await c.settings({ gst_mode: "unregistered" });
  await page.evaluate((id) => (window as any).Billing.forPatient(id, "invoice"), c.patient.id);
  await act(page, "custom").click();
  await page.locator('[data-k="description"]').fill("Splint <b>left</b>"); await page.locator('[data-k="rate"]').fill("1,250.50");
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹1,251.00");   // rounded to the rupee
  await expect(page.locator("#ed-sum")).not.toContainText("GST");
  await act(page, "leave").click();
  await expect(page.locator("#bil-modal")).toContainText("not saved yet");
  await page.locator('#bil-modal [data-act="close"]').last().click();
  await act(page, "save-draft").click();
  await expect(page.locator(".ds-toast", { hasText: "Draft saved" })).toBeVisible();
  await act(page, "review").click();
  await expect(page.locator(".bil-paper")).toContainText("Splint <b>left</b>");
  await act(page, "issue").click();
  const first = await page.locator("#billing h2", { hasText: "INV/" }).innerText();
  await act(page, "cancel").click();
  await page.click("#bil-ok");
  await expect(page.locator("#bil-err")).toContainText("Write the reason");
  await page.fill("#cn-why", "Wrong item"); await page.click("#bil-ok");
  await expect(page.locator("#billing")).toContainText(/Credit note CN\/\d\d-\d\d\/\d{4}/);
  await act(page, "correct").click();
  await expect(page.locator(".bil-line")).toHaveCount(1);
  await page.locator('[data-k="rate"]').fill("1000");
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹1,000.00");
  await act(page, "review").click();
  await act(page, "issue").click();
  await expect(page.locator("#billing h2").first()).toHaveText(first.replace(/\d+$/, (n) => String(Number(n) + 1).padStart(4, "0")));
  await expect(page.locator(".bil-kv", { hasText: "Replaces" })).toContainText(first);
  expect(c.errors).toEqual([]);
});

test("standard fees, the yearly family plan and the Google review link", async ({ page, request }) => {
  const c = await clinic(page, request);
  await c.settings({ gst_mode: "unregistered", review_url: "" });
  for (const s of await c.post("/billing/services", {}, "GET")) {
    const rate = ({ "fee-assessment": 20000, "fee-session": 100000, "fee-family-year": 1200000 } as Record<string, number>)[s.id];
    if (rate) await c.post(`/billing/services/${s.id}`, { ...s, rate_paise: rate, active: true, covers: rate === 1200000 ? "all" : "" }, "PUT");
  }
  const son = await c.post("/patients", { full_name: `Ravi ${c.name}`, gender: "Male", phone: "+91 90000 00001" });
  const minute = Date.now() % 540;   // a free time of day
  await c.post("/appointments", { patient_id: son.id, date: daysAgo(0), time: `00:${String(minute % 60).padStart(2, "0")}`, session_number: 1, session_type: "Assessment", status: "Confirmed" });

  // The link for the QR code on every PDF and email
  await nav(page);
  await tab(page, "settings");
  await page.fill("#st-review", "g.page/r/abc"); await act(page, "save-settings").click();
  await expect(page.locator(".ds-toast.error")).toContainText("https://");
  await page.fill("#st-review", "https://g.page/r/abc/review"); await act(page, "save-settings").click();
  await expect(page.locator(".bil-link")).toHaveAttribute("href", "https://g.page/r/abc/review");
  await shot(page, "8-review-link");

  // Fees: changed in one place
  await tab(page, "services");
  await expect(page.locator("#bil-fees .bil-item")).toHaveCount(3);
  await shot(page, "9-fees");
  await page.locator('#bil-fees [data-id="fee-session"]').click();
  await page.fill("#sv-rate", "1100"); await page.click("#bil-ok");
  await expect(page.locator("#bil-fees")).toContainText("₹1,100.00");

  // Completed sessions take the session fee by themselves
  await page.evaluate((id) => (window as any).Billing.forPatient(id, "invoice"), c.patient.id);
  await act(page, "all-sessions").click();
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹2,200.00");
  await act(page, "leave").click(); await page.click("#bil-ok");

  // Sell the plan, add the son
  await act(page, "sell-family").click();
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹12,000.00");
  await act(page, "review").click(); await act(page, "issue").click();
  await expect(page.locator(".bil-big b")).toHaveText("₹12,000.00");
  await expect(page.locator("#billing h2").first()).toHaveText(/^INV/);     // the draft shows the same amount: wait for the invoice itself
  await page.evaluate((id) => (window as any).Billing.forPatient(id, "patient"), c.patient.id);
  await expect(page.locator("#bil-family")).toContainText("Active");
  await act(page, "family-add").click();
  await page.fill("#fm-q", son.full_name); await page.locator(".bil-pick").click();
  await expect(page.locator("#bil-family")).toContainText(son.full_name);
  await shot(page, "10-family");
  expect(await wide(page)).toBeLessThanOrEqual(0);

  // His assessment is free; the invoice shows the fee and the discount
  await page.evaluate((id) => (window as any).Billing.forPatient(id, "invoice"), son.id);
  await expect(page.locator("#ed-sessions")).toContainText("Free with the family plan");
  await page.locator("#ed-sessions input[type=checkbox]").check();
  await expect(page.locator("#ed-sum .final b")).toHaveText("₹0.00");
  await shot(page, "11-covered");
  await act(page, "review").click(); await act(page, "issue").click();
  await expect(page.locator(".bil-sticky .ds-pill")).toHaveText("Paid");
  await act(page, "home").click();
  await tab(page, "family");
  await expect(page.locator(".bil-item", { hasText: c.name })).toContainText("2 people");
  await page.locator(".bil-item", { hasText: c.name }).getByRole("button").click();
  await page.locator('[data-act="family-off"]').click(); await page.click("#bil-ok");
  await expect(page.locator("#bil-family")).not.toContainText(son.full_name);
  expect(await wide(page)).toBeLessThanOrEqual(0);
  expect(c.errors).toEqual([]);
});

test("the patient's email can be given at registration and changed in their panel", async ({ page, request }) => {
  const c = await clinic(page, request);
  await page.locator('#a-nav [data-go="register"]').click();
  await expect(page.locator("#reg-email")).toBeVisible();
  await page.evaluate((id) => (window as any).openViewPanel(id), c.patient.id);
  await expect(page.locator("#vp-email")).toHaveText("--");
  await page.click("#vp-edit-btn");
  await page.fill("#vp-edit-age", "45");  // required, and this patient was saved without one
  await page.fill("#vp-edit-email", "asha@patient"); await page.locator("#vp-edit-actions .done-btn").click();
  await expect(page.locator("#vp-edit-email-err")).toContainText("name@example.com");
  await page.fill("#vp-edit-email", "asha@patient.example"); await page.locator("#vp-edit-actions .done-btn").click();
  await expect(page.locator("#vp-email")).toHaveText("asha@patient.example");
  expect(c.errors).toEqual([]);
});
