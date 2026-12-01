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
echo "▶ 本地构建 macOS ${VER}（tag=${TAG}）"

# 前置：清理上次打包失败残留的挂载点（hdiutil 挂载表被占满时 dmg 会直接失败）
for v in /Volumes/WorkBuddy* /Volumes/dmg.*; do
  [ -d "$v" ] && hdiutil detach "$v" -force >/dev/null 2>&1 || true
done

echo "▶ 1/3 构建 .app（自带 dmg 打包器在本机常挂，改用 hdiutil 自查）"
# 只要求 tauri 产出 .app —— bundle_dmg.sh（create-dmg fork）在本机反复失败：
# 挂载表残留 + codesign/AppleScript 步骤都会让它 exit 1，而 hdiutil 一行就成。
./node_modules/.bin/tauri build --bundles app

BUNDLE="src-tauri/target/release/bundle/macos/WorkBuddy Account Hub.app"
[ -d "$BUNDLE" ] || { echo "✗ 未生成 .app"; exit 1; }

OUTDIR="src-tauri/target/release/bundle/dist"
mkdir -p "$OUTDIR"
DMG="$OUTDIR/WorkBuddy.Account.Hub_${VER}_aarch64.dmg"
TGZ="$OUTDIR/WorkBuddy.Account.Hub_aarch64.app.tar.gz"

echo "▶ 打 dmg（hdiutil）"
STAGE="$(mktemp -d)"
cp -R "$BUNDLE" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "WorkBuddy Account Hub" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null 2>&1
rm -rf "$STAGE"
[ -f "$DMG" ] || { echo "✗ dmg 生成失败"; exit 1; }

echo "▶ 打 app.tar.gz（updater 用）"
( cd "$(dirname "$BUNDLE")" && tar -czf "$OLDPWD/$TGZ" "WorkBuddy Account Hub.app" )
echo "  ✓ dmg $(du -h "$DMG" | cut -f1) / tar.gz $(du -h "$TGZ" | cut -f1)"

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
  ditto "$BUNDLE" "$DEST"
  echo "  ✓ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$DEST/Contents/Info.plist")"
  open "$DEST"
else
  echo "▶ 3/3 跳过安装（加 --install 可自动装）"
fi
