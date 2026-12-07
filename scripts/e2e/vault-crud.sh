#!/usr/bin/env bash
# Vault CRUD 的 CLI 端到端测试（M2）。
#
# 前置：run.sh 已完成配置/登录，或手动导出：
#   BITWARDENCLI_APPDATA_DIR、BW_SESSION、BASE_URL 已设置。
set -euo pipefail

RUN_ID="$(date +%s)${RANDOM}"
FOLDER_NAME="E2E Folder $RUN_ID"
ITEM_NAME="E2E Item $RUN_ID"
ITEM_NAME_EDITED="E2E Item Edited $RUN_ID"

pass() { printf '  ✅ %s\n' "$1"; }
fail() { printf '  ❌ %s\n' "$1"; exit 1; }

encode() {
  node -e 'process.stdout.write(Buffer.from(process.argv[1]).toString("base64"))' "$1"
}

json_field() {
  node -e 'const v=JSON.parse(process.argv[1]); process.stdout.write(String(v[process.argv[2]]))' "$1" "$2"
}

echo "[CRUD 1/6] 创建文件夹"
FOLDER_B64="$(encode "{\"name\":\"$FOLDER_NAME\"}")"
FOLDER_JSON="$(bw create folder "$FOLDER_B64")"
FOLDER_ID="$(json_field "$FOLDER_JSON" id)"
[ -n "$FOLDER_ID" ] || fail "创建文件夹未返回 id"
pass "folder $FOLDER_ID"

echo "[CRUD 2/6] 创建登录条目"
ITEM_B64="$(encode "{\"type\":1,\"name\":\"$ITEM_NAME\",\"notes\":\"created by e2e\",\"favorite\":false,\"login\":{\"uris\":[{\"uri\":\"https://example.com\"}],\"username\":\"e2e-user\",\"password\":\"e2e-password\",\"totp\":null}}")"
ITEM_JSON="$(bw create item "$ITEM_B64")"
ITEM_ID="$(json_field "$ITEM_JSON" id)"
[ -n "$ITEM_ID" ] || fail "创建条目未返回 id"
pass "item $ITEM_ID"

echo "[CRUD 3/6] 同步并读取"
bw sync >/dev/null
ITEMS="$(bw list items)"
echo "$ITEMS" | grep -q "$ITEM_NAME" || fail "list items 未包含新建条目"
FOLDERS="$(bw list folders)"
echo "$FOLDERS" | grep -q "$FOLDER_NAME" || fail "list folders 未包含新建文件夹"
pass "sync/list 反射"

echo "[CRUD 4/6] 编辑条目"
EDIT_JSON="$(bw get item "$ITEM_ID" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s);v.name=process.argv[1];process.stdout.write(Buffer.from(JSON.stringify(v)).toString("base64"))})' "$ITEM_NAME_EDITED")"
bw edit item "$ITEM_ID" "$EDIT_JSON" >/dev/null
bw sync >/dev/null
bw list items | grep -q "$ITEM_NAME_EDITED" || fail "编辑未生效"
pass "edit"

echo "[CRUD 5/6] 删除条目与文件夹"
bw delete item "$ITEM_ID" >/dev/null
bw delete folder "$FOLDER_ID" >/dev/null
bw sync >/dev/null
if bw list items | grep -q "$ITEM_NAME_EDITED"; then
  fail "删除条目后仍可见"
fi
pass "delete"

echo "[CRUD 6/6] 清理校验"
bw status | grep -q '"status":"unlocked"' || fail "CRUD 后状态异常"
pass "status"

echo "== Vault CRUD E2E 通过 =="
