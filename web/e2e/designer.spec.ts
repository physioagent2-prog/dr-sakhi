/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession, localCdn } from "./session";

// PDF and Invoice Design (More): the preview is the real PDF from the server, so what is checked here is that every change on the
// page reaches it, and that designs are saved, used, brought back and never lost. What is printed is tested in the backend.
const APP = "http://127.0.0.1:8001/app/";
const API = "http://127.0.0.1:8001/api";
const SHOTS = process.env.DOC_SHOTS;
test.describe.configure({ timeout: 80_000 });
test.use({ actionTimeout: 10_000 });
const signIn = demoSession(API);
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` }); };
const phone = () => test.info().project.name === "mobile";

async function start(page: Page) {
  const errors: string[] = [], sent: any[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (r.url().endsWith("/preview") && r.url().includes("/documents/")) sent.push(r.postDataJSON()); });
  await localCdn(page);
  const headers = await signIn(page);
  const call = async (path: string, method = "GET", data?: object) => {
    const r = await page.request.fetch(API + path, { method, headers, ...(data ? { data } : {}) });
    expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBe(true);
    return r.status() === 204 ? null : r.json();
  };
  // As on the first day: only the ready-made designs, all documents in the standard one
  const o = await call("/documents");
  for (const [kind, list] of Object.entries<any[]>(o.templates)) for (const t of list) if (t.own) await call(`/documents/${kind}/templates/${t.id}`, "DELETE");
  for (const kind of Object.keys(o.templates)) await call(`/documents/${kind}/active`, "PUT", { template: "standard" });
  await call("/clinic/profile", "PUT", { clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", state: "Gujarat", pincode: "395001", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1 }, staff_counts: { physiotherapists: 1 } });
  const { version } = await call("/clinic/brand");
  await call("/auth/me", "PATCH", { onboarding: { status: "skipped", step: 0, tips_seen: ["tour3-clinic", "tour3-staff", "dashboard", `welcome-${version}`], updated_at: new Date().toISOString() } });
  await page.goto(APP);
  await page.evaluate(() => (window as any).DSShell.openMenu());
  await page.locator("#a-sheet").getByRole("button", { name: /PDF and Invoice Design/ }).click();
  return { call, errors, sent };
}
/** The preview shows the last change. */
const drawn = async (page: Page) => { await page.waitForTimeout(450); await expect(page.locator(".dd-mid.busy")).toHaveCount(0, { timeout: 20_000 }); await expect(page.locator(".dd-mid .dd-page").first()).toBeVisible(); };
const sheet = async (page: Page, name: string) => { if (phone()) await page.locator(".dd-tabs").getByRole("button", { name }).click(); };
const group = async (page: Page, name: string) => { const g = page.locator(".dd-right details", { has: page.locator("summary", { hasText: name }) }); if (!(await g.evaluate((e: HTMLDetailsElement) => e.open))) await g.locator("summary").click(); return g; };
const names = (page: Page) => page.locator(".dd-list .dd-name > span").allTextContents();
const box = (page: Page, id: string) => page.locator(`.dd-mid .dd-box[data-id="${id}"]`);

test("change an invoice, save it as an own design, and go back to the standard one", async ({ page }) => {
  const { call, errors, sent } = await start(page);
  await drawn(page);
  await page.locator(".dd-nav").getByRole("button", { name: "Invoice" }).click();
  await drawn(page);
  await shot(page, "invoice");
  await expect(page.locator(".dd-pn")).toHaveText(/Page 1 of \d/);

  // What an invoice must have is locked and says why
  await sheet(page, "Sections");
  await page.locator('.dd-eye.lock[data-id="totals"]').click();
  await expect(page.getByText("Totals: An invoice must have it.")).toBeVisible();

  // Hide a section, and bring it back
  await expect(box(page, "words")).toHaveCount(1);
  await page.getByRole("switch", { name: "Print Total in words" }).click();
  await drawn(page);
  await expect(box(page, "words")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await drawn(page);
  await expect(box(page, "words")).toHaveCount(1);

  // Order: drag, keyboard
  const before = await names(page), from = before.indexOf("Notes");
  const grip = page.locator('.dd-list li[data-id="notes"] .dd-grip');
  await grip.evaluate((e) => e.scrollIntoView({ block: "center" }));
  const a = (await grip.boundingBox())!, b = (await page.locator('.dd-list li[data-id="payments"]').boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(a.x + 8, b.y + b.height / 2, { steps: 6 }); await page.mouse.move(a.x + 8, b.y + 4, { steps: 3 }); await page.mouse.up();
  expect((await names(page)).indexOf("Notes")).toBe(from - 1);
  await page.locator('.dd-list li[data-id="notes"] .dd-grip').press("ArrowDown");
  expect(await names(page)).toEqual(before);
  await page.getByRole("button", { name: "Move Notes up" }).click();
  expect((await names(page)).indexOf("Notes")).toBe(from - 1);

  // Own text with a field from the list
  await page.getByRole("button", { name: "Add your own text" }).click();
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Thank you, ");
  await page.locator(".dd-right .dd-f", { has: page.locator("textarea") }).getByRole("button", { name: "Insert field" }).click();
  await page.getByRole("searchbox", { name: "Search fields" }).fill("patient");
  await page.getByRole("button", { name: /patient_name/ }).click();
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toHaveValue("Thank you, {{patient_name}}");
  await (await group(page, "Box and border")).getByRole("button", { name: "Light main colour" }).first().click();
  const size = (await group(page, "Text")).getByRole("slider", { name: "Text size" });
  await size.focus(); await size.press("ArrowRight");
  await drawn(page);
  const own = sent.at(-1).design.sections.find((s: any) => s.id.startsWith("custom-"));
  expect(own).toMatchObject({ text: "Thank you, {{patient_name}}", style: { background: "tint", size: 105 } });
  await expect(box(page, own.id)).toHaveCount(1);
  await shot(page, "own-text");

  // A field that isn't there is refused with a reason, and the last good preview stays
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Hello {{blood_group}}");
  await expect(page.locator(".dd-say")).toContainText("There is no placeholder {{blood_group}}");
  await expect(page.locator(".dd-mid .dd-page").first()).toBeVisible();
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Thank you, {{patient_name}}");
  await drawn(page);
  await expect(page.locator(".dd-say")).toBeHidden();

  // Paper and language for the whole document
  await page.getByRole("button", { name: "Close this section" }).click();
  await page.locator(".dd-right").getByRole("combobox", { name: "Paper" }).selectOption({ label: "A5 (half of A4)" });
  await page.locator(".dd-right").getByRole("button", { name: "Landscape" }).click();
  await (await group(page, "Language, dates")).getByRole("combobox", { name: /^Language/ }).selectOption({ label: "मराठी (Marathi)" });
  await drawn(page);
  expect(sent.at(-1).design).toMatchObject({ language: "mr", page: { size: "A5", landscape: true } });
  const paper = (await page.locator(".dd-mid canvas").first().boundingBox())!;
  expect(paper.width).toBeGreaterThan(paper.height);
  await shot(page, "marathi-landscape");

  const title = `Golden invoice ${Date.now()}`;      // the history keeps what earlier runs left

  // Leaving asks first; saving a ready-made design makes an own one that is used from now on
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Leave without saving?" })).toContainText("Invoice");
  await page.getByRole("button", { name: "Stay here" }).click();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill(title);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".dd-tpl b")).toHaveText(title);
  await expect(page.locator(".dd-bar .ds-pill")).toHaveText("In use");
  let o = await call("/documents");
  const saved = o.templates.invoice.find((t: any) => t.own);
  expect(o.active.invoice).toBe(saved.id);
  expect((await call(`/documents/invoice/templates/${saved.id}`)).design).toMatchObject({ language: "mr", page: { size: "A5", landscape: true } });

  // A second save keeps the first version, which is compared and restored
  await page.locator(".dd-right").getByRole("combobox", { name: "Paper" }).selectOption({ label: "Letter" });
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.locator(".dd-bar .ds-pill")).toHaveText("In use");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: /Earlier versions/ }).click();
  const earlier = page.locator(".dd-hist li", { hasText: title });
  await expect(earlier).toHaveCount(1);
  await earlier.getByRole("button", { name: "Compare" }).click();
  await expect(page.locator(".dd-diff")).toHaveText("What is different: Page");
  await expect(page.locator(".dd-over .dd-page")).not.toHaveCount(0);
  await expect(page.locator(".dd-over .dd-side").last().locator("canvas").first()).toBeVisible();
  await expect(page.locator(".dd-over .dd-side").first().locator("canvas").first()).toBeVisible();
  await shot(page, "compare");
  await page.getByRole("button", { name: "Close the preview" }).click();
  await earlier.getByRole("button", { name: "Restore" }).click();
  await page.getByRole("dialog", { name: "Restore this version?" }).getByRole("button", { name: "Restore" }).click();
  await drawn(page);
  expect((await call(`/documents/invoice/templates/${saved.id}`)).design.page.size).toBe("A5");

  // Preview before download, then the file
  await page.getByRole("button", { name: "More actions" }).click();
  await page.locator(".dd-dlg").getByRole("button", { name: /Preview PDF/ }).click();
  await expect(page.locator(".dd-over canvas").first()).toBeVisible();
  const file = page.waitForEvent("download");
  await page.locator(".dd-over").getByRole("button", { name: "Download sample PDF" }).click();
  expect((await file).suggestedFilename()).toBe("sample-invoice.pdf");
  await page.getByRole("button", { name: "Close the preview" }).click();

  // Back to standard: asked first, and nothing is deleted
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: /Reset to Standard/ }).click();
  await page.getByRole("dialog", { name: "Reset to Standard?" }).getByRole("button", { name: "Reset to Standard" }).click();
  await expect(page.locator(".dd-tpl b")).toHaveText("Standard");
  o = await call("/documents");
  expect(o.active.invoice).toBe("standard");
  expect(o.templates.invoice.some((t: any) => t.name === title)).toBe(true);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("#dd-root")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("templates: preview, use, duplicate, rename, delete", async ({ page }) => {
  const { call, errors } = await start(page);
  await drawn(page);
  await page.locator(".dd-tpl").click();
  await expect(page.locator(".dd-t")).toHaveCount(7);
  await expect(page.locator(".dd-thumb img").first()).toBeVisible({ timeout: 20_000 });
  const card = (name: string) => page.locator(".dd-t", { has: page.locator(".dd-ti b", { hasText: new RegExp(`^${name}$`) }) });
  await card("Premium Healthcare").getByRole("button", { name: "Use This Template" }).click();
  await expect(card("Premium Healthcare").locator(".ds-pill")).toHaveText("In use");
  expect((await call("/documents")).active.treatment).toBe("premium");
  await card("Premium Healthcare").getByRole("button", { name: /^Preview/ }).click();
  await expect(page.locator(".dd-over canvas").first()).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await card("Premium Healthcare").getByRole("button", { name: /^More/ }).click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await card("Premium Healthcare copy").getByRole("button", { name: /^More/ }).click();
  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Knee plan");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card("Knee plan")).toBeVisible();
  await card("Knee plan").getByRole("button", { name: "Use This Template" }).click();
  await expect(card("Knee plan").locator(".ds-pill")).toHaveText("In use");
  await shot(page, "templates");
  await card("Knee plan").getByRole("button", { name: /^More/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("dialog", { name: "Delete Knee plan?" })).toContainText("It is in use");
  await page.getByRole("dialog", { name: "Delete Knee plan?" }).getByRole("button", { name: "Delete" }).click();
  await expect(card("Knee plan")).toHaveCount(0);
  expect((await call("/documents")).active.treatment).toBe("standard");
  await card("Compact Printer-Friendly").getByRole("button", { name: "Customize" }).click();
  await drawn(page);
  await expect(page.locator(".dd-tpl b")).toHaveText("Compact Printer-Friendly");
  await expect(page.locator(".dd-bar .ds-pill")).toHaveText("Not in use");
  expect(errors).toEqual([]);
});

test("branding, signature, stamp and exercise pictures", async ({ page }) => {
  const { call, errors, sent } = await start(page);
  const nav = page.locator(".dd-nav");
  await drawn(page);
  await nav.getByRole("button", { name: "Branding" }).click();
  await drawn(page);
  await sheet(page, "Branding");
  await page.getByRole("textbox", { name: "Tagline" }).fill("Move freely");
  await (await group(page, "Colours")).getByLabel("Main colour: any colour").fill("#204080");
  await drawn(page);
  expect(sent.at(-1).branding).toMatchObject({ tagline: "Move freely", primary: "#204080" });
  await shot(page, "branding");
  await nav.getByRole("button", { name: "Receipt" }).click();
  await expect(page.getByRole("dialog", { name: "Save the branding?" })).toBeVisible();
  await page.getByRole("button", { name: "Stay here" }).click();
  await page.locator(".dd-acts, #dd-main-acts").getByRole("button", { name: /^Apply/ }).and(page.locator(":visible")).click();
  await page.locator(".dd-dlg").getByRole("button", { name: "Apply Branding to All Documents" }).click();
  await expect(page.getByRole("dialog", { name: /Apply branding/ })).toHaveCount(0);
  expect((await call("/documents")).branding).toMatchObject({ tagline: "Move freely", primary: "#204080" });

  await nav.getByRole("button", { name: "Signature and pictures" }).click();
  await page.getByRole("button", { name: "Draw it here" }).click();
  await page.getByRole("button", { name: "Save signature" }).click();
  await expect(page.locator(".dd-err")).toHaveText("Sign in the white box first.");
  const ink = (await page.locator("#dd-ink").boundingBox())!;
  await page.mouse.move(ink.x + 40, ink.y + 90); await page.mouse.down();
  await page.mouse.move(ink.x + 120, ink.y + 30, { steps: 5 }); await page.mouse.move(ink.x + 200, ink.y + 100, { steps: 5 }); await page.mouse.move(ink.x + 280, ink.y + 40, { steps: 5 }); await page.mouse.up();
  await page.getByRole("button", { name: "Save signature" }).click();
  await expect(page.locator('[data-pic="signature"] img')).toBeVisible();
  const png = Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 400; const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, 400, 400); x.strokeStyle = "#1a2a8a"; x.lineWidth = 14; x.beginPath(); x.arc(200, 200, 150, 0, 7); x.stroke(); return c.toDataURL("image/png").split(",")[1]; }), "base64");
  const picture = { name: "p.png", mimeType: "image/png", buffer: png };
  await page.locator('[data-file="stamp"]').setInputFiles(picture);
  await expect(page.locator('[data-pic="stamp"] img')).toBeVisible();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("textbox", { name: /^Name/ }).fill("Heel slide");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".dd-err")).toHaveText("Add a picture or the link of a video.");
  await page.locator('[data-file="exercise"]').setInputFiles(picture);
  await expect(page.locator("#dd-exi img")).toBeVisible();
  await page.getByRole("textbox", { name: "Link of the video" }).fill("https://youtu.be/abc123");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".dd-exs li")).toContainText("Picture and Video");
  await expect(page.locator(".dd-exs img")).toBeVisible();
  await shot(page, "signature");
  expect((await call("/documents")).has).toMatchObject({ signature: true, stamp: true });

  // Leave the clinic as it was
  await page.getByRole("button", { name: "Remove Heel slide" }).click();
  await page.getByRole("dialog", { name: "Remove this exercise?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator(".dd-exs li")).toHaveCount(0);
  await call("/documents/signature", "DELETE"); await call("/documents/pictures/stamp", "DELETE");
  const { branding } = await call("/documents");
  await call("/documents/branding", "PUT", { ...branding, tagline: "", primary: "" });
  expect(errors).toEqual([]);
});

test("a doctor sees the designs and their own signature, and changes nothing else", async ({ page }) => {
  await page.route("**/api/documents", async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...(await a.json()), can_edit: false, is_owner: false } }); });
  const { errors } = await start(page);
  await drawn(page);
  await expect(page.locator(".dd-left, .dd-right, .dd-tabs").and(page.locator(":visible"))).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Save Changes|Branding|More actions/ })).toHaveCount(0);
  await expect(page.locator(".dd-box")).toHaveCount(0);
  await page.locator(".dd-nav").getByRole("button", { name: "My signature" }).click();
  await expect(page.getByRole("heading", { name: "My signature" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Clinic stamp" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#dd-root")).toHaveCount(0);
  expect(errors).toEqual([]);
});
