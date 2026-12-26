/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession } from "./session";

// Each clinic's own look: logo, name and letterpad on the clinic details page, then a fresh sign-in, the welcome, and only the
// clinic's name and colours inside. Dr. Sakhi is on the sign-in screen only.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.BRAND_SHOTS;
test.describe.configure({ timeout: 90_000 });
const signIn = demoSession(API, { closeWelcome: false });
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` }); };

/** A made-up picture, drawn in the browser. */
const picture = async (page: Page, w: number, h: number, draw: string) => Buffer.from(await page.evaluate(([w, h, draw]) => {
  const c = document.createElement("canvas"); c.width = w as number; c.height = h as number;
  const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  new Function("x", draw as string)(x);
  return c.toDataURL("image/png").split(",")[1];
}, [w, h, draw] as const), "base64");
const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test("a clinic's logo, name and letterpad become the look of the app", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const headers = await signIn(page);
  const call = async (path: string, method: string, data?: object) => {
    const r = await page.request.fetch(API + path, { method, headers, ...(data ? { data } : {}) });
    expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
    return r;
  };
  const clinic = { type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" };
  const profile = { clinic: { ...clinic, name: "Sakhi Physio" }, services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1 }, staff_counts: { physiotherapists: 1 } };
  await call("/clinic/profile", "PUT", profile);
  await call("/clinic/brand/logo", "DELETE"); await call("/clinic/brand/letterpad", "DELETE");
  const { version } = await (await call("/clinic/brand", "GET")).json();
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", `welcome-${version}`], updated_at: new Date().toISOString() } });

  await page.goto(APP);
  await expect(page.locator("#app-section .header-info h1")).toHaveText("Sakhi Physio");
  await expect(page).toHaveTitle("Sakhi Physio");
  const before = await token(page, "--ds-p-700");
  await page.evaluate(() => (window as any).ClinicProfile.openProfile());
  await page.getByRole("button", { name: "✎ Edit Profile" }).click();

  // The logo, the name and the letterpad come first, in this order
  expect((await page.locator(".cp-card h3").allTextContents()).slice(0, 4).map((t) => t.replace(/Required|Optional/, ""))).toEqual(["Clinic logo", "Clinic name", "Clinic letterpad", "Clinic details"]);
  await page.setInputFiles("#cp-logo-file", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no picture") });
  await expect(page.getByRole("alert")).toHaveText("Please choose a PNG or JPEG picture.");
  await page.setInputFiles("#cp-logo-file", { name: "logo.png", mimeType: "image/png", buffer: await picture(page, 700, 300, "x.fillStyle='#8E1B3A';x.beginPath();x.arc(150,150,110,0,7);x.fill();x.fillRect(300,100,340,40);x.fillStyle='#F2B233';x.fillRect(300,170,220,30)") });
  await expect(page.locator(".cp-look-ok")).toBeVisible();
  await expect(page.locator(".cp-logo-txt")).not.toContainText(/colou?r/i);
  expect(await token(page, "--ds-p-700")).toBe(before);                     // the new look stays a surprise until the next sign-in
  const pad = "x.fillStyle='#7A1F5C';x.fillRect(60,50,1000,240);x.fillRect(60,1440,1000,70)";
  await page.setInputFiles("#cp-pad-file", { name: "pad.png", mimeType: "image/png", buffer: await picture(page, 1120, 1584, pad) });
  await expect(page.locator(".cp-page img")).toBeVisible({ timeout: 50_000 });

  // Drag the upper line down, and move it with the keyboard
  const line = page.getByRole("slider", { name: "Writing starts here" }), area = page.locator(".cp-page");
  await line.scrollIntoViewIfNeeded();
  const at = Number(await line.getAttribute("aria-valuenow")), box = (await line.boundingBox())!, sheet = (await area.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + sheet.height * 0.1, { steps: 5 }); await page.mouse.up();
  const now = Number(await line.getAttribute("aria-valuenow"));
  expect(Math.abs(now - at - 10)).toBeLessThanOrEqual(1);
  await line.focus(); for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp");
  expect(Math.abs(Number(await line.getAttribute("aria-valuenow")) - now + 2)).toBeLessThanOrEqual(1);
  await shot(page, "letterpad");

  await page.fill('[data-path="clinic.name"]', "Sunrise Physio Care");
  await page.getByRole("button", { name: "Save Changes" }).click();
  const again = page.getByRole("dialog", { name: "Your clinic details are saved." });
  await expect(again).toBeVisible({ timeout: 15_000 });
  await expect(again).toContainText("Please sign in once more, and your clinic will be ready for you.");
  expect(await token(page, "--ds-p-700")).toBe(before);
  await expect(page.locator("#app-section .header-info h1")).toHaveText("Sakhi Physio");
  await shot(page, "again");
  await page.getByRole("button", { name: "Sign in again" }).click();

  // Signed out: only the app's own name and symbol, nothing of the clinic
  await expect(page.locator("#view-login")).toBeVisible();
  await expect(page.locator("#login-alert")).toContainText("Your details are saved. Please sign in.");
  await expect(page).toHaveTitle(/^Dr\. Sakhi/);
  await expect(page.locator("#auth-page")).not.toContainText("Sunrise");
  expect(await page.evaluate(() => localStorage.getItem("mb_brand"))).toBeNull();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("#auth-page")!).getPropertyValue("--ds-p-700").trim())).toBe("#0F628A");
  await page.fill("#login-email", "demo@example.com"); await page.fill("#login-password", "Demo1234");
  await page.click("#login-btn");

  const hello = page.locator(".bw-hello");
  await expect(hello.getByRole("heading")).toHaveText("Sunrise Physio Care");
  await expect(hello).toContainText("Your clinic is open, and everything here is yours.");
  await expect(hello).toContainText("Thank you, from the bottom of our heart");
  await page.waitForTimeout(SHOTS ? 2600 : 0); await shot(page, "welcome");
  await hello.getByRole("button", { name: "Open my clinic" }).click();
  await expect(hello).toHaveCount(0);
  await expect(page).toHaveTitle("Sunrise Physio Care");
  expect(await token(page, "--ds-p-700")).not.toBe(before);
  expect(await page.locator("#app-section .logo-box .ds-brand-mark").evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("data:image/png");
  expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/Sakhi|Move Better/);
  await shot(page, "dashboard");

  // Once is enough, and small changes don't ask for a new sign-in
  await page.waitForTimeout(1200);                                          // "seen" is saved a moment later
  await page.reload();
  await expect(page.locator("#app-section .header-info h1")).toHaveText("Sunrise Physio Care");
  await page.waitForTimeout(1500); await expect(hello).toHaveCount(0);
  await page.evaluate(() => (window as any).ClinicProfile.openProfile());
  await page.getByRole("button", { name: "✎ Edit Profile" }).click();
  await page.fill('[data-path="clinic.city"]', "Navsari");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Clinic profile updated")).toBeVisible();
  await expect(page.locator(".bw")).toHaveCount(0);

  const later = await signIn(page);
  for (const path of ["/clinic/brand/logo", "/clinic/brand/letterpad"]) await page.request.delete(API + path, { headers: later });
  await page.request.put(`${API}/clinic/profile`, { headers: later, data: { ...profile } });
  expect(errors).toEqual([]);
});
