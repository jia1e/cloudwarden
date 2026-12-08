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
    } else if (arg === "--verification-token") {
      options.verificationToken = argv[++i];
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
const base = options.url.replace(/\/$/u, "");
let verificationToken = options.verificationToken;
if (!verificationToken) {
  const send = await fetch(`${base}/identity/accounts/register/send-verification-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email, name: "" }),
  });
  if (send.status === 204) {
    console.error("注册要求邮件验证：请从邮件链接取出 token 后通过 --verification-token 传入");
    process.exit(2);
  }
  if (!send.ok) {
    console.error(`发送验证邮件失败 HTTP ${send.status}: ${await send.text()}`);
    process.exit(1);
  }
  verificationToken = await send.json();
  if (typeof verificationToken !== "string") {
    console.error("send-verification-email 未返回 token（邮件验证已开启）");
    process.exit(2);
  }
}
const response = await fetch(`${base}/identity/accounts/register/finish`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...account, emailVerificationToken: verificationToken }),
});

const text = await response.text();
if (!response.ok) {
  console.error(`注册失败 HTTP ${response.status}: ${text}`);
  process.exit(1);
}

console.log(JSON.stringify({ status: response.status, body: text, email: account.email }));
