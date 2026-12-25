#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "[启动失败] 未检测到 Node.js。"
  echo "请先安装 Node.js 24 LTS 后重新运行：https://nodejs.org/"
  echo ""
  exit 1
fi

exec node "$SCRIPT_DIR/scripts/start.mjs" "$@"
