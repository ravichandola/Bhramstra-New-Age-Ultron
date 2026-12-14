#!/bin/sh
# Installs the Bhramastra companion on macOS or Linux. No administrator rights, Node or package manager needed.
#   curl -fsSL <release>/install.sh | sh -s -- <extension-id>
#   curl -fsSL <release>/install.sh | sh -s -- --uninstall
set -eu

main() {
  release_url="${BHRAMASTRA_RELEASE_URL:-__RELEASE_URL__}"

  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) echo "This script is for macOS and Linux. On Windows use install.ps1." >&2; exit 1 ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) echo "Unsupported processor: $(uname -m)" >&2; exit 1 ;;
  esac
  if [ "$os-$arch" = "linux-arm64" ]; then echo "Linux on ARM is not supported yet." >&2; exit 1; fi

  command=install
  if [ "${1:-}" = "--uninstall" ]; then command=uninstall; shift; fi

  name="bhramastra-companion-$os-$arch.tar.gz"
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT

  echo "Downloading the Bhramastra companion..."
  curl -fsSL "$release_url/$name" -o "$work/$name"
  curl -fsSL "$release_url/SHA256SUMS" -o "$work/SHA256SUMS"

  expected=$(awk -v n="$name" '$2 == n { print $1 }' "$work/SHA256SUMS")
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$work/$name" | awk '{ print $1 }')
  else
    actual=$(shasum -a 256 "$work/$name" | awk '{ print $1 }')
  fi
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    echo "The download is damaged (checksum mismatch). Run the command again." >&2
    exit 1
  fi

  mkdir "$work/package"
  tar -xzf "$work/$name" -C "$work/package"
  if [ "$command" = install ]; then
    "$work/package/node" "$work/package/server/install.mjs" install "$@" --payload "$work/package"
  else
    "$work/package/node" "$work/package/server/install.mjs" uninstall "$@"
  fi
}

# Everything runs from main, so a download cut off halfway runs nothing.
main "$@"
