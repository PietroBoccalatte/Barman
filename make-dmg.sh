#!/bin/bash
# Builds Aside.app and packages it as dist/Aside.dmg: a drag-to-Applications installer with the
# app icon, a styled window and an Applications shortcut. Runs on your Mac (needs hdiutil, which
# ships with macOS, and the Xcode Command Line Tools for the build).
#
#   ./make-dmg.sh           build + package
#   ./make-dmg.sh --open    ... and open the finished DMG
#
# Optional:  SIGN_ID="My Cert Name" ./make-dmg.sh   (keeps Screen Recording permission across rebuilds)
set -euo pipefail
cd "$(dirname "$0")"

kit() { plutil -extract "$1" raw -o - BrandKit.json 2>/dev/null || true; }
VOL="$(kit appName)"; VOL="${VOL:-Aside}"
FILE="$(printf '%s' "$VOL" | tr -cd 'A-Za-z0-9_-')"; FILE="${FILE:-Aside}"
STAGE="dist/stage"
RW="dist/rw.dmg"
OUT="dist/$FILE.dmg"

echo "==> Building the app"
./build.sh

echo "==> Preparing the disk image"
rm -rf dist
mkdir -p "$STAGE/.background"
cp -R "build/$FILE.app" "$STAGE/$FILE.app"
ln -s /Applications "$STAGE/Applications"
[[ -f Resources/dmg-background.png ]] && cp Resources/dmg-background.png "$STAGE/.background/background.png"
cp Resources/applet.icns "$STAGE/.VolumeIcon.icns"

# Make sure a previous run didn't leave the volume mounted
hdiutil detach "/Volumes/$VOL" -force >/dev/null 2>&1 || true

SIZE_MB=$(( $(du -sm "$STAGE" | cut -f1) + 20 ))
hdiutil create -srcfolder "$STAGE" -volname "$VOL" -fs HFS+ -format UDRW -size "${SIZE_MB}m" "$RW" -ov -quiet

echo "==> Styling the installer window (Finder may ask permission to be controlled; it's optional)"
DEV=$(hdiutil attach "$RW" -readwrite -noverify -noautoopen | head -1 | awk '{print $1}')
sleep 2

# Show the custom volume icon (SetFile comes with the Command Line Tools)
if command -v SetFile >/dev/null 2>&1; then SetFile -a C "/Volumes/$VOL" || true; fi

HAS_BG=""
[[ -f "$STAGE/.background/background.png" ]] && HAS_BG="yes"

osascript >/dev/null 2>&1 <<EOF || echo "    (Couldn't style the window; the DMG still works, just with the plain look.)"
tell application "Finder"
  tell disk "$VOL"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 860, 542}
    set opts to the icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to 112
    set text size of opts to 13
    if "$HAS_BG" is "yes" then set background picture of opts to file ".background:background.png"
    set position of item "$FILE.app" of container window to {170, 190}
    set position of item "Applications" of container window to {490, 190}
    update without registering applications
    delay 2
    close
  end tell
end tell
EOF

sync
hdiutil detach "$DEV" -quiet || { sleep 3; hdiutil detach "$DEV" -force -quiet; }

echo "==> Compressing"
hdiutil convert "$RW" -format UDZO -imagekey zlib-level=9 -o "$OUT" -ov -quiet
rm -rf "$RW" "$STAGE"

echo
echo "Done: $(pwd)/$OUT  ($(du -h "$OUT" | cut -f1))"
echo "Open it and drag $VOL onto Applications."
[[ "${1:-}" == "--open" ]] && open "$OUT"
exit 0
