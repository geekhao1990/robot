#!/usr/bin/env bash
set -Eeuo pipefail

PACKAGE_FILE="${1:-/tmp/ai-media-sentiment-studio-publish-20261215.tar.gz}"
APP_DIR="${2:-/www/wwwroot/app.nankaitechschool.com}"
EXPECTED_SHA256="9029a368e496338221736d87719b39cfe02a5c0d809ac375582e29b5612443b4"
SHA_FILE="${PACKAGE_FILE}.sha256"

fail() {
  echo "部署失败：$*" >&2
  exit 1
}

command -v node >/dev/null 2>&1 || fail "未找到 node"
command -v tar >/dev/null 2>&1 || fail "未找到 tar"
command -v sha256sum >/dev/null 2>&1 || fail "未找到 sha256sum"

[[ -f "$PACKAGE_FILE" ]] || fail "部署包不存在：$PACKAGE_FILE"
[[ -f "$SHA_FILE" ]] || fail "SHA256 文件不存在：$SHA_FILE"
[[ -f "$APP_DIR/src/index.js" ]] || fail "线上服务目录不正确：$APP_DIR"
[[ -d "$APP_DIR/public/admin" ]] || fail "线上后台目录不存在：$APP_DIR/public/admin"

ACTUAL_SHA="$(sha256sum "$PACKAGE_FILE" | awk '{print $1}')"
read -r DECLARED_SHA _ < "$SHA_FILE"
[[ "$DECLARED_SHA" == "$EXPECTED_SHA256" ]] \
  || fail "SHA256 文件不是 sentiment-studio-publish-20261215：$DECLARED_SHA"
[[ "$ACTUAL_SHA" == "$EXPECTED_SHA256" ]] \
  || fail "部署包 SHA256 不匹配：实际=$ACTUAL_SHA 期望=$EXPECTED_SHA256"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/sentiment-studio-publish.XXXXXX")"
cleanup() {
  rm -rf -- "$WORK_DIR"
}
trap cleanup EXIT

tar -xzf "$PACKAGE_FILE" -C "$WORK_DIR"
INSTALLER="$WORK_DIR/ai-media-sentiment-studio-publish-20261215/server/scripts/install-sentiment-studio-publish-20261215.cjs"
[[ -f "$INSTALLER" ]] || fail "部署包内缺少情绪汇总局部安装器"

echo "部署包校验通过：$ACTUAL_SHA"
echo "目标目录：$APP_DIR"
echo "仅安装 AI 自媒体情绪汇总图与发布功能"
node "$INSTALLER" "$APP_DIR"
