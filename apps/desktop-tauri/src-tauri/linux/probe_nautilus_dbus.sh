#!/usr/bin/env bash
# Probe GNOME Files (Nautilus) previewer D-Bus behavior inside an active Ubuntu 24.04 Wayland or X11 session.
set -euo pipefail

. /etc/os-release
echo "distro=${PRETTY_NAME:-unknown}"
echo "session_type=${XDG_SESSION_TYPE:-unset}"
echo "desktop=${XDG_CURRENT_DESKTOP:-unset}"
nautilus --version 2>/dev/null || echo "nautilus=missing"

echo "--- system dbus services ---"
ls -la /usr/share/dbus-1/services/*NautilusPreviewer* /usr/share/dbus-1/services/*sushi* 2>/dev/null || true
if [[ -x /usr/libexec/sushi-start ]]; then
  echo "sushi_start=/usr/libexec/sushi-start"
else
  echo "sushi_start=missing"
fi

echo "--- user dbus services ---"
ls -la "${XDG_DATA_HOME:-$HOME/.local/share}/dbus-1/services/"*NautilusPreviewer* 2>/dev/null || true

if command -v gdbus >/dev/null 2>&1 && [[ -n ${DBUS_SESSION_BUS_ADDRESS:-} ]]; then
  echo "--- gdbus introspect org.gnome.NautilusPreviewer ---"
  gdbus introspect --session --dest org.gnome.NautilusPreviewer --object-path /org/gnome/NautilusPreviewer 2>&1 || true
  echo "--- gdbus introspect org.gnome.NautilusPreviewer2 ---"
  gdbus introspect --session --dest org.gnome.NautilusPreviewer2 --object-path /org/gnome/NautilusPreviewer2 2>&1 || true
fi

echo "--- dbus-monitor command (press Space on selected file in Nautilus during run) ---"
echo "dbus-monitor --session \"interface='org.gnome.NautilusPreviewer'\" \"interface='org.gnome.NautilusPreviewer2'\""
