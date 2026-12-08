import { chromium } from "playwright";

const app = process.env.APP_URL ?? "http://127.0.0.1:5173";
const api = process.env.API_URL ?? "http://127.0.0.1:8787";
const email = `console-e2e-${Date.now()}@example.com`;
const password = "Cloudwarden-E2E-Password-123!";
const name = "Console E2E";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ locale: "en-US" });
const page = await context.newPage();
page.on("console", (msg) => { if (msg.type() === "error") console.error("browser:", msg.text()); });

try {
  const sendToken = await page.request.post(`${api}/identity/accounts/register/send-verification-email`, {
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    data: { email, name },
  });
  if (!sendToken.ok()) throw new Error(`verification request failed: ${sendToken.status()} ${await sendToken.text()}`);
  const token = await sendToken.json();
  if (typeof token !== "string") throw new Error("verification token was not returned");

  await page.goto(`${app}/#/finish-signup/?email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}`);
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Master password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Your account is ready", { exact: false }).waitFor({ timeout: 20_000 });
  await page.getByRole("button", { name: "Go to sign in" }).click();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Master password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/#\/settings\/account/u, { timeout: 20_000 });
  await page.getByRole("heading", { name: "Account" }).waitFor();
  if ((await page.locator("#email").inputValue()) !== email) throw new Error("profile email mismatch");

  await page.goto(`${app}/#/sends`);
  await page.getByLabel("Current master password").fill(password);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByLabel("Name").fill("E2E Send");
  await page.getByLabel("Text").fill("hello from Cloudwarden console");
  await page.getByRole("button", { name: "Create text Send" }).click();
  await page.getByText("E2E Send", { exact: true }).waitFor({ timeout: 20_000 });
  const link = await page.getByTestId("last-send-link").textContent();
  if (!link) throw new Error("send link not rendered");

  const publicPage = await context.newPage();
  await publicPage.goto(link.replace(/^https?:\/\/[^/]+/u, app));
  await publicPage.getByRole("button", { name: "Open Send" }).click();
  await publicPage.getByText("hello from Cloudwarden console", { exact: true }).waitFor({ timeout: 20_000 });

  console.log(JSON.stringify({ ok: true, email, link }));
} finally {
  await browser.close();
}
