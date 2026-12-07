#!/usr/bin/env node
/**
 * 用真实客户端算法生成账户材料并调用 Cloudwarden 注册接口。
 *
 * 用法：
 *   node scripts/e2e/register.mjs <email> <password> [--url http://127.0.0.1:8787] [--iterations 600000]
 */
import { createAccount } from "./lib/bitwarden-crypto.mjs";

function parseArgs(argv) {
  const positional = [];
  const options = { url: "http://127.0.0.1:8787", iterations: 600_000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--url") {
      options.url = argv[++i];
    } else if (arg === "--iterations") {
      options.iterations = Number.parseInt(argv[++i], 10);
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

const { positional, options } = parseArgs(process.argv.slice(2));
const [email, password] = positional;

if (!email || !password) {
  console.error("用法: node scripts/e2e/register.mjs <email> <password> [--url URL] [--iterations N]");
  process.exit(1);
}

if (!Number.isInteger(options.iterations) || options.iterations < 100_000) {
  console.error("iterations 必须 ≥ 100000");
  process.exit(1);
}

const account = await createAccount(email, password, options.iterations);
const response = await fetch(`${options.url.replace(/\/$/u, "")}/api/accounts/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(account),
});

const text = await response.text();
if (!response.ok) {
  console.error(`注册失败 HTTP ${response.status}: ${text}`);
  process.exit(1);
}

console.log(JSON.stringify({ status: response.status, body: text, email: account.email }));
