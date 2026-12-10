#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 || ( $# -eq 2 && "$2" != --notarized ) ]]; then
  echo "Usage: pnpm verify:dmg <installer.dmg> [--notarized]" >&2
  exit 1
fi

dmg="$1"
if [[ ! -s "$dmg" ]]; then
  echo "DMG was not created or is empty: $dmg" >&2
  exit 1
fi
hdiutil verify "$dmg"
codesign --verify --strict "$dmg"
codesign --display --verbose=4 "$dmg" 2>&1 | grep -F 'Authority=Developer ID Application:'

mountpoint="$(mktemp -d "${TMPDIR:-/tmp}/margin-dmg.XXXXXX")"
mounted=false
cleanup() {
  if [[ "$mounted" == true ]]; then
    hdiutil detach "$mountpoint" -quiet || return 1
  fi
  rmdir "$mountpoint"
}
trap cleanup EXIT
hdiutil attach "$dmg" -readonly -nobrowse -mountpoint "$mountpoint" -quiet
mounted=true

test -x "$mountpoint/Margin.app/Contents/MacOS/Margin"
test -L "$mountpoint/Applications"
test "$(readlink "$mountpoint/Applications")" = /Applications
test -s "$mountpoint/.DS_Store"
test -s "$mountpoint/.VolumeIcon.icns"
[[ -s "$mountpoint/.background.png" || -s "$mountpoint/.background.tiff" ]]
codesign --verify --deep --strict "$mountpoint/Margin.app"
codesign --display --verbose=4 "$mountpoint/Margin.app" 2>&1 | grep -F 'Authority=Developer ID Application:'

if [[ "${2:-}" == --notarized ]]; then
  xcrun stapler validate "$dmg"
  xcrun stapler validate "$mountpoint/Margin.app"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
  spctl --assess --type execute --verbose=2 "$mountpoint/Margin.app"
fi

echo "Verified DMG: signed installer, signed app, Applications shortcut and branded Finder assets."
