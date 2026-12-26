/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { call, clinic, elsewhere, enter, PASSWORD } from "./session";

// One place for the team: the last page of the Clinic Profile. Whoever is added there signs in with their email and has access.
const APP = "http://127.0.0.1:8001/app/";
const SHOTS = process.env.TX_SHOTS;
test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 10_000, ...(SHOTS ? { deviceScaleFactor: 2 } : {}) });
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-tm-${name}.png` }); } };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => { const b = document.querySelector(".cp-body")!; return b.scrollWidth - b.clientWidth; })).toBeLessThanOrEqual(0);
const calm = { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard"], updated_at: new Date().toISOString() } };
const row = (page: Page, name: string) => page.locator(".tm-box .sa-row", { hasText: name });
const box = (page: Page) => page.locator(".pg-ask");
const menu = async (page: Page, tour: string) => { await page.locator("#a-avatar").click(); await page.locator(`#a-sheet [data-tour=${tour}]`).click(); };
const welcome = (page: Page) => page.addLocatorHandler(page.locator(".bw-hello:not(.bye)"), (hello) => hello.getByRole("button").click());

test("the Team page of the clinic profile gives, changes and ends access", async ({ page, browser, playwright }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const request = await playwright.request.newContext(), tag = `${test.info().project.name}${Date.now() % 1e6}`;
  const own = await clinic(request, "Team Clinic", tag); await own("/auth/me", "PATCH", calm);
  const saved = await own("/clinic/profile");
  await own("/clinic/profile", "PUT", { ...saved, staff: [{ name: "Dr. Riya Shah", role: "Physiotherapist", qualification: "MPT Ortho", experience_years: 5 },
    { name: "Kiran Rao", role: "Receptionist", email: `kiran.${tag}@example.com` }, { name: "Ramu Das", role: "Support staff" }] });
  await welcome(page); await page.goto(APP); await enter(page, `Team.${tag}@example.com`);
  await expect(page.locator("#app-section")).toBeVisible(); await expect(page.locator(".bw-hello")).toHaveCount(0);

  // Not under More any more
  await page.locator("#a-avatar").click(); await expect(page.locator("#a-sheet .it").filter({ hasText: /^Team/ })).toHaveCount(0); await shot(page, "1-more");
  await page.locator("#a-sheet [data-tour=menu-clinic]").click();
  await page.getByRole("button", { name: "✎ Edit Profile" }).click(); await page.locator(".cp-steps [data-goto='5']").click();
  await expect(page.locator(".cp-top b")).toHaveText("Workforce"); await expect(row(page, "Dr. Team")).toContainText("Clinic owner");
  await expect(page.locator(".cp-head")).toContainText("How many people work at the clinic. Add named staff now or later."); await expect(page.locator(".cp-head")).toContainText("Fields marked * are required");
  await expect(page.locator(".cp-body .cp-card h3")).toHaveText([/^Team size/, "Team details"]);
  await expect(row(page, "Riya Shah")).toContainText("Physiotherapist · MPT Ortho · 5 years"); await noSideScroll(page); await shot(page, "2-team"); await page.locator(".cp-team").scrollIntoViewIfNeeded(); await shot(page, "2-team-details");

  // The old list: nobody has access until it is given, one by one, and never without an email
  await expect(row(page, "Riya Shah").getByRole("button", { name: "Add email" })).toBeVisible();
  await expect(row(page, "Kiran Rao").getByRole("button", { name: "Give access" })).toBeVisible();
  await row(page, "Riya Shah").getByRole("button", { name: "Add email" }).click();
  await expect(box(page)).toContainText("Email they will sign in with"); await expect(box(page).locator("[name=email]")).toBeFocused();
  await box(page).locator("[type=submit]").click(); await expect(box(page).getByRole("alert")).toHaveText("Please write the email they will sign in with."); await shot(page, "3-give");
  const riya = `riya.${tag}@example.com`;
  await box(page).locator("[name=email]").fill(riya); await box(page).locator("[type=submit]").click();
  await expect(box(page)).toContainText("Dr. Riya Shah is added"); await box(page).getByRole("button", { name: "Done" }).click();
  await expect(row(page, "Riya Shah").getByRole("button", { name: "Tell them" })).toBeVisible(); await expect(row(page, "Riya Shah").getByRole("button", { name: "Add email" })).toHaveCount(0);

  // Somebody new, corrected before they came
  await page.getByRole("button", { name: "Add a staff member" }).click();
  await box(page).locator("[name=full_name]").fill("Simran"); await box(page).locator("[name=email]").fill(`simran.${tag}@example.com`);
  await box(page).locator("[name=designation]").selectOption("front_desk"); await box(page).locator("[type=submit]").click(); await box(page).getByRole("button", { name: "Done" }).click();
  await row(page, "Simran").getByRole("button", { name: "Edit" }).click(); await expect(box(page).locator("[name=email]")).not.toBeEditable();
  await box(page).locator("[name=qualification]").fill("BCom"); await box(page).locator("[type=submit]").click(); await expect(row(page, "Simran")).toContainText("Front desk · BCom");

  // A name that is not needed any more; saving the page afterwards works and asks nobody to sign in again
  await row(page, "Ramu Das").getByRole("button", { name: "Remove" }).click(); await box(page).locator("[type=submit]").click(); await expect(row(page, "Ramu Das")).toHaveCount(0);
  await page.locator("[data-inc='staff_counts.receptionists'][data-d='1']").click(); await expect(row(page, "Simran")).toBeVisible();
  await page.getByRole("button", { name: "Save Changes" }).click(); await expect(page.getByText("Clinic profile updated")).toBeVisible(); await expect(page.locator(".bw-again")).toHaveCount(0);

  // They sign up with that email and are in, with the access of their designation
  const other = await browser.newContext(test.info().project.use), staff = await other.newPage(); await welcome(staff);
  await call(staff.request, "", "/auth/signup", "POST", { email: `simran.${tag}@example.com`, password: PASSWORD, full_name: "Simran" });
  await staff.goto(APP); await expect(staff.locator(".sp-form")).toBeVisible(); await staff.evaluate(() => (window as any).Page.closeAll());
  if (await staff.locator(".ds-tour-x").isVisible().catch(() => false)) await staff.locator(".ds-tour-x").click();
  await expect(staff.locator(".header-info h1")).toHaveText("Team Clinic"); await expect(staff.locator("#a-avatar")).toHaveText("S");
  await expect(staff.locator('#a-nav [data-go="register"]')).toBeVisible(); await expect(staff.locator('#a-nav [data-go="assessment"]')).toBeHidden();
  await expect(staff.locator("#a-sheet [data-tour=menu-clinic]")).toHaveCount(0);

  // "Add or remove staff" in Staff Access opens the same page, and goes back to where it was
  await menu(page, "menu-access"); await page.getByRole("button", { name: "Add or remove staff" }).click();
  await expect(page.locator(".cp-top b")).toHaveText("Workforce"); await expect(page.locator(".pg")).toHaveCount(0);
  await row(page, "Simran").getByRole("button", { name: "Edit" }).click(); await box(page).locator("[name=designation]").selectOption("physiotherapist");
  await box(page).locator("[name=experience_years]").fill("2"); await box(page).locator("[type=submit]").click(); await expect(row(page, "Simran")).toContainText("Physiotherapist · BCom · 2 years"); await shot(page, "4-changed");
  await staff.waitForTimeout(4200); await staff.mouse.click(5, 300); await expect(staff.locator('#a-nav [data-go="assessment"]')).toBeVisible({ timeout: 35_000 });      // works at once, without signing in
  await row(page, "Simran").getByRole("button", { name: "Remove" }).click(); await box(page).locator("[type=submit]").click(); await expect(row(page, "Simran")).toHaveCount(0);
  await staff.waitForTimeout(4200); await staff.mouse.click(5, 300); await expect(staff.locator("#login-alert")).toContainText("Your access to Team Clinic was removed", { timeout: 35_000 });
  await page.locator(".cp-top").getByRole("button", { name: "Close" }).click(); await expect(page.locator(".pg-tt b")).toHaveText("Staff Access & Permissions");
  await other.close(); await request.dispose();
  expect(errors).toEqual([]);
});

test("the team can be added while the clinic is set up for the first time", async ({ page }) => {
  const tag = `${test.info().project.name}${Date.now() % 1e6}`, email = `new.${tag}@example.com`;
  await page.context().setExtraHTTPHeaders(elsewhere());
  const token = (await call(page.request, "", "/auth/signup", "POST", { email, password: PASSWORD, full_name: "Dr. New Owner", clinic_name: "New Clinic" })).access_token;
  await call(page.request, token, "/clinic/profile/draft", "PUT", { clinic: { name: "New Clinic", type: "Physiotherapy clinic", address: "1 Lake Road", city: "Surat", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Sports"] }, infrastructure: { treatment_rooms: 1 }, onboarding_step: 5 });
  await page.goto(APP); await expect(page.locator(".cp-top b")).toHaveText("Workforce"); await expect(page.locator(".bw-hello")).toHaveCount(0);
  await page.getByRole("button", { name: "Add a staff member" }).click();
  await box(page).locator("[name=full_name]").fill("Asha Desk"); await box(page).locator("[name=email]").fill(`asha.${tag}@example.com`); await box(page).locator("[type=submit]").click();
  await box(page).getByRole("button", { name: "Done" }).click(); await expect(row(page, "Asha Desk")).toContainText("Front desk");
  await page.locator("[data-inc='staff_counts.physiotherapists'][data-d='1']").click(); await expect(row(page, "Asha Desk")).toBeVisible();
  await page.getByRole("button", { name: "Save Clinic Profile" }).click();
  await expect(page.locator(".bw-again")).toContainText("Your clinic details are saved."); await expect(page.locator(".bw-again")).toContainText("Please sign in once more, and your clinic will be ready for you."); await shot(page, "5-saved");
  const asha = await call(page.request, "", "/auth/signup", "POST", { email: `asha.${tag}@example.com`, password: PASSWORD, full_name: "Asha" });
  expect((await call(page.request, asha.access_token, "/staff/me")).clinic.name).toBe("New Clinic");
});
