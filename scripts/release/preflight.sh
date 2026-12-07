#!/usr/bin/env bash
# 部署前检查：登录、D1 id、secrets、工作区、质量门禁。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

command -v pnpm >/dev/null || { echo "缺少 pnpm"; exit 1; }
command -v wrangler >/dev/null || command -v pnpm >/dev/null || { echo "缺少 wrangler"; exit 1; }

echo "[preflight] git 工作区"
if [ -n "$(git status --porcelain)" ]; then
  echo "工作区不干净；请先提交或 stash" >&2
  exit 1
fi

echo "[preflight] Cloudflare 登录"
pnpm wrangler whoami >/dev/null

echo "[preflight] D1 database_id"
if grep -q 'c22a1c05-82ba-49f8-9db0-56061ebcb3e6' wrangler.jsonc; then
  echo "wrangler.jsonc 仍使用旧 database_id；请创建新 D1 并替换" >&2
  exit 1
fi

echo "[preflight] secrets"
pnpm wrangler secret list | grep -q JWT_SECRET || { echo "缺少 JWT_SECRET"; exit 1; }
pnpm wrangler secret list | grep -q PASSWORD_PEPPER || { echo "缺少 PASSWORD_PEPPER"; exit 1; }

echo "[preflight] 测试与构建"
pnpm typecheck
pnpm test
pnpm build
echo "[preflight] OK"
