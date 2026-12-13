#!/bin/sh
set -eu

for svc_rel in \
  ".local/share/dbus-1/services/org.gnome.NautilusPreviewer.service" \
  ".local/share/dbus-1/services/org.gnome.NautilusPreviewer2.service"; do
  if [ -n "${HOME:-}" ] && [ -f "$HOME/$svc_rel" ] && grep -qi "fastmd" "$HOME/$svc_rel" 2>/dev/null; then
    rm -f "$HOME/$svc_rel" || true
  fi
  if command -v getent >/dev/null 2>&1; then
    getent passwd | awk -F: '$3 >= 1000 && $6 != "" { print $6 }' | while IFS= read -r user_dir; do
      svc="$user_dir/$svc_rel"
      if [ -f "$svc" ] && grep -qi "fastmd" "$svc" 2>/dev/null; then
        rm -f "$svc" || true
      fi
    done
  fi
done
