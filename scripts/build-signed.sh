#!/bin/bash
# Builds Perch signed with its own certificate (~/.tauri/letterbox-signing.p12), so macOS sees every build as the
# same app and the Keychain does not ask again for the mail cache key.
set -euo pipefail
cd "$(dirname "$0")/.."
identity=C4362CBD404F47BC69CD4F361F7F463AC41C66E0
work=$(mktemp -d)
keychain=$work/signing.keychain-db
before=()
while IFS= read -r line; do before+=("$(sed 's/^ *"//;s/"$//' <<<"$line")"); done < <(security list-keychains -d user)
cleanup() { security list-keychains -d user -s "${before[@]}"; security delete-keychain "$keychain" 2>/dev/null || true; rm -rf "$work"; }
trap cleanup EXIT
password=$(uuidgen)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$HOME/.tauri/letterbox-signing.p12" -k "$keychain" -P letterbox -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" "${before[@]}"
APPLE_SIGNING_IDENTITY=$identity npx tauri build "$@"
codesign --verify --deep --strict src-tauri/target/release/bundle/macos/Perch.app
echo "Signed."
# macOS refuses notifications to an app run from the build folder, so the one that is used lives here.
mkdir -p "$HOME/Applications"
ditto src-tauri/target/release/bundle/macos/Perch.app "$HOME/Applications/Perch.app"
echo "Installed in ~/Applications."
