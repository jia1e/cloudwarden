#!/usr/bin/env node
/**
 * 为指定用户启用/关闭 TOTP 2FA，供 CLI 2FA E2E 使用。
 *
 * 用法：
 *   node scripts/e2e/enable-2fa.mjs <email> <password> [--url URL]
 *   node scripts/e2e/enable-2fa.mjs <email> <password> --disable [--url URL]
 *
 * 输出：启用时 JSON `{email,key,recoveryCode}`；关闭时 `{disabled:true}`。
 */
import { deriveAuthHash, deriveMasterKey } from "./lib/bitwarden-crypto.mjs";
import { generateTotp } from "./totp.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

function positionalArgs() {
  return process.argv.slice(2).filter((value, index, all) => {
    if (value.startsWith("--")) {
      return false;
    }
    return all[index - 1] !== "--url" && all[index - 1] !== "--iterations";
  });
}

const [email, password] = positionalArgs();
if (!email || !password) {
  console.error("用法: node scripts/e2e/enable-2fa.mjs <email> <password> [--disable] [--url URL]");
  process.exit(1);
}

const BASE_URL = (arg("url", process.env.BASE_URL ?? "http://127.0.0.1:8787")).replace(/\/$/u, "");
const EMAIL = email.trim().toLowerCase();
const KDF_ITERATIONS = Number.parseInt(arg("iterations", "600000"), 10);
const DISABLE = process.argv.includes("--disable");
const RECOVERY_CODE = arg("recovery", "");

const masterKey = await deriveMasterKey(password, EMAIL, KDF_ITERATIONS);
const masterPasswordHash = await deriveAuthHash(password, masterKey);

async function login() {
  const body = new URLSearchParams({
    grant_type: "password",
    username: EMAIL,
    password: masterPasswordHash,
    scope: "api offline_access",
    client_id: "cli",
    deviceType: "24",
    deviceIdentifier: `2fa-setup-${EMAIL}`,
    deviceName: "2fa-e2e",
  });
  if (RECOVERY_CODE) {
    body.set("twoFactorProvider", "8");
    body.set("twoFactorToken", RECOVERY_CODE);
  }
  const res = await fetch(`${BASE_URL}/identity/connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`login failed ${res.status}: ${await res.text()}`);
  }
  return (await res.json()).access_token;
}

async function post(path, token, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return res;
}

const accessToken = await login();

if (DISABLE) {
  // 使用恢复码登录会清除 2FA；随后 disable 端点作为幂等兜底。
  const res = await post("/api/two-factor/disable", accessToken, { masterPasswordHash });
  if (!res.ok) {
    throw new Error(`disable failed ${res.status}: ${await res.text()}`);
  }
  console.log(JSON.stringify({ disabled: true, email: EMAIL }));
  process.exit(0);
}

const setupRes = await post("/api/two-factor/get-authenticator", accessToken, {
  masterPasswordHash,
});
if (!setupRes.ok) {
  throw new Error(`get-authenticator failed ${setupRes.status}: ${await setupRes.text()}`);
}
const setup = await setupRes.json();
const key = setup.authenticator.key;
const userVerificationToken = setup.userVerificationToken;
const code = generateTotp(key);

const activateRes = await post("/api/two-factor/authenticator", accessToken, {
  key,
  token: code,
  userVerificationToken,
});
if (!activateRes.ok) {
  throw new Error(`activate failed ${activateRes.status}: ${await activateRes.text()}`);
}

const recoverRes = await post("/api/two-factor/get-recover", accessToken, {
  masterPasswordHash,
});
if (!recoverRes.ok) {
  throw new Error(`get-recover failed ${recoverRes.status}: ${await recoverRes.text()}`);
}
const recover = await recoverRes.json();

console.log(
  JSON.stringify({
    email: EMAIL,
    key,
    recoveryCode: recover.code,
  })
);
