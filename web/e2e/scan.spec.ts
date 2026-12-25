/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { demoSession } from "./session";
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

const signIn = demoSession("http://127.0.0.1:8000/api");

/** Signs in to the demo clinic, adds a new patient and opens Assess for them. */
async function openAssess(page: Page, patient = "Asha Mehta") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await simulatedCamera(page);
  const api = "http://127.0.0.1:8000/api";
  const auth = await signIn(page);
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

/** A line as the reader gives it: from a camera picture it now and then joins two words. The letters must all be right. */
const line = (words: string) => new RegExp(words.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/ /g, " ?"));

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
  // The text opens by itself in the box; the form is not filled
  const box = page.locator("#an-text"), missing = page.locator("#an-missing");
  await expect(box).toHaveValue(/Chief complaint: Right shoulder pain while lifting/, { timeout: 60_000 });
  const text = await box.inputValue();
  for (const l of ["Pain intensity now: 7/10", "Associated symptoms: Tingling, no numbness", "Shoulder: active 110, passive 130, pain severe", "Deltoid: grade 3+/5"]) expect(text).toMatch(line(l));
  await expect(page.locator("#an-voice")).toBeHidden();
  await expect(page.locator("#as-scan-panel")).toContainText("2 scanned pages", { timeout: 20_000 });
  await page.waitForTimeout(900); await shot(page, "6-text");
  await box.fill(text.replace("while lifting", "while lifting overhead") + "\n\nLives alone");
  await page.click("#an-proceed");
  await expect(missing).toContainText("A few more details about the patient"); await expect(missing).toContainText("Diagnosis"); await expect(missing).not.toContainText("Onset");
  await page.waitForTimeout(500); await shot(page, "7-reminder");
  await missing.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#as-existing-banner")).toContainText("completed", { timeout: 10_000 });
  await expect(page.locator("#as-existing-banner")).toContainText("scanned sheet");
  const a = await latest(page, c);
  expect(a).toMatchObject({ entry_mode: "scan", status: "completed", chief_complaint: "", pain_score: null });
  expect(a.extra.note).toMatchObject({ source: "scan", rows: { chief_complaint: "Right shoulder pain while lifting overhead", onset: "Gradual", special_tests: "Hawkins positive", pain_types: "Sharp, Radiating" } });
  expect(a.extra.note.rows.rom).toContain("Elbow: active 135, passive 140"); expect(a.extra.note.rows.doctor_notes).toContain("Lives alone");
  await expect(box).toHaveValue(/lifting overhead/);
  expect(a.extra.note.rows.personal_details).toContain("Asha Mehta"); expect(a.extra.note.paper).toContain("Patient Name");   // every line is kept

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
  await expect(page.locator(".scan-ask")).toContainText("The paper says Asha Mehta. You chose Ravi Shah.", { timeout: 60_000 });
  await shot(page, "12-wrong-patient");
  await page.locator(".scan-ask button", { hasText: "Yes, continue" }).click();
  await expect(page.locator("#scan-ui")).toBeHidden();
  await page.click("#an-proceed");
  await expect(page.locator("#an-missing")).toContainText("Pain intensity now");
  await page.evaluate(() => (window as any).saveAssessment("draft"));
  await expect(page.locator("#as-existing-banner")).toContainText("draft", { timeout: 10_000 });
  const draft = await latest(page, c);
  expect(draft).toMatchObject({ status: "draft", pain_score: null }); expect(draft.extra.note.rows.pain_intensity).toBeUndefined();   // not recorded, never 0 or 5
  await page.locator("#an-text").press("Control+Home"); await page.locator("#an-text").pressSequentially("Pain intensity now: 4/10\n");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("completed", { timeout: 10_000 });
  expect((await latest(page, c)).extra.note.rows.pain_intensity).toBe("4/10");
  expect(c.errors).toEqual([]);
});

test("a sheet with its own layout is sorted by meaning, without who the patient is, and no line is lost", async ({ page }) => {
  const c = await openAssess(page);
  const asked: any[] = [];
  await page.route("**/voice-notes/organise", (r) => {
    asked.push(r.request().postDataJSON());
    return r.fulfill({ json: { fields: asked.length > 1 ? { gait: "Limp" } : { chief_complaint: "Right shoulder pain when lifting the arm", duration: "3 months", onset: "Gradual", allergies: "Dust", pain_intensity: 2 } } });
  });
  await page.evaluate((l) => (window as any).lay(l), ["#SUNRISE CLINIC", "Name: Asha Mehta", "Address: 12 Palm Road", "Presenting problem: right shoulder hurts on lifting",
    "started slowly three months back", "Pain Score: 7/10", "allergic to dust", "Brother works as a painter", "Treatment plan", "Hot pack 10 min"]);
  await page.click("#mode-btn-scan");
  await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(1, { timeout: 30_000 });
  await page.click("#scan-go");
  await expect(page.locator("#scan-ui")).toBeHidden({ timeout: 60_000 });
  expect(asked).toHaveLength(1);
  expect(asked[0].source).toBe("scan"); expect(asked[0].text).toMatch(line("started slowly")); expect(asked[0].text).not.toMatch(/Asha|Mehta|Palm/);
  const box = page.locator("#an-text");
  await expect(box).toHaveValue(/Chief complaint: Right shoulder pain/); await expect(box).toHaveValue(/Duration: 3 months/);
  await expect(box).toHaveValue(/7\/10/); await expect(box).not.toHaveValue(/2\/10/);        // the paper wins over the AI
  // Everything else is under Extra details; who the patient is and the paper's own plan are kept there too, but never sent
  await expect(box).toHaveValue(/Extra details: /); await expect(box).toHaveValue(line("Brother works as a painter"));
  await expect(box).toHaveValue(line("Personal details: Name: Asha Mehta\nAddress: 12 Palm Road")); await expect(box).toHaveValue(line("Treatment plan on the paper: Hot pack 10"));
  expect(asked[0].text).not.toMatch(/Hot ?pack/);
  if (SHOTS) await page.waitForTimeout(900);
  await shot(page, "13-sorted-by-meaning");
  await page.click("#an-proceed");
  await expect(page.locator("#an-missing")).toContainText("please compare"); expect(asked).toHaveLength(1);
  await page.locator("#an-missing [data-an=more]").click();                 // words added by hand are sorted too
  await box.press("Control+End"); await box.pressSequentially("\n\nwalks with a limp");
  await page.click("#an-proceed");
  await expect(page.locator("#an-missing")).toBeVisible(); expect(asked).toHaveLength(2);
  expect(asked[1].text).toContain("limp"); expect(asked[1].text).not.toMatch(/Asha|Palm|Hot ?pack/);
  await page.locator("#an-missing [data-an=save]").click();
  await expect(page.locator("#as-existing-banner")).toContainText("scanned sheet", { timeout: 10_000 });
  const rows = (await latest(page, c)).extra.note.rows;
  expect(rows.gait).toBe("Limp"); expect(rows.doctor_notes).toContain("walks with a limp"); expect(rows.personal_details).toContain("Asha Mehta"); expect(asked).toHaveLength(2);
  expect(c.errors).toEqual([]);
});

test("a scan never changes the form, and a second one adds to the notes", async ({ page }) => {
  const c = await openAssess(page);
  await page.click("#mode-btn-manual");                                   // manual, exactly as before
  await page.fill("#as-chief_complaint", "Neck pain");
  await page.locator('[name="as-pain_types"][value="Dull"]').check();
  await page.locator("[data-f=pain_intensity] .af-score label").nth(5).click();
  await page.locator('#as-rom-tbody tr[data-joint="Neck"] .rom-active').fill("40");
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("manually", { timeout: 10_000 });
  expect(await latest(page, c)).toMatchObject({ entry_mode: "manual", pain_score: 5, chief_complaint: "Neck pain", pain_types: ["Dull"] });

  const scan = async () => {
    await page.click("#mode-btn-scan");
    await expect(page.locator(".scan-strip .scan-thumb")).toHaveCount(1, { timeout: 30_000 });
    await page.click("#scan-go");
    await expect(page.locator("#scan-ui")).toBeHidden({ timeout: 60_000 });
  };
  await page.evaluate((l) => (window as any).lay(l), PAGE1);
  await scan();
  await expect(page.locator("#an-text")).toHaveValue(/Onset: Gradual/);
  await page.evaluate((l) => (window as any).lay(l), PAGE2);
  await scan();
  await expect(page.locator("#an-text")).toHaveValue(/Special tests: Hawkins positive/);
  await expect(page.locator("#an-text")).toHaveValue(/Onset: Gradual/);
  await page.evaluate(() => (window as any).saveAssessment());
  await expect(page.locator("#as-existing-banner")).toContainText("scanned sheet", { timeout: 10_000 });
  const a = await latest(page, c);
  expect(a).toMatchObject({ entry_mode: "scan", chief_complaint: "Neck pain", pain_score: 5, onset: "", pain_types: ["Dull"] });   // as typed in the form
  expect(a.extra.rom.find((r: any) => r.joint === "Neck").active).toBe("40");
  expect(a.extra.note.rows.chief_complaint).toBe("Right shoulder pain while lifting");
  expect(c.errors).toEqual([]);
});
