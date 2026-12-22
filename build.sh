#!/bin/bash
# Builds the app with the Swift toolchain only (Xcode Command Line Tools are enough).
#   ./build.sh            build into ./build/<AppName>.app
#   ./build.sh --install  build, copy to ~/Applications, and (re)launch
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v swiftc >/dev/null; then
  echo "swiftc not found. Install the tools first:  xcode-select --install" >&2
  exit 1
fi

# Name, bundle id etc. come from BrandKit.json (the one file to edit to rebrand the app).
kit() { plutil -extract "$1" raw -o - BrandKit.json 2>/dev/null || true; }
NAME="$(kit appName)";      NAME="${NAME:-Aside}"
BUNDLE_ID="$(kit bundleId)"; BUNDLE_ID="${BUNDLE_ID:-local.aside}"
FILE="$(printf '%s' "$NAME" | tr -cd 'A-Za-z0-9_-')"; FILE="${FILE:-Aside}"   # safe file name for the app

# If the colours/name/icon changed since the icon was drawn, redraw the icon and DMG artwork.
ICON_IMG="$(kit iconImage)"
LOGO_SYM="$(kit logoSymbol)"; LOGO_SYM="${LOGO_SYM:-sparkle}"
STAMP="$(kit colors.accent)|$(kit colors.accent2)|$NAME|$ICON_IMG|$LOGO_SYM"
if [[ "$(cat Resources/.brandstamp 2>/dev/null || true)" != "$STAMP" ]]; then
  if [[ -n "$ICON_IMG" ]]; then
    NEED="PIL, numpy, scipy"; PIP="pillow numpy scipy"
    MAKE_ICON=(python3 Tools/image_to_icns.py "$ICON_IMG")
  else
    NEED="PIL, numpy"; PIP="pillow numpy"
    MAKE_ICON=(python3 Tools/make_icon.py)
  fi
  if python3 -c "import $NEED" >/dev/null 2>&1; then
    echo "Brand changed: redrawing the icon and installer artwork"
    # Without a picture, put the app's own logo symbol on the icon (needs the Swift toolchain; falls back to the sparkle).
    rm -f Resources/.glyph.png
    if [[ -z "$ICON_IMG" ]]; then
      swiftc -O Tools/render_symbol.swift -o /tmp/aside-render-symbol >/dev/null 2>&1 \
        && /tmp/aside-render-symbol "$LOGO_SYM" Resources/.glyph.png >/dev/null 2>&1 \
        || { rm -f Resources/.glyph.png; echo "    (couldn't render the logo symbol for the icon; using the sparkle)"; }
    fi
    "${MAKE_ICON[@]}" && python3 Tools/make_dmg_background.py && printf '%s' "$STAMP" > Resources/.brandstamp
  else
    echo "Note: the brand changed but the icon tools aren't installed, so the icon keeps its old look."
    echo "      pip3 install $PIP   then rerun ./build.sh to redraw it."
  fi
fi

APP="build/$FILE.app"
rm -rf build
mkdir -p "$APP/Contents/MacOS"

swiftc -O -swift-version 5 \
  -target "$(uname -m)-apple-macos14.0" \
  Sources/main.swift \
  -o "$APP/Contents/MacOS/$FILE"

cp Info.plist "$APP/Contents/Info.plist"
PL="$APP/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string "$BUNDLE_ID" "$PL"
plutil -replace CFBundleName -string "$NAME" "$PL"
plutil -replace CFBundleDisplayName -string "$NAME" "$PL"
plutil -replace CFBundleExecutable -string "$FILE" "$PL"
plutil -replace NSScreenCaptureUsageDescription -string "$NAME looks at your screen only when you ask it to (the eye button or a quick action)." "$PL"
mkdir -p "$APP/Contents/Resources"
cp BrandKit.json "$APP/Contents/Resources/BrandKit.json"
cp -R Resources/web "$APP/Contents/Resources/web"
cp -R Resources/skills "$APP/Contents/Resources/skills"            # editable guides (copied to ~/.config/aside/skills on first launch)                  # chat renderer (Markdown, code, LaTeX, Mermaid)
cp Resources/applet.icns "$APP/Contents/Resources/applet.icns"   # regenerate with: python3 Tools/make_icon.py
# Ad-hoc signing ("-") works, but macOS forgets the Screen Recording grant on every rebuild.
# To keep it, create a self-signed "Code Signing" certificate in Keychain Access
# (Certificate Assistant > Create a Certificate) and run:  SIGN_ID="My Cert Name" ./build.sh --install
codesign --force --sign "${SIGN_ID:--}" "$APP" >/dev/null
echo "Built $APP"

if [[ "${1:-}" == "--install" ]]; then
  mkdir -p "$HOME/Applications"
  pkill -x "$FILE" 2>/dev/null || true
  rm -rf "$HOME/Applications/$FILE.app"
  cp -R "$APP" "$HOME/Applications/$FILE.app"
  touch "$HOME/Applications/$FILE.app"        # nudges Finder/Launchpad to pick up the new icon
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
    -f "$HOME/Applications/$FILE.app" >/dev/null 2>&1 || true
  open "$HOME/Applications/$FILE.app"
  echo "Installed to ~/Applications/$FILE.app and launched. Press Control+Option+Space (or use the menu bar icon)."
fi
