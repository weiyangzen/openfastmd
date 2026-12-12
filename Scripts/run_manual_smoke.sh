#!/usr/bin/env bash

set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${script_dir}/.." && pwd)"
fixture_dir="${repo_root}/Tests/Fixtures/Markdown"
fixture_file="${fixture_dir}/basic.md"
cjk_fixture="${fixture_dir}/cjk.md"
negative_fixture="${fixture_dir}/not-markdown.txt"
manual_plan="${repo_root}/Docs/Manual_Test_Plan.md"
logs_dir="${repo_root}/Docs/Test_Logs"

required_files=(
  "${fixture_file}"
  "${cjk_fixture}"
  "${negative_fixture}"
  "${manual_plan}"
)

for required_file in "${required_files[@]}"; do
  if [[ ! -f "${required_file}" ]]; then
    echo "Required smoke artifact not found: ${required_file}" >&2
    exit 1
  fi
done

attempt_finder_list_view() {
  /usr/bin/osascript <<'APPLESCRIPT' >/dev/null 2>&1 &
tell application "Finder"
  activate
  if (count of Finder windows) is greater than 0 then
    set current view of front Finder window to list view
  end if
end tell
APPLESCRIPT

  local osa_pid=$!
  local elapsed=0

  while kill -0 "${osa_pid}" >/dev/null 2>&1; do
    if (( elapsed >= 5 )); then
      kill "${osa_pid}" >/dev/null 2>&1 || true
      wait "${osa_pid}" 2>/dev/null || true
      printf 'Warning: Finder list-view request timed out; switch Finder to list view manually if needed.\n' >&2
      return 0
    fi

    sleep 1
    elapsed=$((elapsed + 1))
  done

  wait "${osa_pid}" 2>/dev/null || true
}

mkdir -p "${logs_dir}"

timestamp="$(date +%Y%m%d-%H%M%S)"
session_note="${logs_dir}/manual-smoke-${timestamp}.md"
app_log="${logs_dir}/manual-smoke-${timestamp}.app.log"
webbundle_dir="${repo_root}/build/smoke-webbundle"

accessibility_status="$(
  swift -e 'import ApplicationServices; print(AXIsProcessTrusted() ? "trusted" : "not trusted")' 2>/dev/null || echo "unknown"
)"

cat > "${session_note}" <<EOF
# Manual Smoke Session ${timestamp}

- Fixtures: Tests/Fixtures/Markdown/ ({basic,cjk}.md, not-markdown.txt)
- Manual plan: Docs/Manual_Test_Plan.md
- App log: Docs/Test_Logs/$(basename "${app_log}")
- Accessibility trusted before launch: ${accessibility_status}

## Checklist

- [ ] Menu-bar status item appears
- [ ] Pause/Resume monitoring toggles cleanly
- [ ] Space previews the single selected \`basic.md\` via bundled WebBundle
- [ ] Space previews the single selected \`cjk.md\`
- [ ] Space falls through to Quick Look for \`not-markdown.txt\`, empty selection, and multi-selection
- [ ] Selection change alone never opens or reads a preview file
- [ ] Second Space closes the visible preview
- [ ] Escape closes the visible preview
- [ ] Finder rename/search fields keep ordinary Space input
- [ ] Preview hides when Finder loses focus (when unpinned)
- [ ] Inline edit / diagram patch saves atomically and detects external mtime/size conflict
- [ ] Second edition trigger mutex yields cleanly when peer edition holds the trigger lock

## Notes

EOF

cd "${repo_root}"

echo "==> Building WebBundle"
FASTMD_WIRING_ENTRY="${repo_root}/packages/edition-wiring" npm --prefix ui run build -- --outDir "${webbundle_dir}" --emptyOutDir

echo "==> Building FastMD"
swift build --package-path apps/macos

app_binary="${repo_root}/apps/macos/.build/debug/FastMD"
if [[ ! -x "${app_binary}" ]]; then
  echo "Expected app binary not found after build: ${app_binary}" >&2
  exit 1
fi

echo "==> Opening manual plan and fixture directory"
open "${manual_plan}"
open "${fixture_dir}"
sleep 1
attempt_finder_list_view

echo "==> Launching FastMD"
FASTMD_WEB_BUNDLE_DIR="${webbundle_dir}" "${app_binary}" > "${app_log}" 2>&1 &
app_pid=$!

cleanup() {
  if kill -0 "${app_pid}" >/dev/null 2>&1; then
    kill "${app_pid}" >/dev/null 2>&1 || true
    wait "${app_pid}" 2>/dev/null || true
  fi
}

trap cleanup EXIT

printf '\n'
printf 'Manual smoke session started (Select -> Space flow).\n'
printf 'Accessibility status before launch: %s\n' "${accessibility_status}"
printf 'Session log template: Docs/Test_Logs/%s\n' "$(basename "${session_note}")"
printf 'App log: Docs/Test_Logs/%s\n' "$(basename "${app_log}")"
printf '\n'
printf 'In Finder, select exactly one Markdown fixture and press Space; then verify non-Markdown, empty, multi-selection, and text-edit pass through.\n'
printf '\n'
read -r -p "Press Enter after the smoke pass to stop FastMD..."

printf 'FastMD stopped. Update %s with the observed pass or fail results.\n' "${session_note}"
