#!/bin/bash
set -euo pipefail
app="../wenshu-merge-090/文枢-整合版.app"
ditto node_modules/electron/dist/Electron.app "$app"
res="$app/Contents/Resources"
cp ../wenshu-merge-090/merged.asar "$res/app.asar"
rm -f "$res/default_app.asar"
plutil -replace CFBundleIdentifier -string 'local.wenshu.integrated' "$app/Contents/Info.plist"
for key in CFBundleName CFBundleDisplayName; do
 plutil -replace "$key" -string 文枢 "$app/Contents/Info.plist"
done
for key in CFBundleVersion CFBundleShortVersionString; do
 plutil -replace "$key" -string 0.10.0 "$app/Contents/Info.plist"
done
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
