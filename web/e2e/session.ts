import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The server allows ten sign-ins in 15 minutes, so all test files (and retries, which start a new process) share one
// session per backend. Each test hands its cookies on to the next: a refresh token works only once.
const fileFor = (api: string) => join(tmpdir(), `drsakhi-e2e-${new URL(api).port}.json`);

/** Call once at the top of a test file. Returns signIn(page), which gives the headers for calls to the API.
 *  The welcome after a new clinic look (tested in brand.spec.ts) is closed whenever it is in the way. */
export function demoSession(api: string, { closeWelcome = true } = {}) {
  const file = fileFor(api);
  let used = false;                                       // a test with accounts of its own must not hand those on
  test.afterEach(async ({ context }) => {
    const cookies = used ? await context.cookies() : [];
    used = false;
    if (cookies.length) writeFileSync(file, JSON.stringify(cookies));
  });
  return async (page: Page): Promise<{ Authorization: string }> => {
    used = true;
    if (closeWelcome) await page.addLocatorHandler(page.locator(".bw-hello:not(.bye)"), (hello) => hello.getByRole("button").click());
    if (test.info().project.name === "mobile") await likeTheApp(page);
    let answer;
    if (existsSync(file)) {
      await page.context().addCookies(JSON.parse(readFileSync(file, "utf8")));
      answer = await page.request.post(`${api}/auth/refresh`, { headers: { "X-Requested-With": "drsakhi" } });
    }
    if (!answer?.ok()) answer = await page.request.post(`${api}/auth/login`, { data: { email: "demo@example.com", password: "Demo1234" } });
    expect(answer.ok(), await answer.text()).toBe(true);
    return { Authorization: `Bearer ${(await answer.json()).access_token}` };
  };
}

/** For creating accounts: the server allows ten an hour from one address, and every test plays other people somewhere else. */
export const elsewhere = () => ({ "X-Forwarded-For": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 254) + 1).join(".")}` });

const OWN = "http://127.0.0.1:8001/api";
export const PASSWORD = "Secret@123";

/** The API for one of the people a test made up. Without a token it creates them. */
export async function call(request: APIRequestContext, token: string, path: string, method = "GET", data?: object) {
  const r = await request.fetch(OWN + path, { method, data, headers: token ? { Authorization: `Bearer ${token}` } : elsewhere() });
  expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
  return r.status() === 204 ? null : r.json();
}

/** A clinic that is set up and has one patient. */
export async function clinic(request: APIRequestContext, name: string, tag: string) {
  const token = (await call(request, "", "/auth/signup", "POST", { email: `${name.split(" ")[0]}.${tag}@example.com`, password: PASSWORD, full_name: `Dr. ${name.split(" ")[0]}` })).access_token;
  await call(request, token, "/clinic/profile", "PUT", {
    clinic: { name, type: "Physiotherapy clinic", address: "12 MG Road", city: "Surat", phone: "+91 98765 43210", working_days: ["Mon", "Tue"], opening_time: "09:00", closing_time: "19:00" },
    services: { selected: ["Orthopaedic"] }, infrastructure: { treatment_rooms: 2 }, equipment: [{ name: "Resistance bands", quantity: 4 }], staff_counts: { physiotherapists: 2 }, capacity: { session_duration_mins: 45 } });
  await call(request, token, "/patients", "POST", { full_name: `Patient of ${name}` });
  return (path: string, method?: string, data?: object) => call(request, token, path, method, data);
}

export async function enter(page: Page, email: string) {
  await page.locator("#login-email").fill(email); await page.locator("#login-password").fill(PASSWORD); await page.locator("#login-btn").click();
}

/** pdf.js and the text reader come from a CDN. SCAN_CDN_DIR = a folder with the same npm packages, for machines that can't reach it. */
export async function localCdn(page: Page) {
  const dir = process.env.SCAN_CDN_DIR;
  if (dir) await page.context().route("https://cdn.jsdelivr.net/npm/**", (r) => {
    const f = join(dir, new URL(r.request().url()).pathname.replace("/npm/", "").replace(/^(@?[^@]+)@[^/]+\//, "$1/"));
    return existsSync(f) ? r.fulfill({ body: readFileSync(f), headers: { "access-control-allow-origin": "*", "content-type": f.endsWith(".wasm") ? "application/wasm" : "text/javascript" } }) : r.abort();
  });
}

/** The installed Android apps up to 2.3.0 measure 100vh as 0, so whatever takes its height from vh is not on the screen there.
 *  All phone tests run with the styles as those apps see them. */
async function likeTheApp(page: Page) {
  await page.route(/\/app\/css\/[^?]+\.css/, async (r) => {
    const answer = await r.fetch();
    await r.fulfill({ response: answer, body: (await answer.text()).replace(/\b\d*\.?\d+[dsl]?vh\b/g, "0px") });
  });
}
