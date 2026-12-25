import { expect, test, type Page } from "@playwright/test";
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
  test.afterEach(async ({ context }) => {
    const cookies = await context.cookies();
    if (cookies.length) writeFileSync(file, JSON.stringify(cookies));
  });
  return async (page: Page): Promise<{ Authorization: string }> => {
    if (closeWelcome) await page.addLocatorHandler(page.locator(".bw-hello:not(.bye)"), (hello) => hello.getByRole("button").click());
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
