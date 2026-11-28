#!/usr/bin/env bash
set -euo pipefail
umask 022
trap 'printf "安装失败，行号 %s。线上服务未修改。\n" "$LINENO" >&2' ERR

[[ $(id -u) -eq 0 ]] || { echo '请使用宝塔 root 终端执行。'; exit 1; }
id www >/dev/null
BUNDLE_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
INSTALL_DIR=/opt/live-replay-quarkpan-test
STATE_DIR=/var/lib/live-replay-quarkpan
PYTHON_BIN=${QUARKPAN_PYTHON:-}

if [[ -z "$PYTHON_BIN" ]]; then
  for candidate in python3.12 python3.11 python3.10 python3.9 python3; do
    if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys,ssl,venv; assert sys.version_info >= (3,9)' 2>/dev/null; then
      PYTHON_BIN=$(command -v "$candidate")
      break
    fi
  done
  if [[ -z "$PYTHON_BIN" && -x /www/server/panel/pyenv/bin/python3 ]] && /www/server/panel/pyenv/bin/python3 -c 'import sys,ssl,venv; assert sys.version_info >= (3,9)' 2>/dev/null; then
    PYTHON_BIN=/www/server/panel/pyenv/bin/python3
  fi
fi
if [[ -z "$PYTHON_BIN" ]] || ! "$PYTHON_BIN" -c 'import sys,ssl,venv; assert sys.version_info >= (3,9)' 2>/dev/null; then
  echo '未找到 Python 3.9+（含 ssl、venv）。停止安装，不替换 CentOS 系统 Python。'
  echo '已有独立 Python 时可指定：QUARKPAN_PYTHON=/完整路径/python3 bash install-quarkpan-probe.sh'
  exit 2
fi
echo "使用 Python：$PYTHON_BIN"
"$PYTHON_BIN" --version
cd "$BUNDLE_DIR"
sha256sum -c QuarkPan-source.sha256
test -f quarkpan-probe.py
[[ ! -L "$INSTALL_DIR" && ! -L "$STATE_DIR" ]] || { echo '目标目录不能是符号链接。'; exit 1; }
if [[ -e "$INSTALL_DIR" && ! -f "$INSTALL_DIR/.quarkpan-probe" ]]; then
  echo '安装目录已存在且不属于本测试工具，停止以免覆盖。'; exit 1
fi
install -d -m 755 "$INSTALL_DIR" "$INSTALL_DIR/source"
touch "$INSTALL_DIR/.quarkpan-probe"
tar -xzf QuarkPan-source.tar.gz -C "$INSTALL_DIR/source"
"$PYTHON_BIN" -m venv "$INSTALL_DIR/venv"
"$INSTALL_DIR/venv/bin/python" -m pip install --disable-pip-version-check "$INSTALL_DIR/source" 'Pillow>=10,<12'
install -m 644 "$BUNDLE_DIR/quarkpan-probe.py" "$INSTALL_DIR/quarkpan-probe.py"
install -d -o www -g www -m 700 "$STATE_DIR"
runuser -u www -- "$INSTALL_DIR/venv/bin/python" -c 'from quark_client import QuarkClient; from quark_client.auth.api_login import APILogin; import qrcode; from PIL import Image; print("QuarkPan 导入检查通过")'
echo '安装完成。未重启服务、未修改 .env 或笔记、未开启自动任务。'
echo '下一步：'
echo 'runuser -u www -- /opt/live-replay-quarkpan-test/venv/bin/python /opt/live-replay-quarkpan-test/quarkpan-probe.py login-start'
