#!/usr/bin/env bash
# Install, uninstall, or inspect user-level D-Bus activation for org.gnome.NautilusPreviewer.
set -euo pipefail

SVC_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/dbus-1/services"
SVC_FILE="$SVC_DIR/org.gnome.NautilusPreviewer.service"
SVC2_FILE="$SVC_DIR/org.gnome.NautilusPreviewer2.service"

reload_dbus() {
  if command -v dbus-send >/dev/null 2>&1 && [[ -n ${DBUS_SESSION_BUS_ADDRESS:-} ]]; then
    dbus-send --session --dest=org.freedesktop.DBus --type=method_call \
      /org/freedesktop/DBus org.freedesktop.DBus.ReloadConfig >/dev/null 2>&1 || true
  fi
}

case "${1:-status}" in
  install)
    bin_path=${2:?usage: dbus_previewer_service.sh install <exec-path>}
    mkdir -p "$SVC_DIR"
    printf '[D-BUS Service]\nName=org.gnome.NautilusPreviewer\nExec=%s --dbus-previewer\n' "$bin_path" >"$SVC_FILE"
    printf '[D-BUS Service]\nName=org.gnome.NautilusPreviewer2\nExec=%s --dbus-previewer\n' "$bin_path" >"$SVC2_FILE"
    reload_dbus
    echo "installed user services: $SVC_FILE $SVC2_FILE"
    ;;
  uninstall)
    removed=0
    for f in "$SVC_FILE" "$SVC2_FILE"; do
      if [[ -f $f ]]; then rm -f "$f"; removed=1; fi
    done
    if [[ $removed -eq 1 ]]; then
      reload_dbus
      echo "removed user services: $SVC_FILE $SVC2_FILE"
    else
      echo "no user service present at $SVC_FILE"
    fi
    ;;
  status)
    echo "user_service=$SVC_FILE present=$([[ -f $SVC_FILE ]] && echo yes || echo no)"
    echo "user_service2=$SVC2_FILE present=$([[ -f $SVC2_FILE ]] && echo yes || echo no)"
    ls -1 /usr/share/dbus-1/services/*NautilusPreviewer* 2>/dev/null || echo "system_previewer_services=none"
    ;;
  *)
    echo "usage: $0 [install <exec-path>|uninstall|status]" >&2
    exit 2
    ;;
esac
