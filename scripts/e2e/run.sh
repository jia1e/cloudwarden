#!/usr/bin/env bash
# Cloudwarden 官方 Bitwarden CLI 端到端测试（M1/M2）。
#
# 前置：本地 Worker 已启动（pnpm dev），bw 已安装。
# 用法：
#   bash scripts/e2e/run.sh
#   BASE_URL=http://127.0.0.1:8787 EMAIL=e2e@example.com PASSWORD=password123 bash scripts/e2e/run.sh
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:8787}"
EMAIL="${EMAIL:-cloudwarden-e2e@example.com}"
PASSWORD="${PASSWORD:-password123}"
APPDATA="${APPDATA:-/tmp/cw-bw-e2e}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

pass() { printf '  ✅ %s\n' "$1"; }
fail() { printf '  ❌ %s\n' "$1"; exit 1; }

echo "== Cloudwarden CLI E2E =="
echo "server: $BASE_URL"
echo "user:   $EMAIL"
echo "bw:     $(bw --version)"

echo "[1/7] 注册测试用户（已存在则忽略）"
node "$ROOT/scripts/e2e/register.mjs" "$EMAIL" "$PASSWORD" --url "$BASE_URL" >/tmp/cw-register.json 2>/tmp/cw-register.err || {
  if grep -q "already exists" /tmp/cw-register.err 2>/dev/null; then
    echo "  用户已存在，继续"
  else
    cat /tmp/cw-register.err
    fail "注册失败"
  fi
}
pass "注册接口可用"

echo "[2/7] 配置服务器并登录（CLI 状态写入偶发延迟，自动重试最多 3 次）"
cd /tmp
SESSION=""
STATUS=""
for attempt in 1 2 3; do
  rm -rf "$APPDATA"
  mkdir -p "$APPDATA"
  BITWARDENCLI_APPDATA_DIR="$APPDATA" bw config server "$BASE_URL" >/dev/null
  SESSION="$(BITWARDENCLI_APPDATA_DIR="$APPDATA" bw login "$EMAIL" "$PASSWORD" --raw 2>/dev/null || true)"
  if [ -z "$SESSION" ]; then
    sleep 1
    continue
  fi
  export BW_SESSION="$SESSION"
  export BITWARDENCLI_APPDATA_DIR="$APPDATA"
  STATUS="$(bw status)"
  if echo "$STATUS" | grep -q '"status":"unlocked"'; then
    break
  fi
  unset BW_SESSION
  sleep 1
done
[ -n "$SESSION" ] || fail "登录未返回 session"
echo "$STATUS" | grep -q '"status":"unlocked"' || fail "status 不是 unlocked: $STATUS"
pass "bw login + status=unlocked"

echo "[3/7] 同步"
bw sync >/dev/null
pass "bw sync"

echo "[4/7] 读取 vault"
ITEMS="$(bw list items)"
FOLDERS="$(bw list folders)"
[ -n "$ITEMS" ] || fail "bw list items 无输出"
[ -n "$FOLDERS" ] || fail "bw list folders 无输出"
pass "bw list items / folders"

echo "[5/7] Vault CRUD（创建/编辑/删除）"
bash "$ROOT/scripts/e2e/vault-crud.sh"

echo "[6/7] 登出"
bw logout >/dev/null
STATUS_AFTER="$(bw status 2>&1 || true)"
echo "$STATUS_AFTER" | grep -q 'unauthenticated' || fail "登出后状态异常: $STATUS_AFTER"
pass "bw logout"

echo "[7/7] 汇总"
pass "M1/M2 CLI E2E 全部通过"
echo "== E2E 通过 =="
