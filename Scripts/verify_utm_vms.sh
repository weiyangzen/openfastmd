#!/usr/bin/env bash
# Verify the durable configuration of the two UTM runners (utm-ubuntu2404-arm64, utm-win11-arm64) on mac-host
# without starting or changing a VM.
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"

fm_require_darwin "This verifier (UTM host)"

utmctl='/Applications/UTM.app/Contents/MacOS/utmctl'
vm_root="${HOME}/Library/Containers/com.utmapp.UTM/Data/Documents"

require_plist_value() {
  local bundle="$1"
  local key="$2"
  local expected="$3"
  local actual
  actual="$(plutil -extract "${key}" raw -o - "${bundle}/config.plist")"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "${bundle}: ${key} expected ${expected}, found ${actual}." >&2
    exit 1
  fi
}

require_drive_property() {
  local bundle="$1"
  local index="$2"
  local key="$3"
  local expected="$4"
  local actual
  actual="$(plutil -extract "Drive.${index}.${key}" raw -o - "${bundle}/config.plist")"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "${bundle}: Drive.${index}.${key} expected ${expected}, found ${actual}." >&2
    exit 1
  fi
}

require_disk_size() {
  local image="$1"
  local expected_bytes="$2"
  local actual_bytes
  actual_bytes="$(qemu-img info --output=json "${image}" | plutil -extract 'virtual-size' raw -o - -)"
  if [[ "${actual_bytes}" != "${expected_bytes}" ]]; then
    echo "${image}: virtual size expected ${expected_bytes} bytes, found ${actual_bytes}." >&2
    exit 1
  fi
}

verify_ubuntu() {
  local bundle="${vm_root}/FastMD Ubuntu 24.04.utm"
  local disk_name
  [[ -d "${bundle}" ]] || { echo "Missing Ubuntu UTM bundle: ${bundle}" >&2; exit 1; }
  plutil -lint "${bundle}/config.plist" >/dev/null

  require_plist_value "${bundle}" 'Information.Name' 'FastMD Ubuntu 24.04'
  require_plist_value "${bundle}" 'System.Architecture' 'aarch64'
  require_plist_value "${bundle}" 'System.CPUCount' '6'
  require_plist_value "${bundle}" 'System.MemorySize' '10240'
  require_plist_value "${bundle}" 'QEMU.UEFIBoot' 'true'
  require_plist_value "${bundle}" 'Network.0.Mode' 'Shared'
  require_plist_value "${bundle}" 'Network.0.Hardware' 'virtio-net-pci'
  require_plist_value "${bundle}" 'Display.0.Hardware' 'virtio-ramfb'
  require_drive_property "${bundle}" 0 'ImageType' 'CD'
  require_drive_property "${bundle}" 0 'ImageName' 'ubuntu-24.04.4-arm64.iso'
  require_drive_property "${bundle}" 1 'ImageType' 'Disk'
  require_drive_property "${bundle}" 1 'Interface' 'VirtIO'
  disk_name="$(plutil -extract 'Drive.1.ImageName' raw -o - "${bundle}/config.plist")"
  [[ -f "${bundle}/Data/${disk_name}" ]] || { echo "Missing Ubuntu disk image." >&2; exit 1; }
  require_disk_size "${bundle}/Data/${disk_name}" '85899345920'
  echo 'Ubuntu UTM configuration: verified (6 CPU, 10 GiB RAM, 80 GiB disk, UEFI, NAT, ARM64 ISO).'
}

verify_windows() {
  local bundle="${vm_root}/FastMD Windows 11.utm"
  local disk_name
  [[ -d "${bundle}" ]] || { echo "Missing Windows UTM bundle: ${bundle}" >&2; exit 1; }
  plutil -lint "${bundle}/config.plist" >/dev/null

  require_plist_value "${bundle}" 'Information.Name' 'FastMD Windows 11'
  require_plist_value "${bundle}" 'System.Architecture' 'aarch64'
  require_plist_value "${bundle}" 'System.CPUCount' '6'
  require_plist_value "${bundle}" 'System.MemorySize' '12288'
  require_plist_value "${bundle}" 'QEMU.UEFIBoot' 'true'
  require_plist_value "${bundle}" 'QEMU.TPMDevice' 'true'
  require_plist_value "${bundle}" 'Network.0.Mode' 'Shared'
  require_plist_value "${bundle}" 'Network.0.Hardware' 'virtio-net-pci'
  require_plist_value "${bundle}" 'Display.0.Hardware' 'virtio-ramfb'
  require_drive_property "${bundle}" 0 'ImageType' 'CD'
  require_drive_property "${bundle}" 0 'ImageName' 'Win11_25H2_Chinese_Simplified_Arm64_v2.iso'
  require_drive_property "${bundle}" 1 'ImageType' 'Disk'
  require_drive_property "${bundle}" 1 'Interface' 'NVMe'
  disk_name="$(plutil -extract 'Drive.1.ImageName' raw -o - "${bundle}/config.plist")"
  [[ -f "${bundle}/Data/${disk_name}" ]] || { echo "Missing Windows disk image." >&2; exit 1; }
  require_disk_size "${bundle}/Data/${disk_name}" '107374182400'
  echo 'Windows UTM configuration: verified (6 CPU, 12 GiB RAM, 100 GiB NVMe, UEFI, TPM 2.0, NAT, ARM64 ISO).'
}

[[ -x "${utmctl}" ]] || fm_die "UTM is not installed at ${utmctl}."

case "${1:-all}" in
  all)
    verify_ubuntu
    verify_windows
    ;;
  ubuntu)
    verify_ubuntu
    ;;
  windows)
    verify_windows
    ;;
  *)
    echo "Usage: $0 [all|ubuntu|windows]" >&2
    exit 2
    ;;
esac

"${utmctl}" list
