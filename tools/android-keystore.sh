#!/usr/bin/env bash
# Creates the Android release keystore once and stores it as GitHub repository secrets.
# Usage: tools/android-keystore.sh [path/to/release.jks]   (the file must not exist yet)
set -euo pipefail
JKS="${1:-$HOME/rawboy-viewer-release.jks}"
ALIAS=rawboy-viewer
REPO=lexusag/RawBoyImageViewer
[ -e "$JKS" ] && { echo "$JKS exists; refusing to overwrite." >&2; exit 1; }
PASS="$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)"
keytool -genkeypair -v -keystore "$JKS" -storetype PKCS12 -alias "$ALIAS" -keyalg RSA -keysize 4096 \
  -validity 36500 -storepass "$PASS" -keypass "$PASS" -dname "CN=RawBoy Viewer"
B64="$(base64 < "$JKS" | tr -d '\n')"
if command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  printf '%s' "$B64" | gh secret set ANDROID_KEYSTORE_BASE64 -R "$REPO"
  printf '%s' "$PASS" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
  printf '%s' "$ALIAS" | gh secret set ANDROID_KEY_ALIAS -R "$REPO"
  printf '%s' "$PASS" | gh secret set ANDROID_KEY_PASSWORD -R "$REPO"
  echo "Secrets set on $REPO."
else
  echo "Set these repository secrets:"
  echo "ANDROID_KEYSTORE_BASE64=$B64"
  echo "ANDROID_KEYSTORE_PASSWORD=$PASS"
  echo "ANDROID_KEY_ALIAS=$ALIAS"
  echo "ANDROID_KEY_PASSWORD=$PASS"
fi
echo "Back up $JKS and this password: $PASS"
