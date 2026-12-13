#!/usr/bin/env bash
set -euo pipefail

app=$1
output_dir=$2
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")

case "$(uname -m)" in
  arm64) arch=aarch64 ;;
  x86_64) arch=x64 ;;
  *) echo "Unsupported macOS architecture" >&2; exit 1 ;;
esac

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/IntentLoom.app"
codesign --verify --deep --strict "$stage/IntentLoom.app"
ln -s /Applications "$stage/Applications"

mkdir -p "$output_dir"
dmg="$output_dir/IntentLoom_${version}_${arch}.dmg"
hdiutil create -srcfolder "$stage" -volname IntentLoom -format UDZO "$dmg" >&2
hdiutil verify "$dmg" >&2
printf '%s\n' "$dmg"
