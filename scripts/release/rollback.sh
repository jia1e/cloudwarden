#!/usr/bin/env bash
# 回滚到指定 deployment；不自动回滚数据库（schema 只增不改）。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
DEPLOYMENT_ID="${1:-}"
if [ -z "$DEPLOYMENT_ID" ]; then
  echo "用法: $0 <deployment-id>" >&2
  pnpm wrangler deployments list || true
  exit 1
fi
pnpm wrangler rollback "$DEPLOYMENT_ID"
BASE_URL="${BASE_URL:-}"
if [ -n "$BASE_URL" ]; then
  curl -fsS "$BASE_URL/api/alive" >/dev/null
fi
echo "[rollback] OK: $DEPLOYMENT_ID"
