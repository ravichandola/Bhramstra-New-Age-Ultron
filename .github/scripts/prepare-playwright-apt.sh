#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

# Chromium's system libraries come from Ubuntu. The optional Microsoft feed can fail apt-get update with a 403.
source_entry='^[[:blank:]]*deb(-src)?[[:blank:]]+(\[[^]]*\][[:blank:]]+)?https://packages\.microsoft\.com/ubuntu/26\.04/prod/?[[:blank:]]+resolute([[:blank:]]|$)'
for source_file in /etc/apt/sources.list /etc/apt/sources.list.d/*.list; do
  if [[ -f "$source_file" ]] && grep -Eq "$source_entry" "$source_file"; then
    sudo sed -Ei "\@$source_entry@s|^|# Disabled for Chromium setup: |" "$source_file"
    printf 'Disabled the Microsoft Ubuntu 26.04 feed in %s\n' "$source_file"
  fi
done
