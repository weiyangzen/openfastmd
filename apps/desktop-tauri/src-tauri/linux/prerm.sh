#!/bin/sh
set -eu

SVC_REL=".local/share/dbus-1/services/org.gnome.NautilusPreviewer.service"
if [ -n "${HOME:-}" ] && [ -f "$HOME/$SVC_REL" ] && grep -qi "fastmd" "$HOME/$SVC_REL" 2>/dev/null; then
  rm -f "$HOME/$SVC_REL" || true
fi
if command -v getent >/dev/null 2>&1; then
  getent passwd | awk -F: '$3 >= 1000 && $6 != "" { print $6 }' | while IFS= read -r user_dir; do
    svc="$user_dir/$SVC_REL"
    if [ -f "$svc" ] && grep -qi "fastmd" "$svc" 2>/dev/null; then
      rm -f "$svc" || true
    fi
  done
fi
