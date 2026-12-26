/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { call, clinic, enter, PASSWORD } from "./session";

// Signing in, opening the app again, signing out and switching the clinic without any flash: every single picture that the browser
// draws is looked at. The app is never seen in other colours than its clinic's, or without the clinic's name, and the welcome comes
// before the dashboard. The server answers slowly here, as on a phone with a bad connection.
const APP = "http://127.0.0.1:8001/app/", BLUE = "#0F628A";
const WAIT = 250;
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 10_000 });

type Frame = { signin: boolean; app: boolean; welcome: boolean; window: boolean; other: boolean; name: string; colour: string; logo: string };

/** Writes down what is on the screen each time it changes, also across reloads. */
async function watch(page: Page) {
  const frames: Frame[] = [];
  await page.exposeFunction("__frame", (f: Frame) => { frames.push(f); });
  await page.addInitScript(() => {
    const on = (s: string) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== "none" && e.getClientRects().length > 0; };
    let last = "";
    const look = () => {
      if (document.body) {
        const css = getComputedStyle(document.documentElement), hello = document.querySelector(".bw-hello");
        const f = { signin: on("#auth-page"), app: on("#app-section"), welcome: !!hello, window: on(".bw-again"), other: on("#cp-root") || on(".pg"),
          name: (document.querySelector("#app-section .header-info h1") || { textContent: "" }).textContent || "",
          colour: css.getPropertyValue("--ds-p-700").trim(), logo: css.getPropertyValue("--brand-logo").length + css.getPropertyValue("--brand-logo").slice(-40) };
        const now = JSON.stringify(f);
        if (now !== last) { last = now; (window as any).__frame(f); }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.route("**/api/**", async (r) => { await new Promise((ok) => setTimeout(ok, WAIT)); await r.continue().catch(() => {}); });
  return {
    frames,
    /** From here on; what is still being drawn does not count. */
    async start() { await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 30))))); frames.length = 0; },
    /** Everything seen of the app had this name and one single look. Returns that colour. */
    only(name: string) {
      const app = frames.filter((f) => f.app);
      expect(app.length, "the app was opened").toBeGreaterThan(0);
      expect([...new Set(app.map((f) => f.name))]).toEqual([name]);
      expect([...new Set(app.map((f) => f.colour + f.logo))], "one look only").toHaveLength(1);
      return app[0].colour;
    },
  };
}

const logo = async (page: Page, own: any, colour: string) => {
  const png = await page.evaluate((c) => { const e = document.createElement("canvas"); e.width = e.height = 300; const x = e.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, 300, 300);
    x.fillStyle = c; x.beginPath(); x.arc(150, 150, 130, 0, 7); x.fill(); return e.toDataURL("image/png").split(",")[1]; }, colour);
  const r = await page.request.put("http://127.0.0.1:8001/api/clinic/brand/logo", { data: Buffer.from(png, "base64"), headers: { Authorization: `Bearer ${own}`, "Content-Type": "image/png" } });
  expect(r.ok(), await r.text()).toBe(true);
};
const calm = { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard"], updated_at: new Date().toISOString() } };
const tokenOf = async (page: Page, email: string) => (await call(page.request, "", "/auth/login", "POST", { email, password: PASSWORD })).access_token;
const name = (page: Page) => page.locator("#app-section .header-info h1");
const openMine = (page: Page) => page.locator(".bw-hello .bw-go").click();
const leave = async (page: Page) => { await page.locator("#a-avatar").click(); await page.locator("#a-sheet [data-logout]").click(); };

test("no flash when signing in, reopening, signing out, and with a new logo", async ({ page, playwright }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const request = await playwright.request.newContext(), tag = `${test.info().project.name}${Date.now() % 1e6}`, email = `Red.${tag}@example.com`;
  const own = await clinic(request, "Red Physio", tag); await own("/auth/me", "PATCH", calm);
  await page.goto(APP); await logo(page, await tokenOf(page, email), "#B3202A"); await page.context().clearCookies();
  const w = await watch(page);

  // Sign in: the sign-in page, the welcome, then the app under it
  await page.reload(); await expect(page.locator("#view-login")).toBeVisible(); await w.start();
  await enter(page, email); await expect(page.locator(".bw-hello")).toContainText("Your clinic is open, and everything here is yours."); await openMine(page);
  await expect(page.locator(".bw-hello")).toHaveCount(0); await expect(name(page)).toHaveText("Red Physio"); await page.waitForTimeout(800);
  const red = w.only("Red Physio"); expect(red).not.toBe(BLUE);
  const welcome = w.frames.findIndex((f) => f.welcome), app = w.frames.findIndex((f) => f.app);
  expect(welcome).toBeGreaterThanOrEqual(0); expect(welcome).toBeLessThan(app); expect(w.frames[app].welcome).toBe(true);

  // The app is closed and opened again
  await w.start(); await page.reload(); await expect(name(page)).toHaveText("Red Physio"); await expect(page.locator("#app-section")).toBeVisible(); await page.waitForTimeout(800);
  expect(w.only("Red Physio")).toBe(red); expect(w.frames.some((f) => f.signin || f.welcome)).toBe(false);

  // Sign out: the sign-in page at once, and the app is not seen any more
  await w.start(); await leave(page); await expect(page.locator("#auth-page")).toBeVisible({ timeout: 400 });
  await page.waitForLoadState("load"); await expect(page.locator("#login-email")).toBeEditable(); await page.waitForTimeout(800);
  const out = w.frames.findIndex((f) => f.signin);
  expect(w.frames.slice(0, out).every((f) => f.app && f.colour === red)).toBe(true); expect(w.frames.slice(out).some((f) => f.app)).toBe(false);
  expect(w.frames.slice(out).every((f) => f.signin || !f.colour || f.colour === BLUE)).toBe(true);

  // Sign in again: the welcome was already seen, the app opens finished
  await w.start(); await enter(page, email); await expect(page.locator("#app-section")).toBeVisible(); await page.waitForTimeout(800);
  expect(w.only("Red Physio")).toBe(red); expect(w.frames.some((f) => f.welcome)).toBe(false);

  // Google sign-in comes back with the cookie only: nothing is known on this device
  await page.evaluate(() => localStorage.clear()); await w.start();
  await page.goto(`${APP}#sso=1`); await page.reload(); await expect(page.locator("#app-section")).toBeVisible(); await page.waitForTimeout(800);
  expect(w.only("Red Physio")).toBe(red); expect(w.frames.some((f) => f.signin)).toBe(false);

  // A new logo and a new name: nothing moves while choosing and saving, everything is there after the next sign-in
  await page.evaluate(() => (window as any).ClinicProfile.editLook()); await expect(page.locator("#cp-logo-file")).toBeAttached(); await w.start();
  const green = await page.evaluate(() => { const e = document.createElement("canvas"); e.width = e.height = 300; const x = e.getContext("2d")!; x.fillStyle = "#1E7B34"; x.fillRect(20, 20, 260, 260); return e.toDataURL("image/png").split(",")[1]; });
  await page.setInputFiles("#cp-logo-file", { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(green, "base64") });
  await expect(page.locator(".cp-look-ok")).toBeVisible(); await page.fill('[data-path="clinic.name"]', "Green Physio");
  await page.getByRole("button", { name: "Save Changes" }).click(); await expect(page.locator(".bw-again")).toBeVisible({ timeout: 15_000 }); await page.waitForTimeout(600);
  expect(w.only("Red Physio")).toBe(red);
  await page.getByRole("button", { name: "Sign in again" }).click(); await expect(page.locator("#login-alert")).toContainText("Your details are saved. Please sign in."); await w.start();
  await enter(page, email); await openMine(page); await page.waitForTimeout(800);
  const next = w.only("Green Physio"); expect(next).not.toBe(red); expect(next).not.toBe(BLUE);
  expect(errors).toEqual([]);
  await request.dispose();
});

test("staff get a new look the next time they open the app, never while they work; switching clinics shows one clinic at a time", async ({ page, playwright }) => {
  const request = await playwright.request.newContext(), tag = `${test.info().project.name}${Date.now() % 1e6}`, email = `nina.${tag}@example.com`;
  const ruby = await clinic(request, "Ruby Rehab", tag), moss = await clinic(request, "Moss Clinic", tag);
  for (const c of [ruby, moss]) await c("/clinic/staff/invites", "POST", { email, full_name: "Nina Kapoor", designation: "clinic_admin" });
  const nina = (await call(request, "", "/auth/signup", "POST", { email, password: PASSWORD, full_name: "Nina Kapoor" })).access_token;
  const first = (await call(request, nina, "/auth/clinics")).find((c: any) => c.name === "Ruby Rehab");      // the server opens this one next time too
  await call(request, (await call(request, nina, "/auth/clinics/choose", "POST", { clinic_id: first.clinic_id })).access_token, "/auth/me", "PATCH", calm);
  await page.goto(APP);
  const rubys = await tokenOf(page, `Ruby.${tag}@example.com`), mosses = await tokenOf(page, `Moss.${tag}@example.com`);
  await logo(page, rubys, "#A3123A"); await logo(page, mosses, "#2F7D32"); await page.context().clearCookies();
  const w = await watch(page);
  await page.reload(); await w.start(); await enter(page, email);
  await openMine(page); await expect(page.locator(".sp-form")).toBeVisible(); await page.waitForTimeout(600);
  const red = w.only("Ruby Rehab");
  await page.evaluate(() => (window as any).Page.closeAll());

  // Her clinic changes its logo while she works
  await w.start(); await logo(page, rubys, "#5B2A86");
  await page.evaluate(() => { (window as any).Notices.look(); return (window as any).ClinicProfile.openProfile(); }); await expect(page.locator(".cp-hero")).toBeVisible();
  await page.evaluate(() => (window as any).Brand.load()); await page.waitForTimeout(500); await page.locator(".cp-root [data-act=close]").click();
  expect(w.only("Ruby Rehab")).toBe(red);
  await w.start(); await page.reload(); await openMine(page); await page.waitForTimeout(600);
  const violet = w.only("Ruby Rehab"); expect(violet).not.toBe(red);

  // Switch Clinic
  await page.evaluate(() => (window as any).Clinics.open()); await page.locator(".cc-page .cc-card", { hasText: "Moss Clinic" }).click(); await w.start();
  await page.locator(".pg-ask [type=submit]").click(); await expect(page.locator("#login-alert")).toContainText("Sign in again to open Moss Clinic");
  expect(w.frames.filter((f) => f.app).every((f) => f.colour === violet && f.name === "Ruby Rehab")).toBe(true); await w.start();
  await page.locator("#login-password").fill(PASSWORD); await page.locator("#login-btn").click(); await openMine(page); await expect(page.locator(".sp-form")).toBeVisible(); await page.waitForTimeout(600);
  expect([violet, red, BLUE]).not.toContain(w.only("Moss Clinic"));
  await request.dispose();
});
