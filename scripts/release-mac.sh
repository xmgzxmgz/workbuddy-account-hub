#!/usr/bin/env bash
# macOS 本地发布（2026-12-01 起 macOS 不再在 CI 构建）
#
# 用法：
#   ./scripts/release-mac.sh            # 构建当前 tauri.conf.json 的版本并补传到已存在的 Release
#   ./scripts/release-mac.sh v0.7.10    # 指定 tag（tag 必须已存在）
#   ./scripts/release-mac.sh --install  # 构建后同时安装到 /Applications
#
# 前置：rust 工具链、node、tauri CLI（tauri-app/node_modules）、已 gh auth login
# 产物：dmg + app.tar.gz（updater 用），自动 gh release upload --clobber

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$ROOT/tauri-app"
cd "$APP_DIR"

INSTALL=0
TAG=""
for a in "$@"; do
  case "$a" in
    --install) INSTALL=1 ;;
    v*) TAG="$a" ;;
  esac
done

VER=$(python3 -c "import json;print(json.load(open('src-tauri/tauri.conf.json'))['version'])")
TAG="${TAG:-v$VER}"
echo "▶ 本地构建 macOS $VER（tag=$TAG）"

echo "▶ 1/3 构建 dmg + app.tar.gz"
./node_modules/.bin/tauri build --bundles dmg,app

BUNDLE="src-tauri/target/release/bundle"
DMG="$BUNDLE/dmg/WorkBuddy.Account.Hub_${VER}_aarch64.dmg"
TGZ="$BUNDLE/macos/WorkBuddy Account Hub.app.tar.gz"

[ -f "$DMG" ] || { echo "✗ 未找到 dmg: $DMG"; exit 1; }
echo "  ✓ $(du -h "$DMG" | cut -f1)  $DMG"

echo "▶ 2/3 补传到 Release $TAG"
if gh release view "$TAG" >/dev/null 2>&1; then
  gh release upload "$TAG" "$DMG" --clobber
  [ -f "$TGZ" ] && gh release upload "$TAG" "$TGZ" --clobber || true
  echo "  ✓ 已上传"
else
  echo "  ⚠ Release $TAG 不存在（CI 可能还没创建），稍后重跑本脚本或手动："
  echo "     gh release create $TAG \"$DMG\" --title \"WorkBuddy Account Hub $TAG\""
fi

if [ "$INSTALL" = "1" ]; then
  echo "▶ 3/3 安装到 /Applications"
  DEST="/Applications/WorkBuddy Account Hub.app"
  pkill -f "workbuddy-account-hub" 2>/dev/null || true
  sleep 2
  rm -rf "$DEST"
  ditto "$BUNDLE/macos/WorkBuddy Account Hub.app" "$DEST"
  echo "  ✓ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$DEST/Contents/Info.plist")"
  open "$DEST"
else
  echo "▶ 3/3 跳过安装（加 --install 可自动装）"
fi
