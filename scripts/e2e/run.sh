#!/usr/bin/env bash
# Cloudwarden 官方 Bitwarden CLI 端到端测试（M1/M2/M4）
#
# 前置：本地 Worker 已启动（pnpm dev），bw 已安装。
# 用法：
#   bash scripts/e2e/run.sh
#   BASE_URL=http://127.0.0.1:8787 EMAIL=e2e@example.com PASSWORD=password123 bash scripts/e2e/run.sh
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:8787}"
EMAIL="${EMAIL:-e2e@example.com}"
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

echo "[2/7] 配置服务器"
rm -rf "$APPDATA" && mkdir -p "$APPDATA"
BITWARDENCLI_APPDATA_DIR="$APPDATA" bw config server "$BASE_URL" >/dev/null
pass "bw config server"

echo "[3/7] 登录"
SESSION="$(BITWARDENCLI_APPDATA_DIR="$APPDATA" bw login "$EMAIL" "$PASSWORD" --raw)"
[ -n "$SESSION" ] || fail "登录未返回 session"
export BW_SESSION="$SESSION"
export BITWARDENCLI_APPDATA_DIR="$APPDATA"
pass "bw login"

echo "[4/7] 检查解锁状态"
STATUS="$(bw status)"
echo "$STATUS" | grep -q '"status":"unlocked"' || fail "status 不是 unlocked: $STATUS"
pass "status=unlocked"

echo "[5/7] 同步"
bw sync >/dev/null
pass "bw sync"

echo "[6/7] 读取 vault"
ITEMS="$(bw list items)"
FOLDERS="$(bw list folders)"
[ -n "$ITEMS" ] || fail "bw list items 无输出"
[ -n "$FOLDERS" ] || fail "bw list folders 无输出"
pass "bw list items / folders"

echo "[7/7] 登出"
bw logout >/dev/null
STATUS_AFTER="$(bw status 2>&1 || true)"
echo "$STATUS_AFTER" | grep -q 'unauthenticated' || fail "登出后状态异常: $STATUS_AFTER"
pass "bw logout"

echo "== E2E 通过 =="
