import { chromium } from "playwright";

const app = process.env.APP_URL ?? "http://127.0.0.1:5173";
const api = process.env.API_URL ?? "http://127.0.0.1:8787";
const email = `console-e2e-${Date.now()}@example.com`;
const password = "Cloudwarden-E2E-Password-123!";
const name = "Console E2E";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 900 } });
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
  await page.getByRole("heading", { name: "My account" }).waitFor();
  if ((await page.locator("#account-name").inputValue()) !== name) throw new Error("profile name mismatch");

  await page.getByRole("link", { name: "Security", exact: true }).click();
  await page.waitForURL(/#\/settings\/security\/password/u, { timeout: 20_000 });
  await page.getByRole("heading", { name: "Security" }).waitFor();
  await page.getByRole("link", { name: "Devices", exact: true }).click();
  await page.getByRole("heading", { name: "Devices" }).waitFor();

  await page.getByRole("link", { name: "Appearance", exact: true }).click();
  await page.getByRole("heading", { name: "Appearance" }).waitFor();

  // 账户菜单注销
  await page.getByRole("button", { name: "My account", exact: true }).last().click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await page.waitForURL(/#\/login/u, { timeout: 20_000 });

  console.log(JSON.stringify({ ok: true, email }));
} finally {
  await browser.close();
}
