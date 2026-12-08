#!/usr/bin/env node
/**
 * M4 性能基线：向本地 Worker 写入 N 条 cipher，然后测量 GET /api/sync 的 p50/p95。
 *
 * 用法：
 *   node scripts/perf/sync.mjs [--count 1000] [--iterations 20]
 * 环境变量：BASE_URL、PERF_EMAIL、PERF_PASSWORD
 *
 * 前置：Worker 已启动、migrations 已应用。脚本会自动注册/登录测试用户。
 */
import { createAccount, deriveMasterKey, deriveAuthHash } from "../e2e/lib/bitwarden-crypto.mjs";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const BASE_URL = (process.env.BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/u, "");
const EMAIL = (process.env.PERF_EMAIL ?? "perf@example.com").toLowerCase();
const PASSWORD = process.env.PERF_PASSWORD ?? "password123";
const COUNT = Number.parseInt(arg("count", process.env.PERF_CIPHERS ?? "1000"), 10);
const ITERATIONS = Number.parseInt(arg("iterations", process.env.PERF_SYNC_ITERATIONS ?? "20"), 10);
const DEVICE_ID = "perf-device";
const ITERATIONS_KDF = 600_000;

async function register() {
  const account = await createAccount(EMAIL, PASSWORD, ITERATIONS_KDF);
  const send = await fetch(`${BASE_URL}/identity/accounts/register/send-verification-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email: EMAIL, name: "Perf" }),
  });
  if (send.status === 204) {
    throw new Error("注册要求邮件验证；性能脚本需在 MAIL_ENABLED=false 的本地环境运行");
  }
  if (!send.ok) throw new Error(`send verification failed ${send.status}: ${await send.text()}`);
  const verificationToken = await send.json();
  const res = await fetch(`${BASE_URL}/identity/accounts/register/finish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...account, emailVerificationToken: verificationToken }),
  });
  if (!res.ok && res.status !== 409) {
    throw new Error(`register failed ${res.status}: ${await res.text()}`);
  }
}

async function login() {
  const masterKey = await deriveMasterKey(PASSWORD, EMAIL, ITERATIONS_KDF);
  const hash = await deriveAuthHash(PASSWORD, masterKey);
  const body = new URLSearchParams({
    grant_type: "password",
    username: EMAIL,
    password: hash,
    scope: "api offline_access",
    client_id: "cli",
    deviceType: "24",
    deviceIdentifier: DEVICE_ID,
    deviceName: "perf",
  });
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

async function createCiphers(token) {
  const batchSize = 50;
  for (let start = 0; start < COUNT; start += batchSize) {
    const jobs = [];
    for (let i = start; i < Math.min(start + batchSize, COUNT); i += 1) {
      jobs.push(
        fetch(`${BASE_URL}/api/ciphers`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            type: 1,
            name: `perf-item-${i}`,
            notes: null,
            favorite: false,
            folderId: null,
            login: { uris: [], username: "u", password: "p", totp: null },
            fields: [],
            passwordHistory: [],
          }),
        }).then(async (res) => {
          if (!res.ok) {
            throw new Error(`create cipher ${i} failed ${res.status}: ${await res.text()}`);
          }
        })
      );
    }
    await Promise.all(jobs);
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

await register();
const token = await login();
console.log(`seeding ${COUNT} ciphers ...`);
const seedStart = performance.now();
await createCiphers(token);
console.log(`seeded in ${((performance.now() - seedStart) / 1000).toFixed(2)}s`);

const timings = [];
for (let i = 0; i < ITERATIONS; i += 1) {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/api/sync`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`sync failed ${res.status}: ${await res.text()}`);
  }
  const body = await res.json();
  timings.push(performance.now() - start);
  if (i === 0) {
    console.log(`sync returned ${body.Ciphers?.length ?? "?"} ciphers`);
  }
}

console.log(
  JSON.stringify(
    {
      count: COUNT,
      iterations: ITERATIONS,
      p50_ms: Number(percentile(timings, 50).toFixed(1)),
      p95_ms: Number(percentile(timings, 95).toFixed(1)),
      min_ms: Number(Math.min(...timings).toFixed(1)),
      max_ms: Number(Math.max(...timings).toFixed(1)),
    },
    null,
    2
  )
);
