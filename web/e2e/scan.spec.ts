/// <reference lib="dom" />
import { expect, test, type Cookie, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

// "Scan paper" in the clinic app (frontend/, served by the backend at /app/), with a simulated camera: a canvas that
// shows a sheet on a dark desk. The page finding, the reading and the saving are all the real thing.
const APP = "http://127.0.0.1:8000/app/";
const SHOTS = process.env.SCAN_SHOTS;

test.describe.configure({ timeout: 120_000 });
test.beforeEach(({}, info) => test.skip(info.project.name !== "mobile", "the scanner is tested at phone size"));

const PAGE1 = ["#SAKHI PHYSIO CARE", "Patient Name: Asha Mehta", "Chief Complaint: Right shoulder pain while lifting", "Onset of Symptoms: Gradual",
  "Pain Intensity (0-10): 7/10", "Pain Type: Sharp, radiating", "Associated Symptoms: Tingling, no numbness", "Posture: Forward head"];
const PAGE2 = ["#Range of Motion", "Shoulder|110|130|Severe", "Elbow|135|140|", "Special Tests: Hawkins positive", "Functional Limitations: Lifting, combing hair", "MMT: Deltoid 3+/5"];

async function simulatedCamera(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    const c = document.createElement("canvas"); c.width = 1080; c.height = 1440;
    const x = c.getContext("2d")!;
    w.sheet = (lines: string[]) => {
      const s = document.createElement("canvas"); s.width = 1240; s.height = 1754;
      const g = s.getContext("2d")!; g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, 1240, 1754);
      lines.forEach((l, i) => {
        const y = 170 + i * 120; g.fillStyle = "#1b1b2b"; g.font = l[0] === "#" ? "bold 46px Arial" : "36px Arial";
        l.replace("#", "").split("|").forEach((t, n) => g.fillText(t, 90 + n * 280, y));
      });
      return s;
    };
    w.lay = (lines: string[] | null) => { w.now = lines && w.sheet(lines); };
    let t = 0;
    const draw = () => {
      t++; const e = x.createLinearGradient(0, 0, 1080, 1440); e.addColorStop(0, "#5b4634"); e.addColorStop(1, "#2f241b");
      x.fillStyle = e; x.fillRect(0, 0, 1080, 1440);
      if (w.now) { x.save(); x.translate(540 + Math.sin(t / 5) * 2, 720); x.rotate(0.035); x.drawImage(w.now, -440, -622, 880, 1245); x.restore(); }
    };
    setInterval(draw, 50); draw();
    w.cameraMode = "ok";
    navigator.mediaDevices.getUserMedia = async () => {
      if (w.cameraMode !== "ok") throw new DOMException("no", w.cameraMode);
      return c.captureStream(20);
    };
  });
  const dir = process.env.SCAN_CDN_DIR;   // a folder with the same npm packages, for machines that can't reach the CDN
  if (dir) await page.context().route("https://cdn.jsdelivr.net/npm/**", (r) => {
    const f = path.join(dir, new URL(r.request().url()).pathname.replace("/npm/", "").replace(/^(@?[^@]+)@[^/]+\//, "$1/"));
    return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), headers: { "access-control-allow-origin": "*", "content-type": f.endsWith(".wasm") ? "application/wasm" : "text/javascript" } }) : r.abort();
  });
}

const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

// One sign-in for the whole file (the server allows ten in 15 minutes); each test hands its session on to the next.
let signedIn: Cookie[] | null = null;
test.afterEach(async ({ context }) => { const c = await context.cookies(); if (c.length) signedIn = c; });

/** Signs in to the demo clinic, adds a new patient and opens Assess for them. */
async function openAssess(page: Page, patient = "Asha Mehta") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await simulatedCamera(page);
  const api = "http://127.0.0.1:8000/api";
  if (signedIn) await page.context().addCookies(signedIn);
  const signIn = signedIn ? await page.request.post(`${api}/auth/refresh`, { headers: { "X-Requested-With": "drsakhi" } })
    : await page.request.post(`${api}/auth/login`, { data: { email: "demo@example.com", password: "Demo1234" } });
  expect(signIn.ok(), await signIn.text()).toBe(true);
  const auth = { Authorization: `Bearer ${(await signIn.json()).access_token}` };
  const p = await (await page.request.post(`${api}/patients`, { headers: auth, data: { full_name: patient, gender: "Female", phone: `9${String(Date.now()).slice(-9)}` } })).json();
  // Clinic setup and the first-time tour have their own tests; mark both as done here.
  const setUp = await page.request.put(`${api}/clinic/profile`, { headers: auth, data: {
    clinic: { name: "Sakhi Physio", type: "Physiotherapy clinic", address: "12 MG Road", city: "Pune", phone: "+91 98765 43210", working_days: ["Mon"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"], custom: [] }, infrastructure: { treatment_rooms: 1, amenities: [] }, equipment: [], staff_counts: { physiotherapists: 1 }, staff: [],
    home_visit: { available: false }, capacity: { patients_per_day: 10, session_duration_mins: 45 } } });
  expect(setUp.ok()).toBe(true);
  await page.request.patch(`${api}/auth/me`, { headers: auth, data: { onboarding: { status: "skipped", step: 0, tips_seen: ["assessment"], updated_at: new Date().toISOString() } } });
  await page.goto(APP);
  await page.waitForSelector("#app-section", { state: "visible" });
  await page.evaluate((id) => (window as any).addAssessmentFor(id, 1), p.id);
  await expect(page.locator("#mode-btn-scan")).toBeVisible();
  return { patient: p, auth, api, errors };
}
const latest = async (page: Page, c: any) => (await (await page.request.get(`${c.api}/patients/${c.patient.id}/assessments/latest?session_number=1`, { headers: c.auth })).json());

test("camera: two pages are captured by themselves, read, checked, saved, and the originals kept", async ({ page }) => {
  const c = await openAssess(page);
  await shot(page, "1-choose");
  await page.click("#mode-btn-scan");
  await expect(page.locator("#scan-hint")).toHaveText("Point the camera at the sheet", { timeout: 30_000 });
  await shot(page, "2-camera-searching");
  await page.evaluate((l) => (window as any).lay(l), PAGE1);
  await expect(page.locator("#scan-strip .scan-thumb")).toHaveCount(1, { timeout: 30_000 });
  await shot(page, "3-page-captured");
  await page.waitForTimeout(2500);                                     // the same sheet stays put: no second capture
  await expect(page.locator("#scan-strip .scan-thumb")).toHaveCount(1);
  await page.evaluate(() => (window as any).lay(null)); await page.waitForTimeout(700);
  await page.evaluate((l) => (window as any).lay(l), PAGE1);             // the same sheet again: recognised
  await expect(page.locator("#scan-hint")).toHaveText("This page is already captured", { timeout: 15_000 });
  await page.evaluate((l) => (window as any).lay(l), PAGE2);             // the next page, in exactly the same place
  await expect(page.locator("#scan-strip .scan-thumb")).toHaveCount(2, { timeout: 15_000 });
  await page.waitForTimeout(1200); await shot(page, "4-two-pages");

  await page.click("#scan-go");
  await shot(page, "5-reading");
  await expect(page.locator("#scan-review [data-do=apply]")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(400); await shot(page, "6-check");
  const card = (k: string) => page.locator(`.scan-card[data-key=${k}]`);
  await expect(card("chief_complaint").locator("textarea")).toHaveValue("Right shoulder pain while lifting");
  await expect(card("pain_intensity").locator("select")).toHaveValue("7");
  await expect(card("associated_symptoms").locator("[aria-pressed=true]")).toHaveText(["Tingling"]);
  await expect(card("associated_symptoms").locator("input")).toHaveValue("no numbness");
  await expect(card("rom").locator("tbody tr")).toHaveCount(2);
  await expect(page.locator("#scan-notes")).toHaveValue(/^MMT: ?Deltoid ?3\+\/5$/);
  await card("rom").scrollIntoViewIfNeeded(); await shot(page, "7-check-rom");
  await card("chief_complaint").locator("textarea").fill("Right shoulder pain while lifting overhead");   // the doctor corrects
  await page.click("[data-do=apply]");

  await expect(page.locator("#as-complaint")).toHaveValue("Right shoulder pain while lifting overhead");
  await expect(page.locator("#pain-val-display")).toHaveText("7/10");
  await expect(page.locator("#as-scan-panel")).toContainText("2 scanned pages", { timeout: 20_000 });
  await page.waitForTimeout(900); await shot(page, "8-form");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("completed", { timeout: 10_000 });
  await expect(page.locator("#as-existing-banner")).toContainText("scanned sheet");
  const a = await latest(page, c);
  expect(a).toMatchObject({ entry_mode: "scan", status: "completed", chief_complaint: "Right shoulder pain while lifting overhead", onset: "Gradual", pain_score: 7, special_tests: "Hawkins positive" });
  expect(a.pain_types).toEqual(["Sharp", "Radiating"]);
  expect(a.extra.rom.find((r: any) => r.joint === "Shoulder")).toMatchObject({ active: "110", passive: "130", pain: "Severe" });
  expect(a.extra.rom.find((r: any) => r.joint === "Elbow")).toMatchObject({ active: "135", passive: "140", pain: "Not noted" });
  expect(a.transcript).toMatch(/MMT: ?Deltoid ?3\+\/5/);
  expect(a.transcript.match(/MMT/g)).toHaveLength(1);
  expect(JSON.stringify(a)).not.toContain("Patient Name");

  const scans = await (await page.request.get(`${c.api}/patients/${c.patient.id}/scans`, { headers: c.auth })).json();
  expect(scans).toHaveLength(1);
  expect(scans[0].saved_pages).toEqual([1, 2]);
  await page.click("#as-scan-panel [data-p=view]");
  await expect(page.locator(".scan-saved figure img")).toHaveCount(2);
  await shot(page, "9-kept-pages");
  await page.click(".scan-saved .scan-ib");
  expect(c.errors).toEqual([]);
});

test("pages: manual capture, reorder, retake, delete, and Back never loses pages silently", async ({ page }) => {
  const c = await openAssess(page);
  await page.click("#mode-btn-scan");
  await expect(page.locator("#scan-hint")).toHaveText("Point the camera at the sheet", { timeout: 30_000 });
  const shutter = async () => (await page.locator("#scan-shutter").boundingBox())!;
  const upright = page.viewportSize()!;
  await page.setViewportSize({ width: 800, height: 380 });                 // phone turned sideways: controls on the right, all on screen
  await expect(page.locator("#scan-ui")).toHaveClass(/sideways/);
  await page.waitForTimeout(300); await shot(page, "15-sideways");
  expect((await shutter()).x).toBeGreaterThan(600); expect((await shutter()).y + (await shutter()).height).toBeLessThan(380);
  await page.setViewportSize(upright);
  await expect(page.locator("#scan-ui")).not.toHaveClass(/sideways/);
  await page.click("#scan-auto");
  await page.evaluate((l) => (window as any).lay(l), PAGE2); await page.waitForTimeout(1500);
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(0);       // automatic capture is off
  await page.click("#scan-shutter");
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(1);
  await page.evaluate((l) => (window as any).lay(l), PAGE1); await page.waitForTimeout(600);
  await page.click("#scan-shutter");
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(2);
  const second = await page.locator(".scan-strip img").nth(1).getAttribute("src");
  await page.locator(".scan-strip .scan-thumb").nth(1).click();
  await page.waitForTimeout(300); await shot(page, "10-page-preview");
  await page.click("[data-do=earlier]");
  await page.goBack();                                                    // the phone's Back button: to the camera, pages kept
  await expect(page.locator("#scan-camera")).toBeVisible();
  expect(await page.locator(".scan-strip img").first().getAttribute("src")).toBe(second);
  await page.locator(".scan-strip .scan-thumb").first().click();
  await page.click("[data-do=retake]");
  await expect(page.locator("#scan-hint")).toContainText("Retaking page 1");
  await expect(page.locator("#scan-shutter")).toBeEnabled(); await page.waitForTimeout(500);
  await page.click("#scan-shutter");
  await expect(page.locator("#scan-hint")).toContainText("Page 1 replaced");
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(2);
  expect(await page.locator(".scan-strip img").first().getAttribute("src")).not.toBe(second);
  await page.locator(".scan-strip .scan-thumb").nth(1).click();
  await page.click("[data-do=delete]"); await page.click("[data-do=back]");
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(1);
  await page.goBack();
  await expect(page.locator(".scan-ask")).toContainText("Discard this page?");
  await page.locator(".scan-ask button", { hasText: "Discard" }).click();
  await expect(page.locator("#scan-ui")).toBeHidden();
  await expect(page.locator("#assessment")).toBeVisible();
  expect(await latest(page, c)).toBeNull();
  expect(c.errors).toEqual([]);
});

function pdf(pages: string[][]): Buffer {      // a small two-page PDF, written by hand
  const objs: string[] = []; const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objs.push("<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Kids[${kids}]/Count ${pages.length}>>`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>");
  pages.forEach((lines, i) => {
    const s = lines.map((l, n) => l.replace("#", "").split("|").map((t, k) => `BT /F1 15 Tf ${50 + k * 130} ${770 - n * 48} Td (${t.replace(/([()\\])/g, "\\$1")}) Tj ET`).join("\n")).join("\n");
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`);
  });
  let out = "%PDF-1.4\n"; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

test("upload: PDF without the camera, wrong patient warning, and a missing pain score is never made up", async ({ page }) => {
  const c = await openAssess(page, "Ravi Shah");
  await page.evaluate(() => { (window as any).cameraMode = "NotAllowedError"; });
  await page.click("#mode-btn-scan");
  await expect(page.locator("#scan-off")).toContainText("Camera permission is off");
  await shot(page, "11-no-camera");
  await page.setInputFiles("#scan-file", [
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "sheet.pdf", mimeType: "application/pdf", buffer: pdf([PAGE1.filter((l) => !l.startsWith("Pain Intensity")), PAGE2]) },
  ]);
  await expect(page.locator(".scan-ask")).toContainText("notes.txt is not a photo or PDF", { timeout: 30_000 });
  await page.locator(".scan-ask button").click();
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(2);
  await page.click("#scan-go");
  await expect(page.locator("[data-do=apply]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".scan-alert.err")).toContainText("Asha Mehta");
  await expect(page.locator(".scan-missing")).toContainText("Pain intensity");
  await shot(page, "12-wrong-patient");
  await page.click("[data-do=apply]");
  await expect(page.locator("#as-pain-check")).toBeVisible();
  await page.evaluate(() => (window as any).saveAssessment());
  await page.waitForTimeout(800);
  expect(await latest(page, c)).toBeNull();                              // completing waits for the doctor's score
  await shot(page, "13-set-pain");
  await page.evaluate(() => (window as any).saveAssessment("draft"));
  await expect(page.locator("#as-existing-banner")).toContainText("draft", { timeout: 10_000 });
  expect(await latest(page, c)).toMatchObject({ status: "draft", pain_score: 0, extra: { pain_intensity: "", needs_check: ["pain_intensity"] } });
  await expect(page.locator("#as-pain-check")).toBeVisible();              // still asked for after the draft is reopened
  await page.locator("#as-pain-slider").fill("4");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("completed", { timeout: 10_000 });
  const a = await latest(page, c);
  expect(a.pain_score).toBe(4); expect(a.extra.needs_check).toBeUndefined();
  expect(c.errors).toEqual([]);
});

test("a second scan asks before replacing, and the form and voice notes work as before", async ({ page }) => {
  const c = await openAssess(page);
  await page.click("#mode-btn-manual");                                   // manual, exactly as before
  await page.fill("#as-complaint", "Neck pain");
  await page.locator('[name="as-pain-type"][value="Dull"]').check();
  await page.locator('#as-rom-tbody tr[data-joint="Neck"] .rom-active').fill("40");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("manually", { timeout: 10_000 });
  expect(await latest(page, c)).toMatchObject({ entry_mode: "manual", pain_score: 5, chief_complaint: "Neck pain", pain_types: ["Dull"] });

  await page.click("#mode-btn-audio");                                    // voice panel opens, notes save
  await expect(page.locator("#pt-panel")).toHaveClass(/open/);
  await page.fill("#pt-notes", "Dictated: worse at night");
  await page.evaluate(() => (window as any).saveAudioAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("audio script", { timeout: 10_000 });

  await page.evaluate((l) => (window as any).lay(l), PAGE1);
  await page.click("#mode-btn-scan");
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(1, { timeout: 30_000 });
  await page.click("#scan-go");
  await expect(page.locator("[data-do=apply]")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".scan-card[data-key=chief_complaint] .scan-had")).toContainText("Neck pain");
  await page.locator(".scan-card[data-key=pain_intensity] .scan-use").check();
  await shot(page, "14-already-filled");
  await page.click("[data-do=apply]");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("scanned sheet", { timeout: 10_000 });
  const a = await latest(page, c);
  expect(a).toMatchObject({ chief_complaint: "Neck pain", pain_score: 7, onset: "Gradual" });
  expect(a.pain_types).toEqual(["Dull"]);                                 // not ticked, so not replaced
  expect(a.transcript).toContain("Dictated: worse at night");
  expect(a.extra.rom.find((r: any) => r.joint === "Neck").active).toBe("40");
  expect(c.errors).toEqual([]);
});
