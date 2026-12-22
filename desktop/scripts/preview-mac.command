#!/bin/bash
set -eu
cd "$(dirname "$0")"
if ! /usr/bin/xcode-select -p >/dev/null 2>&1 || [[ ! -x /usr/bin/python3 ]]; then
  printf '%s\n' '请先通过 Apple 官方渠道安装 Xcode Command Line Tools 和 Python 3.9 或以上版本，再运行预览工具。'
  exit 1
fi
exec /usr/bin/python3 -I -B ./preview-mac.py "$@"
