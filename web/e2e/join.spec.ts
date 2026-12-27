/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { clinic, elsewhere, PASSWORD } from "./session";

// Creating an account: "I own a clinic" or "My clinic added me". An email that no clinic added waits and never gets an empty clinic.
const APP = "http://127.0.0.1:8001/app/";
const SHOTS = process.env.TX_SHOTS;

test.describe.configure({ timeout: 60_000 });
test.use({ actionTimeout: 8_000, ...(SHOTS ? { deviceScaleFactor: 2 } : {}) });
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-join-${name}.png` }); } };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const choice = (page: Page, name: string) => page.locator("#signup-who").getByRole("radio", { name });
const title = (page: Page) => page.locator("#clinics-title");
const box = (page: Page, name: string) => page.locator("#clinics-box").getByRole("button", { name });

async function start(page: Page) {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.context().setExtraHTTPHeaders(elsewhere());
  await page.goto(APP); await page.locator("#goto-signup").click();
  await expect(choice(page, "I own a clinic")).toBeVisible(); await expect(page.locator("#signup-form")).toBeHidden();
  return { errors, tag: `${test.info().project.name}${Date.now() % 1e6}` };
}
async function fill(page: Page, email: string, name = "") {
  if (name) await page.locator("#signup-name").fill(name); else await expect(page.locator("#signup-name")).toBeHidden();
  await page.locator("#signup-email").fill(email);
  await page.locator("#signup-password").fill(PASSWORD); await page.locator("#signup-confirm").fill(PASSWORD); await page.locator("#signup-consent").check();
}

test("a staff member creates an account without a name or a clinic name, waits for the clinic, and is in as soon as it adds them", async ({ page, playwright }) => {
  const { errors, tag } = await start(page), email = `mira.${tag}@example.com`;
  await shot(page, "1-choice");
  await choice(page, "I own a clinic").click(); await expect(page.locator("#signup-clinic")).toBeVisible(); await expect(page.locator("#signup-team-note")).toBeHidden(); await shot(page, "2-own");
  await page.keyboard.press("ArrowDown"); await expect(choice(page, "My clinic added me")).toBeChecked(); await expect(choice(page, "My clinic added me")).toBeFocused();
  await expect(page.locator("#signup-clinic")).toBeHidden(); await expect(page.locator("#signup-team-note")).toContainText("exactly the email that you gave to your clinic"); await noSideScroll(page);
  await fill(page, email); await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, "3-team");
  await page.locator("#signup-btn").click();

  await expect(title(page)).toHaveText("No clinic has added this email yet"); await expect(page.locator("#view-clinics")).toContainText(email);
  await expect(page.locator(".cp-root")).toHaveCount(0); await noSideScroll(page); await shot(page, "4-waiting");
  await box(page, "Check again").click(); await expect(page.locator("#clinics-alert")).toContainText("Not yet.");
  await page.reload(); await expect(title(page)).toHaveText("No clinic has added this email yet");      // closing the app changes nothing
  await box(page, "Set it up").click(); await page.locator("#own-clinic").fill("Mira Physio"); await box(page, "Set up my clinic").click();      // an owner is still asked for the name
  await expect(page.locator("#clinics-alert")).toHaveText("Please write your full name."); await expect(page.locator("#own-name")).toBeFocused(); await box(page, "Back").click();

  const request = await playwright.request.newContext(), own = await clinic(request, "Alpha Physio", tag);
  await own("/clinic/staff/invites", "POST", { email, full_name: "Mira Patil", designation: "front_desk" });
  await box(page, "Check again").click();
  await expect(page.locator("#app-section")).toBeVisible({ timeout: 15_000 }); await expect(page.locator(".header-info h1")).toHaveText("Alpha Physio"); await expect(page.locator("#a-avatar")).toHaveText("MP");      // the name that the clinic wrote
  expect((await own("/clinic/staff")).members.find((m: { email: string }) => m.email === email).designation).toBe("front_desk");
  await request.dispose(); expect(errors).toEqual([]);
});

test("already added by the clinic: straight in after creating the account", async ({ page, playwright }) => {
  const { errors, tag } = await start(page), email = `mira.${tag}@example.com`;
  const request = await playwright.request.newContext(), own = await clinic(request, "Beta Rehab", tag);
  await own("/clinic/staff/invites", "POST", { email, full_name: "Mira Patil", designation: "physiotherapist" });
  await choice(page, "My clinic added me").click(); await fill(page, email); await page.locator("#signup-btn").click();
  await expect(page.locator("#app-section")).toBeVisible({ timeout: 15_000 }); await expect(page.locator(".header-info h1")).toHaveText("Beta Rehab");
  await request.dispose(); expect(errors).toEqual([]);
});

test("an owner needs the clinic name; the first Google sign-in asks the same question", async ({ page }) => {
  const { errors, tag } = await start(page);
  await choice(page, "I own a clinic").click(); await fill(page, `own.${tag}@example.com`, "Dr. Own"); await expect(page.locator("#signup-btn")).toBeDisabled();
  await page.locator("#signup-clinic").fill("Own Physio"); await page.locator("#signup-btn").click();
  await expect(page.locator(".cp-top")).toContainText("Set up your clinic", { timeout: 15_000 });

  // Google itself can't be opened here: the server's answer after it is the same, but it says that nobody asked yet
  await page.evaluate(() => (window as any).AuthModule.doLogout()).catch(() => undefined); await page.locator("#goto-signup").click();      // signing out loads the page again
  await page.route("**/api/auth/signup", async (r) => { const a = await r.fetch(), json = await a.json(); json.user.start = "ask"; json.user.full_name = "Dr. Google"; await r.fulfill({ response: a, json }); });
  await choice(page, "My clinic added me").click(); await fill(page, `google.${tag}@example.com`); await page.locator("#signup-btn").click();
  await expect(title(page)).toHaveText("Welcome to Dr. Sakhi"); await shot(page, "5-google");
  await box(page, "My clinic added me").click(); await expect(title(page)).toHaveText("No clinic has added this email yet");
  await box(page, "Set it up").click(); await box(page, "Set up my clinic").click(); await expect(page.locator("#clinics-alert")).toHaveText("Please write the name of your clinic."); await shot(page, "6-own-clinic");
  await expect(page.locator("#own-name")).toHaveCount(0);      // Google gave it
  await box(page, "Back").click(); await box(page, "Set it up").click();
  await page.locator("#own-clinic").fill("Google Physio"); await page.keyboard.press("Enter");
  await expect(page.locator(".cp-top")).toContainText("Set up your clinic", { timeout: 15_000 });
  await expect(page.locator("[data-field='clinic.name'] input")).toHaveValue("Google Physio");
  expect(errors).toEqual([]);
});
