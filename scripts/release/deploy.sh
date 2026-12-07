#!/usr/bin/env bash
# 迁移 + 部署 + 基础冒烟；失败即停止。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
BASE_URL="${BASE_URL:-}"

bash scripts/release/preflight.sh
echo "[deploy] 远端 migration"
pnpm db:migrate:remote
echo "[deploy] wrangler deploy"
pnpm deploy
if [ -n "$BASE_URL" ]; then
  echo "[deploy] 冒烟 $BASE_URL"
  curl -fsS "$BASE_URL/api/config" >/dev/null
  curl -fsS "$BASE_URL/api/version" >/dev/null
fi
echo "[deploy] OK"
