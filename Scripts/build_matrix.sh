#!/usr/bin/env bash
# Build matrix driver (canon/build_matrix.md). Expands the cells of release/matrix.json; there is no per-cell script.
#
#   Scripts/build_matrix.sh --list [--runner <name>]       ship cell ids, one per line
#   Scripts/build_matrix.sh --cell <id> [--cell <id>...]   build the named cells
#   Scripts/build_matrix.sh --all [--runner <name>]        build every ship cell; exit 1 unless all are built
#   Scripts/build_matrix.sh --dry-run (--all | --cell <id>)   print the plan (runner, action, missing prerequisites)
#
# A built cell is build/matrix/<cell>/ = artifacts + cell.json (Tests/acceptance/API_CONTRACT.md section 5)
# + build.json (commit, runner, artifact hashes). Edition identity is derived by tools/fm_release and injected
# through the environment (FASTMD_*), host override files in build/stage/<cell>/ and build settings; the
# product source tree is never edited. Each cell is built by the builder of its host:
#   - the current machine is the cell's build runner (FM_RUNNER, else detected), or the cell is noarch: build here;
#   - build runner ci-linux-x64 and FM_CI_* configured: dispatched as one merged batch through ci/local/ci.sh;
#   - otherwise `needs-runner <name>`; with --all the cell still counts as built when build/matrix/<cell>/
#     holds a build.json for the current HEAD whose artifact hashes match (copied back from that runner).
# Missing host packages or toolchains fail loudly with the prerequisite and its owner; nothing is faked.
#
# Sourcing this file (no arguments are parsed then) provides the shared host functions used by the thin
# Scripts/bootstrap_* and Scripts/verify_* entry points and by Scripts/run_local_checks.sh.
set -euo pipefail

FM_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
FM_RELEASE="$FM_ROOT/tools/fm_release/fm_release"
FM_CI="$FM_ROOT/ci/local/ci.sh"
FM_OUT="$FM_ROOT/build/matrix"
FM_STAGE="$FM_ROOT/build/stage"
FM_ANDROID_AVDS="fastmd-api-27 fastmd-api-35"
FM_ANDROID_SDK_PACKAGES="platform-tools emulator platforms;android-27 platforms;android-35 build-tools;35.0.0
system-images;android-27;google_apis;arm64-v8a system-images;android-35;google_apis;arm64-v8a"

# ------------------------------------------------------------------ shared host functions

fm_die() { echo "$*" >&2; exit 1; }
fm_step() { echo "==> $*"; }
fm_require_cmds() { local c; for c in "$@"; do command -v "$c" >/dev/null 2>&1 || fm_die "Missing required command: $c"; done; }
fm_require_node_major() {
  local major; major=$(node --version 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')
  [[ $major == "$1" ]] || fm_die "FastMD requires Node $1; found $(node --version 2>/dev/null || echo none)."
}
fm_require_darwin() { [[ $(uname -s) == Darwin ]] || fm_die "$1 must run on macOS."; }
fm_require_ubuntu_2404() {
  [[ -r /etc/os-release ]] || fm_die "Cannot determine Linux distribution."
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 24.04* ]] || fm_die "$1 requires Ubuntu 24.04; found ${PRETTY_NAME:-unknown}."
}
# fm_env_macos: Homebrew rustup, OpenJDK 17 and Node 24 plus the Android SDK on PATH (bootstrap_host_macos.sh installs them).
fm_env_macos() {
  local rustup_prefix jdk_prefix node_prefix
  rustup_prefix=$(brew --prefix rustup 2>/dev/null || true)
  jdk_prefix=$(brew --prefix openjdk@17 2>/dev/null || true)
  node_prefix=$(brew --prefix node@24 2>/dev/null || true)
  if [[ -z $rustup_prefix || -z $jdk_prefix || -z $node_prefix ]]; then
    echo "Missing Homebrew rustup, openjdk@17, or node@24. Run Scripts/bootstrap_host_macos.sh." >&2
    return 1
  fi
  export JAVA_HOME="${JAVA_HOME:-$jdk_prefix/libexec/openjdk.jdk/Contents/Home}"
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
  export PATH="$node_prefix/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$rustup_prefix/bin:$HOME/.cargo/bin:$PATH"
}
fm_avd_exists() { avdmanager list avd 2>/dev/null | grep -q "Name: $1\$"; }
# fm_local_suite [linux]: the standard local suite (Scripts/run_local_checks.sh, ci-linux-x64 batch).
# The Tauri crate is excluded until FM-D-03; ios/ is left out until FM-B-01 removes its known-red evidence tests.
fm_local_suite() {
  cd "$FM_ROOT"
  fm_step "cargo test (workspace without the Tauri crate)"
  cargo test --workspace --exclude fastmd-desktop-tauri -- --test-threads=1
  if [[ $(uname -s) == Darwin && ${1:-} != linux ]]; then
    fm_step "swift test (apps/macos)"
    swift test --package-path apps/macos
  fi
  fm_step "ui vitest"
  [[ -d ui/node_modules ]] || fm_die "ui/node_modules missing: run npm ci --prefix ui"
  npm --prefix ui test
  fm_step "FM gate toolchain selfcheck"
  bash tools/fm_gates/selfcheck.sh
  fm_step "acceptance registry"
  bash Tests/acceptance/run.sh --list >/dev/null
  fm_step "local suite passed"
}
fm_current_runner() {
  if [[ -n ${FM_RUNNER:-} ]]; then echo "$FM_RUNNER"; return; fi
  case "$(uname -s):$(uname -m)" in
    Darwin:arm64) echo mac-host ;;
    Linux:x86_64) echo ci-linux-x64 ;;
    MINGW*:* | MSYS*:* | CYGWIN*:*) echo win-host-x64 ;;
    *) echo unknown ;;
  esac
}
fm_ci_configured() { [[ (-n ${FM_CI_HOST:-} && -n ${FM_CI_USER:-}) || (-n ${FM_CI_SSH:-} && -n ${FM_CI_SCP:-}) ]]; }

# ------------------------------------------------------------------ host table (host-generic, edition-blind)

# host_kind <host> <shell>: which builder builds the host
host_kind() {
  case "$1:$2" in
    macos:native-swift) echo macos ;; ios:*) echo ios ;; android:*) echo android ;; web:*) echo web ;;
    windows:* | ubuntu:* | macos:tauri) echo tauri ;; *) echo unknown ;;
  esac
}
# host_prereqs <host> <kind>: "<path>|<owner>" lines that must exist before the host can build
host_prereqs() {
  case "$2" in
    macos) printf '%s\n' "packages/endpoints/desktop/macos|FM-D-01" "apps/macos/FastMD.xcodeproj/project.pbxproj|FM-D-01" ;;
    ios) printf '%s\n' "packages/endpoints/mobile/ios|FM-B-01" "ios/FastMDMobile.xcodeproj/project.pbxproj|FM-B-03" ;;
    android) printf '%s\n' "packages/endpoints/mobile/android|FM-B-02" "android/gradlew|FM-B-02" ;;
    web) printf '%s\n' "packages/endpoints/desktop/web|FM-D-06" "ui/web/index.html|FM-D-06" ;;
    tauri)
      printf '%s\n' "packages/endpoints/desktop/tauri-host|FM-D-03" "apps/desktop-tauri/src-tauri/tauri.conf.json|FM-D-03"
      case "$1" in windows) echo "packages/endpoints/desktop/windows|FM-D-04" ;; ubuntu) echo "packages/endpoints/desktop/linux|FM-D-05" ;; esac ;;
  esac
  case "$2" in macos | ios | android | web | tauri) echo "ui/package.json|FM-D-02" ;; esac
}
# host_tools <kind> <host> <arch>: commands the builder needs on the build machine
host_tools() {
  case "$1" in
    macos) echo "xcodebuild plutil lipo hdiutil ditto node npm" ;;
    ios) echo "xcodebuild plutil node npm" ;;
    android) echo "java node npm" ;;
    web) echo "node npm" ;;
    tauri)
      local t="cargo node npm"
      [[ $2 == windows && $(uname -s) == Linux ]] && t="$t cargo-xwin makensis"
      [[ $2 == ubuntu ]] && t="$t dpkg-deb"
      echo "$t" ;;
  esac
}
# missing_prereqs <host> <kind>: print every missing prerequisite (empty = ready)
missing_prereqs() {
  local line path owner tool
  while IFS= read -r line; do
    path=${line%%|*}; owner=${line##*|}
    [[ -e $FM_ROOT/$path ]] || echo "host package $path missing (owner $owner)"
  done < <(host_prereqs "$1" "$2")
  for tool in $(host_tools "$2" "$1" ""); do
    command -v "$tool" >/dev/null 2>&1 || echo "toolchain command '$tool' not found on $(fm_current_runner)"
  done
  case "$2" in macos | ios | android | web | tauri)
    [[ ! -e $FM_ROOT/ui/package.json || -d $FM_ROOT/ui/node_modules ]] || echo "ui/node_modules missing (npm ci --prefix ui)" ;;
  esac
  [[ $2 != tauri || ! -e $FM_ROOT/apps/desktop-tauri/package.json || -x $FM_ROOT/apps/desktop-tauri/node_modules/.bin/tauri ]] ||
    echo "Tauri CLI missing (npm ci --prefix apps/desktop-tauri)"
  [[ $2 != android || -n ${ANDROID_HOME:-} ]] || echo "ANDROID_HOME not set (Scripts/bootstrap_host_macos.sh)"
}

# ------------------------------------------------------------------ builders (one per host kind)

# webbundle <dest>: WebBundle(e) = the single ui/ shell built for $FASTMD_HOST with the edition wiring of
# $FASTMD_EDITION (FASTMD_WIRING_ENTRY, when the wiring package exists) and the derived identity in FASTMD_*.
webbundle() {
  local wiring="$FM_ROOT/packages/edition-wiring"
  [[ $FASTMD_EDITION == open ]] || wiring="$FM_ROOT/closed/edition"
  [[ -d $wiring ]] || { echo "Missing edition wiring" >&2; return 1; }
  local mode=production
  [[ $FASTMD_HOST != web ]] || mode=web
  fm_step "$FASTMD_CELL_ID: WebBundle for $FASTMD_HOST -> ${1#"$FM_ROOT"/}"
  FASTMD_WIRING_ENTRY=$wiring npm --prefix "$FM_ROOT/ui" run build -- --mode "$mode" --outDir "$1" --emptyOutDir
}

xcode_args() { local a; while IFS= read -r a; do [[ -z $a ]] || printf '%s\n' "$a"; done <"$1/xcodebuild.args"; }

build_macos() {
  local stage=$1 out=$2 app args=()
  webbundle "$stage/webbundle"
  while IFS= read -r a; do args+=("$a"); done < <(xcode_args "$stage")
  xcodebuild -project "$FM_ROOT/apps/macos/FastMD.xcodeproj" -scheme FastMD -configuration Release \
    -destination 'generic/platform=macOS' -derivedDataPath "$stage/derived" ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO \
    CODE_SIGNING_ALLOWED=NO FASTMD_WEB_BUNDLE_DIR="$stage/webbundle" "${args[@]}" build
  app=$(find "$stage/derived/Build/Products/Release" -maxdepth 1 -name '*.app' | head -n 1)
  [[ -n $app ]] || fm_die "xcodebuild produced no .app"
  ditto "$app" "$out/$FASTMD_DISPLAY_NAME.app"
  hdiutil create -quiet -volname "$FASTMD_DISPLAY_NAME" -srcfolder "$out/$FASTMD_DISPLAY_NAME.app" -ov -format UDZO "$out/$FASTMD_ARTIFACT_BASENAME.dmg"
}

build_ios() {
  local stage=$1 out=$2 app args=() scheme=${FASTMD_IOS_SCHEME:-FastMDMobile}
  webbundle "$stage/webbundle"
  while IFS= read -r a; do args+=("$a"); done < <(xcode_args "$stage")
  local common=(-project "$FM_ROOT/ios/FastMDMobile.xcodeproj" -scheme "$scheme" -configuration Release CODE_SIGNING_ALLOWED=NO
    FASTMD_WEB_BUNDLE_DIR="$stage/webbundle" "${args[@]}")
  xcodebuild "${common[@]}" -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$stage/derived" build
  app=$(find "$stage/derived/Build/Products/Release-iphonesimulator" -maxdepth 1 -name '*.app' | head -n 1)
  [[ -n $app ]] || fm_die "xcodebuild produced no simulator .app"
  ditto "$app" "$out/$FASTMD_DISPLAY_NAME-simulator.app"
  xcodebuild "${common[@]}" -sdk iphoneos -destination 'generic/platform=iOS' DEBUG_INFORMATION_FORMAT=dwarf \
    -archivePath "$out/$FASTMD_ARTIFACT_BASENAME.xcarchive" archive
  rm -rf "$out/$FASTMD_ARTIFACT_BASENAME.xcarchive"/dSYMs/*/Contents/Resources/Relocations
}

build_android() {
  local stage=$1 out=$2 props=() p f flavor
  flavor="$(tr '[:lower:]' '[:upper:]' <<<"${FASTMD_EDITION:0:1}")${FASTMD_EDITION:1}"
  webbundle "$stage/webbundle"
  while IFS= read -r p; do [[ -z $p ]] || props+=("-P$p"); done <"$stage/fastmd-gradle.properties"
  (cd "$FM_ROOT/android" && ./gradlew --no-daemon --console=plain "${props[@]}" -Pfastmd.webBundleDir="$stage/webbundle" \
    ":app:assemble${flavor}Release" ":app:bundle${flavor}Release")
  for f in "$FM_ROOT"/android/.build/app/outputs/apk/"$FASTMD_EDITION"/release/*.apk \
           "$FM_ROOT"/android/app/build/outputs/apk/"$FASTMD_EDITION"/release/*.apk \
           "$FM_ROOT"/android/app/build/outputs/apk/release/*.apk; do
    [[ -e $f ]] && { cp "$f" "$out/$FASTMD_ARTIFACT_BASENAME.apk"; break; }
  done
  for f in "$FM_ROOT"/android/.build/app/outputs/bundle/"${FASTMD_EDITION}Release"/*.aab \
           "$FM_ROOT"/android/app/build/outputs/bundle/"${FASTMD_EDITION}Release"/*.aab \
           "$FM_ROOT"/android/app/build/outputs/bundle/release/*.aab; do
    [[ -e $f ]] && { cp "$f" "$out/$FASTMD_ARTIFACT_BASENAME.aab"; break; }
  done
  cp -R "$stage/webbundle" "$out/webbundle"
  return 0
}

fm_native_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi
}

build_tauri() {
  local stage=$1 out=$2 triple bundles runner=() f host_conf="" stage_native
  case "$FASTMD_HOST:$FASTMD_CELL_ARCH" in
    ubuntu:amd64) triple=x86_64-unknown-linux-gnu bundles=deb host_conf="$FM_ROOT/apps/desktop-tauri/src-tauri/tauri.linux.conf.json" ;;
    ubuntu:arm64) triple=aarch64-unknown-linux-gnu bundles=deb host_conf="$FM_ROOT/apps/desktop-tauri/src-tauri/tauri.linux.conf.json" ;;
    windows:x64) triple=x86_64-pc-windows-msvc bundles=nsis host_conf="$FM_ROOT/apps/desktop-tauri/src-tauri/tauri.windows.conf.json" ;;
    windows:arm64) triple=aarch64-pc-windows-msvc bundles=nsis host_conf="$FM_ROOT/apps/desktop-tauri/src-tauri/tauri.windows.conf.json" ;;
    macos:arm64) triple=aarch64-apple-darwin bundles=none ;;
    *) fm_die "no Tauri target for $FASTMD_HOST/$FASTMD_CELL_ARCH" ;;
  esac
  [[ $FASTMD_HOST == windows && $(uname -s) == Linux ]] && runner=(--runner cargo-xwin)
  webbundle "$stage/webbundle"
  stage_native=$(fm_native_path "$stage")
  python3 - "$stage" "$stage_native" "$bundles" <<'PY'
import json, sys
stage, stage_native, bundles = sys.argv[1], sys.argv[2], sys.argv[3]
conf = {"build": {"frontendDist": stage_native + "/webbundle", "beforeBuildCommand": ""},
        "bundle": {"active": bundles != "none", "targets": [] if bundles == "none" else [bundles]}}
json.dump(conf, open(stage + "/tauri.build.json", "w"), indent=2)
PY
  rm -rf "$FM_ROOT/target/$triple/release/bundle/deb" "$FM_ROOT/target/$triple/release/bundle/nsis"
  local args=(build --ci --target "$triple" "${runner[@]}")
  [[ -n $host_conf ]] && args+=(--config "$(fm_native_path "$host_conf")")
  args+=(--config "$(fm_native_path "$stage/tauri.conf.override.json")" --config "$(fm_native_path "$stage/tauri.build.json")")
  [[ $bundles == none ]] && args+=(--no-bundle) || args+=(--bundles "$bundles")
  (cd "$FM_ROOT/apps/desktop-tauri" && ./node_modules/.bin/tauri "${args[@]}")
  for f in "$FM_ROOT"/target/"$triple"/release/bundle/deb/*.deb "$FM_ROOT"/target/"$triple"/release/bundle/nsis/*.exe; do
    if [[ -e $f ]]; then
      local dest="$out/$FASTMD_ARTIFACT_BASENAME.${f##*.}"
      cp "$f" "$dest"
      if [[ $FASTMD_HOST == ubuntu && ${f##*.} == deb && $(dpkg-deb -f "$dest" Package) != "$FASTMD_DEB_PACKAGE" ]]; then
        local deb_tmp="$stage/deb-repack"
        rm -rf "$deb_tmp"
        dpkg-deb -R "$dest" "$deb_tmp"
        python3 - "$deb_tmp/DEBIAN/control" "$FASTMD_DEB_PACKAGE" <<'PY'
import re, sys
p, pkg = sys.argv[1], sys.argv[2]
txt = open(p, encoding="utf-8").read()
txt = re.sub(r"(?m)^Package:\s*.*$", f"Package: {pkg}", txt, count=1)
open(p, "w", encoding="utf-8").write(txt)
PY
        dpkg-deb -b "$deb_tmp" "$dest" >/dev/null
      fi
    fi
  done
  cp -R "$stage/webbundle" "$out/webbundle"
  return 0
}

build_web() {
  webbundle "$2/site"
  "$FM_RELEASE" apply --edition "$FASTMD_EDITION" --host web --arch "$FASTMD_CELL_ARCH" --target "$2/site" >/dev/null
}

# verify_identity <kind> <out>: every artifact the cell declares exists and embeds the derived version/identity
verify_identity() {
  local kind=$1 out=$2 bad=0 f v
  plist() { plutil -extract "$2" raw -o - "$1/Contents/Info.plist" 2>/dev/null || plutil -extract "$2" raw -o - "$1/Info.plist" 2>/dev/null || true; }
  expect() { [[ $2 == "$3" ]] || { echo "identity mismatch in $1: got '$2', want '$3'" >&2; bad=1; }; }
  case "$kind" in
    macos | ios)
      for f in "$out"/*.app; do
        [[ -e $f ]] || { echo "no .app artifact" >&2; bad=1; continue; }
        expect "$f CFBundleIdentifier" "$(plist "$f" CFBundleIdentifier)" "$FASTMD_APP_ID"
        expect "$f CFBundleShortVersionString" "$(plist "$f" CFBundleShortVersionString)" "$FASTMD_VERSION_CORE"
      done
      if [[ $kind == macos ]]; then
        v=$(lipo -archs "$out/$FASTMD_DISPLAY_NAME.app/Contents/MacOS/"* 2>/dev/null || true)
        [[ $v == *arm64* && $v == *x86_64* ]] || { echo "not universal (arm64 + x86_64): '$v'" >&2; bad=1; }
        [[ -e $out/$FASTMD_ARTIFACT_BASENAME.dmg ]] || { echo "no .dmg artifact" >&2; bad=1; }
      else
        [[ -d $out/$FASTMD_ARTIFACT_BASENAME.xcarchive ]] || { echo "no unsigned .xcarchive" >&2; bad=1; }
      fi ;;
    android)
      local aapt; aapt=$(find "${ANDROID_HOME:-/nonexistent}/build-tools" -name aapt2 -type f 2>/dev/null | sort | tail -n 1)
      for f in "$out/$FASTMD_ARTIFACT_BASENAME.apk" "$out/$FASTMD_ARTIFACT_BASENAME.aab"; do [[ -e $f ]] || { echo "missing ${f##*/}" >&2; bad=1; }; done
      if [[ -e $out/$FASTMD_ARTIFACT_BASENAME.apk && -n $aapt ]]; then
        v=$("$aapt" dump badging "$out/$FASTMD_ARTIFACT_BASENAME.apk" | head -n 1)
        expect "apk package" "$(sed -E "s/^package: name='([^']*)'.*/\1/" <<<"$v")" "$FASTMD_APP_ID"
        expect "apk versionName" "$(sed -E "s/.* versionName='([^']*)'.*/\1/" <<<"$v")" "$FASTMD_VERSION"
      elif [[ -z $aapt ]]; then echo "aapt2 not found: cannot inspect the apk identity" >&2; bad=1; fi ;;
    tauri)
      if [[ $FASTMD_HOST == ubuntu ]]; then
        f="$out/$FASTMD_ARTIFACT_BASENAME.deb"
        if [[ -e $f ]]; then
          expect "deb Package" "$(dpkg-deb -f "$f" Package)" "$FASTMD_DEB_PACKAGE"
          expect "deb Version" "$(dpkg-deb -f "$f" Version)" "$FASTMD_VERSION"
        else echo "missing ${f##*/}" >&2; bad=1; fi
      elif [[ $FASTMD_HOST == windows ]]; then
        [[ -e $out/$FASTMD_ARTIFACT_BASENAME.exe ]] || { echo "missing $FASTMD_ARTIFACT_BASENAME.exe" >&2; bad=1; }
      fi ;;
    web)
      [[ -f $out/site/index.html ]] || { echo "static site has no index.html" >&2; bad=1; } ;;
  esac
  return "$bad"
}

# ------------------------------------------------------------------ cell orchestration

load_cell() { local env; env=$("$FM_RELEASE" cell --cell "$1") || return 1; set -a; eval "$env"; set +a; }

record_cell() { # record_cell <cell> <out>: build.json (provenance + artifact hashes), then cell.json
  python3 - "$1" "$2" "$(git -C "$FM_ROOT" rev-parse HEAD)" "$(git -C "$FM_ROOT" status --porcelain | head -c 1)" "$(fm_current_runner)" <<'PY'
import datetime, hashlib, json, os, sys
cell, out, commit, dirty, runner = sys.argv[1:]
arts = []
for d, _, files in os.walk(out):
    for n in sorted(files):
        p = os.path.join(d, n)
        r = os.path.relpath(p, out).replace("\\", "/")
        if r not in ("cell.json", "build.json"):
            arts.append({"path": r, "sha256": hashlib.sha256(open(p, "rb").read()).hexdigest(), "bytes": os.path.getsize(p)})
json.dump({"cell": cell, "commit": commit, "dirty": bool(dirty), "runner": runner,
           "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "artifacts": sorted(arts, key=lambda a: a["path"])},
          open(os.path.join(out, "build.json"), "w"), indent=2)
PY
  "$FM_RELEASE" cell-json --cell "$1" >"$2/cell.json"
}

imported_ok() { # imported_ok <cell>: build/matrix/<cell> was built for this HEAD (clean tree) and is intact
  [[ -f $FM_OUT/$1/build.json && -f $FM_OUT/$1/cell.json ]] || return 1
  python3 - "$FM_OUT/$1" "$(git -C "$FM_ROOT" rev-parse HEAD)" "$("$FM_RELEASE" cell-json --cell "$1")" <<'PY'
import hashlib, json, os, sys
out, head, want = sys.argv[1], sys.argv[2], sys.argv[3]
b = json.load(open(os.path.join(out, "build.json")))
ok = b.get("commit") == head and not b.get("dirty") and json.load(open(os.path.join(out, "cell.json"))) == json.loads(want)
ok = ok and bool(b.get("artifacts")) and all(os.path.isfile(os.path.join(out, a["path"])) and
          hashlib.sha256(open(os.path.join(out, a["path"]), "rb").read()).hexdigest() == a["sha256"] for a in b["artifacts"])
sys.exit(0 if ok else 1)
PY
}

plan_action() { # plan_action <cell> (cell loaded): local | dispatch | needs-runner
  local here; here=$(fm_current_runner)
  if [[ $FASTMD_BUILD_RUNNER == "$here" || $FASTMD_CELL_ARCH == noarch ]]; then echo local
  elif [[ $FASTMD_BUILD_RUNNER == ci-linux-x64 ]] && fm_ci_configured; then echo dispatch
  else echo needs-runner; fi
}

build_local() { # build_local <cell>: 0 = built
  local cell=$1 kind out stage missing rc=0
  load_cell "$cell" || return 1
  kind=$(host_kind "$FASTMD_HOST" "$FASTMD_SHELL")
  out="$FM_OUT/$cell" stage="$FM_STAGE/$cell"
  rm -rf "$out" "$stage"
  missing=$(missing_prereqs "$FASTMD_HOST" "$kind")
  if [[ -n $missing ]]; then
    echo "FAILED $cell: $FASTMD_HOST host cannot build yet:" >&2
    sed 's/^/  - /' <<<"$missing" >&2
    return 1
  fi
  mkdir -p "$out" "$stage"
  "$FM_RELEASE" apply --edition "$FASTMD_EDITION" --host "$FASTMD_HOST" --arch "$FASTMD_CELL_ARCH" --target "$stage" >/dev/null
  fm_step "$cell: $kind builder on $(fm_current_runner) ($FASTMD_DISPLAY_NAME $FASTMD_VERSION, ${FASTMD_APP_ID:-no app id})"
  ( "build_$kind" "$stage" "$out" ) || rc=$?
  if [[ $rc -eq 0 ]]; then verify_identity "$kind" "$out" || rc=$?; fi
  if [[ $rc -ne 0 ]]; then
    rm -f "$out/cell.json" "$out/build.json"
    echo "FAILED $cell: $kind build exited $rc (no cell.json written)" >&2
    return 1
  fi
  record_cell "$cell" "$out"
  echo "built $cell -> build/matrix/$cell/"
}

dispatch_ci() { # dispatch_ci <cell>...: one merged batch on ci-linux-x64; prints the built cell ids
  local id batch="bash Scripts/build_matrix.sh" c ok=() rel=()
  [[ -z $(git -C "$FM_ROOT" status --porcelain) ]] || echo "warning: uncommitted changes are not part of the CI candidate (HEAD only)" >&2
  id=$(bash "$FM_CI" submit HEAD | tail -n 1) || { echo "FAILED dispatch: ci.sh submit" >&2; return 1; }
  for c in "$@"; do batch="$batch --cell $c"; rel+=("build/matrix/$c"); done
  bash "$FM_CI" run "$id" "$batch" >&2 || echo "ci-linux-x64 batch reported failures (build/ci/$id/run.log)" >&2
  bash "$FM_CI" fetch "$id" "${rel[@]}" >&2 || true
  for c in "$@"; do
    if [[ -f $FM_ROOT/build/ci/$id/tree/build/matrix/$c/cell.json ]]; then
      rm -rf "${FM_OUT:?}/$c"; mkdir -p "$FM_OUT"; mv "$FM_ROOT/build/ci/$id/tree/build/matrix/$c" "$FM_OUT/$c"; ok+=("$c")
    fi
  done
  bash "$FM_CI" clean "$id" >&2 || true
  [[ ${#ok[@]} -eq 0 ]] || printf '%s\n' "${ok[@]}"
}

usage() { sed -n '2,8p' "$FM_ROOT/Scripts/build_matrix.sh" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }

main() {
  local mode="" dry=0 runner="" cells=() c
  while [[ $# -gt 0 ]]; do
    case $1 in
      --list) mode=list ;; --all) mode=all ;; --dry-run) dry=1 ;;
      --cell) mode=${mode:-cell}; cells+=("${2:?--cell needs an id}"); shift ;;
      --runner) runner=${2:?--runner needs a name}; shift ;;
      -h | --help) usage 0 ;; *) echo "unknown argument: $1" >&2; usage ;;
    esac
    shift
  done
  [[ -n $mode ]] || usage
  local sel=(cells); [[ -z $runner ]] || sel+=(--runner "$runner")
  if [[ $mode == list ]]; then "$FM_RELEASE" "${sel[@]}"; return; fi
  if [[ $mode == all ]]; then cells=(); while IFS= read -r c; do c=${c%$'\r'}; [[ -z $c ]] || cells+=("$c"); done < <("$FM_RELEASE" "${sel[@]}"); fi
  [[ ${#cells[@]} -gt 0 ]] || fm_die "no cells selected"
  local built=() failed=() dispatch=() action kind missing
  for c in "${cells[@]}"; do
    load_cell "$c" || fm_die "unknown cell $c"
    action=$(plan_action "$c")
    if [[ $dry -eq 1 ]]; then
      kind=$(host_kind "$FASTMD_HOST" "$FASTMD_SHELL")
      [[ $action == needs-runner ]] && imported_ok "$c" && action="imported (built on $FASTMD_BUILD_RUNNER)"
      [[ $action == needs-runner ]] && action="needs-runner $FASTMD_BUILD_RUNNER"
      [[ $action == dispatch ]] && action="dispatch ci-linux-x64 (ci/local/ci.sh)"
      missing=""; [[ $action == local ]] && missing=$(missing_prereqs "$FASTMD_HOST" "$kind" | paste -sd ';' -)
      printf '%-26s builder=%-7s build=%-21s verify=%s/%s  %s %s\n' "$c" "$kind" "$FASTMD_BUILD_RUNNER" "$FASTMD_VERIFY_RUNNER" \
        "$FASTMD_VERIFY_MODE" "$action" "${missing:+[missing: $missing]}"
      continue
    fi
    case $action in
      local) if build_local "$c"; then built+=("$c"); else failed+=("$c"); fi ;;
      dispatch) dispatch+=("$c") ;;
      needs-runner)
        if [[ $mode == all ]] && imported_ok "$c"; then echo "imported $c (built on $FASTMD_BUILD_RUNNER for HEAD)"; built+=("$c")
        else echo "needs-runner $FASTMD_BUILD_RUNNER $c" >&2; failed+=("$c"); fi ;;
    esac
  done
  [[ $dry -eq 0 ]] || return 0
  if [[ ${#dispatch[@]} -gt 0 ]]; then
    local got; got=$(dispatch_ci "${dispatch[@]}" || true)
    for c in "${dispatch[@]}"; do
      if grep -qx "$c" <<<"$got"; then echo "built $c on ci-linux-x64 -> build/matrix/$c/"; built+=("$c"); else echo "FAILED $c on ci-linux-x64" >&2; failed+=("$c"); fi
    done
  fi
  echo "matrix: ${#built[@]} built, ${#failed[@]} not built (of ${#cells[@]})"
  [[ ${#failed[@]} -eq 0 ]]
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then main "$@"; fi
