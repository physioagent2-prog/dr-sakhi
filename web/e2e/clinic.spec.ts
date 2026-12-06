import { expect, test, type Page } from "@playwright/test";

async function loginAsDemo(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@example.com");
  await page.getByLabel("Password").fill("Demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Good");
}

/** A future date that differs on every run, so tests also pass against a database that keeps data. */
function uniqueFutureDate(): string {
  const d = new Date(Date.UTC(2031, 0, 1) + (Math.floor(Date.now() / 1000) % 3000) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function openNav(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("navigation").getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("shows an error for a wrong password", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@example.com");
  await page.getByLabel("Password").fill("wrongpass1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Incorrect email or password. Please try again.");
});

test("dashboard shows seeded schedule", async ({ page }) => {
  await loginAsDemo(page);
  await expect(page.getByText("Today's appointments")).toBeVisible();
  await expect(page.getByRole("link", { name: "Asha Mehta" }).first()).toBeVisible();
});

test("add a patient, book a session and save an assessment", async ({ page }, testInfo) => {
  const name = `Test Patient ${testInfo.project.name} ${Date.now()}`;
  await loginAsDemo(page);
  await openNav(page, "Patients");

  await page.getByRole("button", { name: "+ New patient" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill(name);
  await dialog.getByLabel("Phone").fill("+91 90000 00000");
  await dialog.getByLabel("Gender").selectOption("Female");
  await dialog.getByRole("button", { name: "Add patient" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  await page.getByRole("button", { name: "+ Book session" }).click();
  const booking = page.getByRole("dialog");
  // pick a far-future unique slot so desktop and mobile runs never clash
  const minute = String(testInfo.project.name === "mobile" ? 30 : 15);
  await booking.getByLabel("Date").fill(uniqueFutureDate());
  await booking.getByLabel("Time").fill(`08:${minute}`);
  await booking.getByRole("button", { name: "Book" }).click();
  await expect(page.getByText("Session 1 · Initial Assessment")).toBeVisible();

  await page.getByRole("tab", { name: "Assessment" }).click();
  await page.getByLabel("Chief complaint").fill("Lower back pain after lifting");
  await page.getByRole("button", { name: "Sharp" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();

  await page.reload();
  await page.getByRole("tab", { name: "Assessment" }).click();
  await expect(page.getByLabel("Chief complaint")).toHaveValue("Lower back pain after lifting");
});

test("cancel and restore an appointment", async ({ page }) => {
  await loginAsDemo(page);
  await openNav(page, "Appointments");
  await page.getByRole("button", { name: "+ Book appointment" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Patient").selectOption({ label: "Meera Iyer · +91 98250 33333" });
  const slot = `${String(Math.floor(Math.random() * 10) + 10)}:${Math.random() < 0.5 ? "05" : "35"}`;
  await dialog.getByLabel("Date").fill("2032-06-01");
  await dialog.getByLabel("Time").fill(slot);
  await dialog.getByRole("button", { name: "Book" }).click();
  await expect(dialog).toBeHidden();

  const row = page.locator(".day-group").filter({ hasText: /2032/ }).getByRole("listitem").filter({ hasText: "Meera Iyer" });
  await row.first().getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel appointment" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await openNav(page, "Trash");
  const item = page.getByRole("listitem").filter({ hasText: "Meera Iyer" }).filter({ hasText: /2032/ });
  await expect(item.first()).toBeVisible();
  await item.first().getByRole("button", { name: "Restore" }).click();
  await expect(item).toHaveCount(0);
});
