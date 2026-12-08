#!/usr/bin/env node
/**
 * 下载 cloudwarden_clients 的 Web Vault release 到 web/。
 * 该脚本不在 Cloudwarden 仓库构建前端源码。
 *
 * 环境变量：
 *   WEB_VAULT_REPO=jia1e/cloudwarden_clients
 *   WEB_VAULT_RELEASE_TAG=cloudwarden-web-v2026.11.1-1
 *     （留空则使用 latest release）
 *
 * 约定 release asset:
 *   cloudwarden_web_v<version>.tar.gz
 *   解压内容为 web-vault/。
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repo = process.env.WEB_VAULT_REPO ?? "jia1e/cloudwarden_clients";
const outputDir = process.env.WEB_VAULT_OUTPUT_DIR ?? "web/dist";
const releaseTag = process.env.WEB_VAULT_RELEASE_TAG?.trim() ?? "";
const headers = { Accept: "application/vnd.github+json" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const release = releaseTag
  ? await fetch(`https://api.github.com/repos/${repo}/releases/tags/${releaseTag}`, { headers })
  : await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
if (!release.ok) throw new Error(`release lookup failed: HTTP ${release.status}`);
const releaseJson = await release.json();
const tag = releaseJson.tag_name;
const asset = releaseJson.assets?.find((item) => /^cloudwarden_web_v.*\.tar\.gz$/u.test(item.name));
if (!asset) throw new Error(`release ${tag} does not contain a cloudwarden_web_*.tar.gz asset`);

const archive = await fetch(asset.browser_download_url, { headers });
if (!archive.ok) throw new Error(`asset download failed: HTTP ${archive.status}`);
const bytes = new Uint8Array(await archive.arrayBuffer());
const workdir = await mkdtemp(join(tmpdir(), "cloudwarden-web-release-"));
try {
  const archivePath = join(workdir, "release.tar.gz");
  await writeFile(archivePath, bytes);
  await execFileAsync("tar", ["-xzf", archivePath, "-C", workdir]);
  const unpacked = join(workdir, "web-vault");
  // 只接受 web-vault/ 布局；避免把 release 根目录的 README 等文件带到 Worker。
  if (!(await readFile(join(unpacked, "index.html")).catch(() => null))) {
    throw new Error("release does not contain web-vault/index.html");
  }
  await rm(outputDir, { recursive: true, force: true });
  await execFileAsync("mkdir", ["-p", outputDir]);
  await execFileAsync("cp", ["-R", `${unpacked}/.`, outputDir]);
  console.log(`[frontend] downloaded ${repo} ${tag} -> ${outputDir}/`);
} finally {
  await rm(workdir, { recursive: true, force: true });
}
