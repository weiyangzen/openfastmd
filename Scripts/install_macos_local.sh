#!/usr/bin/env bash
# Build FastMD.app (open or closed edition), bundle WebBundle, sign with a stable local identity,
# install to /Applications (or FASTMD_INSTALL_DIR), and launch it.
#
# A stable self-signed identity gives a designated requirement ("certificate leaf = H...") that survives
# rebuilds so macOS Accessibility and Input Monitoring grants are given once per bundle identifier.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
EDITION=open
RESET_PERMISSIONS=0
DEST=${FASTMD_INSTALL_DIR:-/Applications}
KEYCHAIN="$HOME/Library/Keychains/fastmd-local-signing.keychain-db"
SECRETS_DIR="$HOME/.config/fastmd"
SECRETS="$SECRETS_DIR/signing.env"
CN="FastMD Local Signing"
DERIVED="$ROOT/build/macos-local"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --edition)
      EDITION=${2:?missing --edition value}
      shift 2
      ;;
    --edition=*)
      EDITION=${1#*=}
      shift
      ;;
    --reset-permissions)
      RESET_PERMISSIONS=1
      shift
      ;;
    -h|--help)
      printf 'Usage: %s [--edition open|closed] [--reset-permissions]\n' "$0"
      exit 0
      ;;
    *)
      printf 'install_macos_local: unknown argument: %s\n' "$1" >&2
      exit 2
      ;;
  esac
done

case "$EDITION" in
  open) XCODE_CONFIG=OpenRelease ;;
  closed) XCODE_CONFIG=ClosedRelease ;;
  *) printf 'install_macos_local: unsupported edition: %s\n' "$EDITION" >&2; exit 2 ;;
esac

log() { printf '==> %s\n' "$*"; }
die() { printf 'install_macos_local: %s\n' "$*" >&2; exit 1; }

eval "$(
  python3 - "$ROOT" "$EDITION" <<'PY'
import json, shlex, subprocess, sys
root, edition = sys.argv[1], sys.argv[2]
raw = subprocess.check_output(
    ["python3", f"{root}/tools/fm_release/fm_release", "derive", "--edition", edition, "--host", "macos", "--format", "json"],
    text=True,
)
d = json.loads(raw)
for key, var in [
    ("displayName", "DISPLAY_NAME"),
    ("appId", "APP_BUNDLE_ID"),
    ("versionCore", "VERSION_CORE"),
    ("buildNumber", "BUILD_NUMBER"),
]:
    print(f"{var}={shlex.quote(str(d[key]))}")
PY
)"

ensure_identity() {
  if [[ -f "$KEYCHAIN" && -f "$SECRETS" ]]; then
    return
  fi
  log "creating stable local signing identity ($CN)"
  mkdir -p "$SECRETS_DIR"
  chmod 700 "$SECRETS_DIR"
  local pass tmp
  pass=$(openssl rand -hex 24)
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' RETURN
  printf '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=%s\n[ext]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n' "$CN" >"$tmp/cert.cnf"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$tmp/key.pem" -out "$tmp/cert.pem" -days 3650 -config "$tmp/cert.cnf" 2>/dev/null
  openssl pkcs12 -export -inkey "$tmp/key.pem" -in "$tmp/cert.pem" -out "$tmp/id.p12" -passout "pass:$pass" \
    -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1
  rm -f "$KEYCHAIN"
  security create-keychain -p "$pass" "$KEYCHAIN"
  security set-keychain-settings "$KEYCHAIN"
  security unlock-keychain -p "$pass" "$KEYCHAIN"
  security import "$tmp/id.p12" -k "$KEYCHAIN" -P "$pass" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple: -s -k "$pass" "$KEYCHAIN" >/dev/null
  umask 077
  printf 'FASTMD_SIGNING_KEYCHAIN_PASSWORD=%s\n' "$pass" >"$SECRETS"
}

sign_app() {
  local app=$1 pass hash old
  # shellcheck disable=SC1090
  pass=$(sed -n 's/^FASTMD_SIGNING_KEYCHAIN_PASSWORD=//p' "$SECRETS")
  [[ -n "$pass" ]] || die "signing password missing in $SECRETS"
  security unlock-keychain -p "$pass" "$KEYCHAIN"
  hash=$(security find-identity -p codesigning "$KEYCHAIN" | awk '/1\)/{print $2; exit}')
  [[ -n "$hash" ]] || die "no signing identity in $KEYCHAIN"
  old=$(security list-keychains -d user | sed -e 's/^ *"//' -e 's/" *$//')
  # shellcheck disable=SC2086
  security list-keychains -d user -s $old "$KEYCHAIN"
  local status=0
  codesign --force --deep --timestamp=none -s "$hash" "$app" || status=$?
  # shellcheck disable=SC2086
  security list-keychains -d user -s $old
  security lock-keychain "$KEYCHAIN"
  [[ $status -eq 0 ]] || die "codesign failed"
  codesign --verify --deep --strict "$app" 2>/dev/null || true
  log "signed: $(codesign -dr - "$app" 2>&1 | sed -n 's/^designated => //p')"
}

prepare_webbundle() {
  WEB_BUNDLE_DIR=${FASTMD_WEB_BUNDLE_DIR:-"$DERIVED/WebBundle"}
  if [[ -n "${FASTMD_WEB_BUNDLE_DIR:-}" ]]; then
    [[ -f "$WEB_BUNDLE_DIR/index.html" ]] || die "FASTMD_WEB_BUNDLE_DIR missing index.html: $WEB_BUNDLE_DIR"
    return
  fi
  log "building WebBundle ($EDITION)"
  local wiring="$ROOT/packages/edition-wiring"
  [[ $EDITION == open ]] || wiring="$ROOT/closed/edition"
  [[ -d "$wiring" ]] || wiring="$ROOT/packages/edition-wiring"
  FASTMD_WIRING_ENTRY="$wiring" npm --prefix "$ROOT/ui" run build -- --outDir "$WEB_BUNDLE_DIR" --emptyOutDir
}

build_app() {
  log "building $DISPLAY_NAME ($XCODE_CONFIG, $APP_BUNDLE_ID $VERSION_CORE [$BUILD_NUMBER])"
  rm -rf "$DERIVED"
  prepare_webbundle
  xcodebuild -project "$ROOT/apps/macos/FastMD.xcodeproj" -scheme FastMD -configuration "$XCODE_CONFIG" \
    -derivedDataPath "$DERIVED" CODE_SIGNING_ALLOWED=NO \
    MARKETING_VERSION="$VERSION_CORE" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
    PRODUCT_BUNDLE_IDENTIFIER="$APP_BUNDLE_ID" INFOPLIST_KEY_CFBundleDisplayName="$DISPLAY_NAME" \
    FASTMD_WEB_BUNDLE_DIR="$WEB_BUNDLE_DIR" -quiet build
  BUILT="$DERIVED/Build/Products/$XCODE_CONFIG/FastMD.app"
  [[ -d "$BUILT" ]] || die "build produced no $BUILT"
}

install_app() {
  local target_app="$DEST/$DISPLAY_NAME.app"
  if pgrep -f "$target_app/Contents/MacOS/" >/dev/null 2>&1; then
    log "quitting running $DISPLAY_NAME"
    osascript -e "tell application id \"$APP_BUNDLE_ID\" to quit" >/dev/null 2>&1 || pkill -f "$target_app/Contents/MacOS/" || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "$target_app/Contents/MacOS/" >/dev/null 2>&1 || break; sleep 0.5; done
    pkill -f "$target_app/Contents/MacOS/" 2>/dev/null || true
  fi
  log "installing to $target_app"
  rm -rf "$target_app"
  ditto "$BUILT" "$target_app"
  if [[ "$RESET_PERMISSIONS" == "1" ]]; then
    log "resetting stale Accessibility / Input Monitoring grants for $APP_BUNDLE_ID"
    tccutil reset Accessibility "$APP_BUNDLE_ID" >/dev/null || true
    tccutil reset ListenEvent "$APP_BUNDLE_ID" >/dev/null || true
  fi
  log "launching $target_app"
  open "$target_app"
}

ensure_identity
build_app
sign_app "$BUILT"
install_app
log "done. If macOS asks, enable $DISPLAY_NAME under Privacy & Security > Accessibility and > Input Monitoring."
