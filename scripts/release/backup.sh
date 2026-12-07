#!/usr/bin/env bash
# 导出 D1；文件含敏感数据，按密码库备份保护。
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
OUT_DIR="${1:-backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$OUT_DIR/cloudwarden-$STAMP.sql"
pnpm wrangler d1 export cloudwarden-db --remote --output "$OUT"
[ -s "$OUT" ] || { echo "备份为空：$OUT" >&2; exit 1; }
echo "备份完成：$OUT"
