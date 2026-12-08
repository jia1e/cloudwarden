#!/usr/bin/env node
/**
 * 准备 Vaultwarden-patched Bitwarden Web Vault，供 Workers Static Assets 部署。
 *
 * 前端代码不进入仓库：按版本下载 Vaultwarden 官方从 bitwarden/clients
 * 对应 release 构建并 patch 的产物，校验 SHA256，去掉 source map，
 * 生成 wrangler.jsonc 的 assets.directory。
 *
 * 用法：
 *   WEB_VAULT_VERSION=2026.11.0 pnpm web:vault:prepare
 *   WEB_VAULT_ARCHIVE=/path/to/bw_web_v2026.11.0.tar.gz pnpm web:vault:prepare
 */
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const OUT_DIR = join(ROOT, "web-vault-dist");
const CACHE_DIR = join(ROOT, ".cache", "web-vault");
const VERSION = (process.argv.find((arg) => arg.startsWith("--version="))?.split("=")[1] ??
  process.env.WEB_VAULT_VERSION ??
  "2026.11.0").replace(/^v/u, "");
const BASE_URL = `https://github.com/dani-garcia/bw_web_builds/releases/download/v${VERSION}`;
const ARCHIVE_NAME = `bw_web_v${VERSION}.tar.gz`;
const CACHED_ARCHIVE = join(CACHE_DIR, ARCHIVE_NAME);

function log(message) {
  console.log(`[web-vault] ${message}`);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function download(url, attempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
      lastError = error;
      log(`download attempt ${attempt}/${attempts} failed: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw new Error(`download ${url} failed: ${lastError?.message ?? "unknown"}`);
}

async function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function getArchive() {
  if (process.env.WEB_VAULT_ARCHIVE) {
    log(`using local archive ${process.env.WEB_VAULT_ARCHIVE}`);
    return new Uint8Array(await readFile(process.env.WEB_VAULT_ARCHIVE));
  }
  await mkdir(CACHE_DIR, { recursive: true });
  if (await exists(CACHED_ARCHIVE)) {
    log(`using cached archive ${CACHED_ARCHIVE}`);
    return new Uint8Array(await readFile(CACHED_ARCHIVE));
  }
  log(`downloading ${ARCHIVE_NAME}`);
  const bytes = await download(`${BASE_URL}/${ARCHIVE_NAME}`);
  await writeFile(CACHED_ARCHIVE, bytes);
  return bytes;
}

async function verifyChecksum(bytes) {
  const sums = await download(`${BASE_URL}/sha256sums.txt`);
  const expected = new TextDecoder()
    .decode(sums)
    .split("\n")
    .map((line) => line.trim().split(/\s+/u))
    .find(([, name]) => name === ARCHIVE_NAME)?.[0];
  if (!expected) throw new Error("sha256sums.txt does not contain the archive");
  const actual = await sha256(bytes);
  if (actual !== expected) throw new Error(`checksum mismatch: ${actual} != ${expected}`);
  log(`checksum verified: ${actual}`);
}

async function removeSourceMaps(dir) {
  let removed = 0;
  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".map")) {
        await rm(full);
        removed += 1;
      }
    }
  }
  await walk(dir);
  return removed;
}

async function countFiles(dir) {
  let count = 0;
  let bytes = 0;
  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        count += 1;
        bytes += (await stat(full)).size;
      }
    }
  }
  await walk(dir);
  return { count, bytes };
}

const workdir = await mkdtemp(join(tmpdir(), "cloudwarden-web-vault-"));
try {
  log(`version=${VERSION}`);
  const archiveBytes = await getArchive();
  await verifyChecksum(archiveBytes);
  const archivePath = join(workdir, ARCHIVE_NAME);
  await writeFile(archivePath, archiveBytes);
  await execFileAsync("tar", ["-xzf", archivePath, "-C", workdir]);

  const sourceDir = join(workdir, "web-vault");
  const removedMaps = await removeSourceMaps(sourceDir);
  await mkdir(join(sourceDir, "css"), { recursive: true });
  await writeFile(
    join(sourceDir, "css", "vaultwarden.css"),
    "/* Cloudwarden Web Vault overrides (Vaultwarden-compatible) */\n"
  );

  // 仅替换页面标题品牌，不改业务代码；patch 主体由 Vaultwarden 产物提供。
  const indexFile = join(sourceDir, "index.html");
  const index = await readFile(indexFile, "utf8");
  await writeFile(indexFile, index.replaceAll("Vaultwarden Web", "Cloudwarden Web"));

  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(dirname(OUT_DIR), { recursive: true });
  await cp(sourceDir, OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, ".version"), `${VERSION}\n`);
  // 保留占位文件，保证未执行 prepare 的测试/构建环境也有 assets.directory。
  await writeFile(join(OUT_DIR, ".gitkeep"), "");

  const { count, bytes } = await countFiles(OUT_DIR);
  log(`removed source maps: ${removedMaps}`);
  log(`prepared ${OUT_DIR}: ${count} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB`);
} finally {
  await rm(workdir, { recursive: true, force: true });
}
