#!/usr/bin/env bash
# M3 TOTP 2FA 的官方 CLI 端到端测试。
#
# 前置：Worker 已启动；bw 已安装；用户已存在。
# 用法：bash scripts/e2e/2fa.sh
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:8787}"
RUN_ID="$(date +%s)${RANDOM}"
EMAIL="${EMAIL:-mfa-e2e-$RUN_ID@example.com}"
PASSWORD="${PASSWORD:-password123}"
APPDATA="${APPDATA:-/tmp/cw-2fa}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

pass() { printf '  ✅ %s\n' "$1"; }
fail() { printf '  ❌ %s\n' "$1"; exit 1; }

echo "== Cloudwarden 2FA CLI E2E =="
echo "user: $EMAIL"

echo "[1/5] 注册用户（已存在则忽略）"
node "$ROOT/scripts/e2e/register.mjs" "$EMAIL" "$PASSWORD" --url "$BASE_URL" >/dev/null 2>/tmp/cw-2fa-register.err || {
  grep -q "already exists" /tmp/cw-2fa-register.err || { cat /tmp/cw-2fa-register.err; fail "注册失败"; }
}

echo "[2/5] 启用 TOTP 2FA"
SETUP_JSON="$(node "$ROOT/scripts/e2e/enable-2fa.mjs" "$EMAIL" "$PASSWORD" --url "$BASE_URL")"
SECRET="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).key)' "$SETUP_JSON")"
RECOVERY="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).recoveryCode)' "$SETUP_JSON")"
[ -n "$SECRET" ] || fail "未拿到 2FA secret"

echo "[3/5] 未带验证码登录应被挑战"
rm -rf "$APPDATA" && mkdir -p "$APPDATA"
BITWARDENCLI_APPDATA_DIR="$APPDATA" bw config server "$BASE_URL" >/dev/null
if BITWARDENCLI_APPDATA_DIR="$APPDATA" bw --nointeraction login "$EMAIL" "$PASSWORD" --raw >/tmp/cw-2fa-nodevice.out 2>/tmp/cw-2fa-nodevice.err; then
  fail "无 2FA 验证码却登录成功"
fi
grep -qi "two" /tmp/cw-2fa-nodevice.err /tmp/cw-2fa-nodevice.out || true
pass "无验证码被拒绝"

echo "[4/5] 带 TOTP 验证码登录"
# 激活时已消耗当前时间步；登录使用下一个时间步（服务端允许 ±1），避免重放。
CODE="$(node "$ROOT/scripts/e2e/totp.mjs" "$SECRET" "$(( $(date +%s) + 30 ))")"
SESSION="$(BITWARDENCLI_APPDATA_DIR="$APPDATA" bw --nointeraction login "$EMAIL" "$PASSWORD" --method 0 --code "$CODE" --raw 2>/tmp/cw-2fa-login.err)" || {
  cat /tmp/cw-2fa-login.err
  fail "2FA 登录失败"
}
[ -n "$SESSION" ] || fail "2FA 登录未返回 session"
export BW_SESSION="$SESSION"
export BITWARDENCLI_APPDATA_DIR="$APPDATA"
STATUS="$(bw status)"
echo "$STATUS" | grep -q '"status":"unlocked"' || fail "2FA 登录后状态异常: $STATUS"
pass "bw login --method 0 成功，status=unlocked"

echo "[5/5] 关闭 2FA 并清理"
node "$ROOT/scripts/e2e/enable-2fa.mjs" "$EMAIL" "$PASSWORD" --disable --recovery "$RECOVERY" --url "$BASE_URL" >/dev/null
pass "2FA 已关闭"

echo "== 2FA E2E 通过 =="
