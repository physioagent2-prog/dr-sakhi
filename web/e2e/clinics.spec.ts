/// <reference lib="dom" />
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { demoSession, elsewhere } from "./session";

// One person in two clinics: choosing, switching, losing one of them. New details for older clinics. The two guided tours.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.TX_SHOTS, PASSWORD = "Secret@123";

test.describe.configure({ timeout: 60_000 });
test.use({ actionTimeout: 8_000, ...(SHOTS ? { deviceScaleFactor: 2 } : {}) });
const signIn = demoSession(API);
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-cc-${name}.png` }); } };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const seen = (...more: string[]) => ({ onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", ...more], updated_at: new Date().toISOString() } });

async function call(request: APIRequestContext, token: string, path: string, method = "GET", data?: object) {
  const r = await request.fetch(API + path, { method, data, headers: token ? { Authorization: `Bearer ${token}` } : elsewhere() });
  expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
  return r.status() === 204 ? null : r.json();
}

/** A clinic that is set up and has one patient. */
async function clinic(request: APIRequestContext, name: string, tag: string) {
  const token = (await call(request, "", "/auth/signup", "POST", { email: `${name.split(" ")[0]}.${tag}@example.com`, password: PASSWORD, full_name: `Dr. ${name.split(" ")[0]}` })).access_token;
  await call(request, token, "/clinic/profile", "PUT", {
    clinic: { name, type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", phone: "+91 98765 43210", working_days: ["Mon", "Tue"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"] }, infrastructure: { treatment_rooms: 2 }, equipment: [{ name: "Resistance bands", quantity: 4 }], staff_counts: { physiotherapists: 2 }, capacity: { session_duration_mins: 45 } });
  await call(request, token, "/patients", "POST", { full_name: `Patient of ${name}` });
  return (path: string, method?: string, data?: object) => call(request, token, path, method, data);
}

async function enter(page: Page, email: string) {
  await page.locator("#login-email").fill(email); await page.locator("#login-password").fill(PASSWORD); await page.locator("#login-btn").click();
}

test("one email in two clinics: choose, switch with a new sign-in, and out at once when a clinic removes them", async ({ page, playwright }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const request = await playwright.request.newContext(), tag = `${test.info().project.name}${Date.now() % 1e6}`, email = `nina.${tag}@example.com`;
  const alpha = await clinic(request, "Alpha Physio", tag), beta = await clinic(request, "Beta Rehab", tag);
  await alpha("/clinic/staff/invites", "POST", { email, full_name: "Nina Kapoor", designation: "doctor" });
  await beta("/clinic/staff/invites", "POST", { email, full_name: "Nina Kapoor", designation: "front_desk" });
  await call(request, "", "/auth/signup", "POST", { email, password: PASSWORD, full_name: "Nina Kapoor" });

  await page.goto(APP); await enter(page, email);
  const card = (name: string) => page.locator(".cc-card", { hasText: name });
  await expect(page.locator(".cc-card")).toHaveCount(2);
  await expect(card("Alpha Physio")).toContainText("Dr. Alpha"); await expect(card("Alpha Physio")).toContainText("Doctor"); await expect(card("Beta Rehab")).toContainText("Front desk");
  await noSideScroll(page); await shot(page, "1-choose");
  await page.reload(); await expect(page.locator(".cc-card")).toHaveCount(2);                          // closing the app here changes nothing
  await card("Alpha Physio").click();
  await expect(page.locator(".bw-joined")).toContainText("Alpha Physio as Doctor"); await page.locator(".bw-go").click();
  await expect(page.locator(".sp-form")).toBeVisible(); await page.evaluate(() => (window as any).Page.closeAll());
  await expect(page.locator(".ds-tour.on")).toBeVisible(); await page.locator(".ds-tour-x").click();
  const names = () => page.evaluate(async () => (await (window as any).eval("API").getPatients()).map((p: any) => p.full_name));
  expect(await names()).toEqual(["Patient of Alpha Physio"]);

  await page.reload(); await expect(page.locator(".header-info h1")).toHaveText("Alpha Physio");      // not asked again
  await page.evaluate(() => (window as any).DSShell.openMenu()); await page.locator("[data-tour=menu-switch]").click();
  await expect(card("Alpha Physio")).toContainText("Open now"); await shot(page, "2-switch");
  await card("Beta Rehab").click(); await page.locator(".pg-ask [type=submit]").click();
  await expect(page.locator("#login-alert")).toContainText("Sign in again to open Beta Rehab"); await expect(page.locator("#login-email")).toHaveValue(email);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("mb_")))).toEqual([]);      // nothing of Alpha is left on the device
  expect((await page.request.post(`${API}/auth/refresh`, { headers: { "X-Requested-With": "drsakhi" } })).status()).toBe(401);
  await page.locator("#login-password").fill(PASSWORD); await page.locator("#login-btn").click();
  await expect(page.locator(".bw-joined")).toContainText("Beta Rehab as Front desk"); await page.locator(".bw-go").click();
  await expect(page.locator(".sp-form")).toBeVisible(); await page.evaluate(() => (window as any).Page.closeAll());
  expect(await names()).toEqual(["Patient of Beta Rehab"]);
  await expect(page.locator('#a-nav [data-go="assessment"]')).toBeHidden();                            // the front desk of Beta, not the doctor of Alpha

  const nina = (await beta("/clinic/staff")).members.find((m: any) => m.email === email);
  await beta(`/clinic/staff/${nina.user_id}`, "DELETE");
  await page.waitForTimeout(4200); await page.mouse.click(5, 300);                                     // any touch, and at the latest half a minute
  await expect(page.locator("#login-alert")).toContainText("Your access to Beta Rehab was removed by the clinic administrator", { timeout: 35_000 });
  await expect(page.locator("#app-section")).toBeHidden(); await shot(page, "3-removed");
  await enter(page, email);
  await expect(page.locator(".header-info h1")).toHaveText("Alpha Physio");                            // the only clinic that is left
  expect((await beta("/clinic/audit")).map((e: any) => e.action)).toEqual(expect.arrayContaining(["staff.removed", "access.revoked"]));
  expect(errors).toEqual([]);
  await request.dispose();
});

test("an older clinic is told once about the new details, until they are filled in or not used", async ({ page, playwright }) => {
  const request = await playwright.request.newContext(), tag = `${test.info().project.name}${Date.now() % 1e6}`;
  const own = await clinic(request, "Gamma Clinic", tag);
  const { version } = await own("/clinic/brand"); await own("/auth/me", "PATCH", seen(`welcome-${version}`));
  let todo = ["logo", "letterpad"];                                                                    // what the server says about a clinic from before
  await page.route(/\/api\/clinic\/brand(\/skip)?$/, async (r) => {
    if (r.request().method() === "PUT") todo = todo.filter((k) => k !== r.request().postDataJSON().what);
    const answer = await r.fetch(); await r.fulfill({ response: answer, json: { ...(await answer.json()), todo } });
  });
  await page.goto(APP); await enter(page, `Gamma.${tag}@example.com`);
  const box = page.locator(".pg-ask");
  await expect(box).toContainText("New clinic profile features are available"); await expect(box).toContainText("0 of 2 completed"); await shot(page, "4-news");
  await box.getByRole("button", { name: "Complete Clinic Profile" }).click();
  await expect(page.locator("#cp-logo-file")).toBeAttached(); await expect(page.locator("#cp-pad-file")).toBeAttached();
  await page.getByRole("button", { name: "Cancel" }).click(); await page.locator(".cp-root [data-act=close]").click();
  await expect(page.locator("#pn-card")).toContainText("Complete your clinic profile");
  await page.reload(); await expect(page.locator("#pn-card")).toBeVisible(); await page.waitForTimeout(1500); await expect(box).toHaveCount(0);      // the window came once
  await page.locator(".pn-skip").click(); await box.locator("[type=submit]").click();
  await expect(page.locator("#pn-card")).toHaveCount(0); expect(todo).toEqual([]);
  await request.dispose();
});

test("the tour walks through the real pages, only through what somebody may open", async ({ page, browser }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const token = (await signIn(page)).Authorization.slice(7), tag = `${test.info().project.name}${Date.now() % 1e6}`, email = `desk.${tag}@example.com`;
  const put = (path: string, method: string, data: object) => call(page.request, token, path, method, data);
  await put("/clinic/profile", "PUT", {
    clinic: { name: "Move Better Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", phone: "+91 98765 43210", working_days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"] }, infrastructure: { treatment_rooms: 2 }, equipment: [{ name: "Resistance bands", quantity: 4 }], staff_counts: { physiotherapists: 2 }, capacity: { session_duration_mins: 45 } });
  const { version } = await call(page.request, token, "/clinic/brand");
  await put("/auth/me", "PATCH", { onboarding: { status: "completed", step: 9, tips_seen: ["dashboard", `welcome-${version}`], updated_at: new Date().toISOString() } });      // knows an earlier tour
  await put("/clinic/staff/invites", "POST", { email, full_name: "Desk", designation: "front_desk" });

  await page.goto(APP);
  await expect(page.locator(".pg-ask")).toContainText("See what is new"); await page.locator(".pg-ask [type=submit]").click();
  const title = (p: Page) => p.locator(".ds-tour-card h3"), count = (p: Page) => p.locator(".ds-tour-count");
  const walk = async (p: Page) => {
    const titles: string[] = [];
    for (;;) {
      titles.push((await title(p).textContent())!);
      const now = (await count(p).textContent())!;
      if (now !== "Getting started") {
        await expect(p.locator(".ds-tour.centered")).toHaveCount(0);                                   // the button that it talks about is there
        const fits = await p.evaluate(() => { const c = document.querySelector(".ds-tour-card")!.getBoundingClientRect(); return c.top >= 0 && c.bottom <= innerHeight + 1 && c.left >= 0 && c.right <= innerWidth + 1; });
        expect(fits, now).toBe(true);
      }
      if (await p.locator(".ds-tour [data-act=finish]").count()) { await p.locator(".ds-tour [data-act=finish]").click(); return titles; }
      await p.locator(".ds-tour-acts [data-act=next]").click(); await expect(count(p)).not.toHaveText(now);
    }
  };
  await expect(title(page)).toContainText("Welcome");
  await page.locator(".ds-tour-list button", { hasText: "Your team" }).click();                        // straight to one part
  await expect(title(page)).toHaveText("Team");
  await page.locator(".ds-tour-acts [data-act=next]").click(); await expect(title(page)).toHaveText("Staff Access & Permissions");
  await page.waitForTimeout(700);
  const spot = (await page.locator(".ds-tour-spot").boundingBox())!; await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);      // tapping what is highlighted goes on
  await expect(title(page)).toHaveText("One switch for everything"); await expect(page.locator(".sa-list")).toBeVisible(); await shot(page, "5-tour");
  await page.reload(); await expect(title(page)).toHaveText("One switch for everything", { timeout: 15_000 });      // closed in the middle: goes on there
  await page.locator(".ds-tour-x").click(); await expect(page.locator(".pg")).toHaveCount(0);
  await page.reload(); await expect(page.locator("#app-section")).toBeVisible(); await page.waitForTimeout(2000); await expect(page.locator(".ds-tour, .pg-ask")).toHaveCount(0);
  await page.locator("#a-help").click(); await page.locator(".ds-help-tour").click(); await expect(title(page)).toContainText("Welcome");
  const owner = await walk(page);
  expect(owner).toEqual(expect.arrayContaining(["Assessment", "Treatment plan", "Recovery updates", "Staff activity and performance", "Patient recovery and progress", "Clinic Profile", "PDF and Invoice Design", "Switch Clinic"]));
  await expect(page.locator(".pg, .ds-tour.on")).toHaveCount(0);

  const other = await browser.newContext(test.info().project.use), desk = await other.newPage(); desk.on("pageerror", (e) => errors.push(e.message));
  const me = await call(desk.request, "", "/auth/signup", "POST", { email, password: PASSWORD, full_name: "Desk" });
  await call(desk.request, me.access_token, "/staff/me", "PUT", { full_name: "Desk", phone: "9800000000", date_of_birth: "1995-02-01", address: "12 Lake Road" });
  await desk.goto(APP); await desk.locator(".bw-go").click(); await expect(title(desk)).toContainText("Welcome");
  const staff = await walk(desk);
  expect(staff).toEqual(expect.arrayContaining(["Register a patient", "Staff Profile", "Switch Clinic"]));
  for (const t of ["Assessment", "Treatment plan", "Staff Access & Permissions", "Staff activity and performance", "Clinic Profile", "PDF and Invoice Design"]) expect(staff).not.toContain(t);
  expect(errors).toEqual([]);
  await other.close();
});
