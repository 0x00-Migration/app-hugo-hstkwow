#!/usr/bin/env bash
set -euo pipefail
supplied_archive=${1:-}
if [[ -n "$supplied_archive" && "$supplied_archive" != /* ]]; then
  supplied_archive="$PWD/$supplied_archive"
fi
cd "$(dirname "$0")/.."
version=0.171.0
archive="hugo_${version}_linux-amd64.tar.gz"
work=$(mktemp -d)
vendor=src/vendor/hugo
if [[ -e "$vendor" || -L "$vendor" ]]; then
  printf 'Remove the previously staged binary at %s before building.\n' "$vendor" >&2
  exit 1
fi
trap 'rm -rf "$work"' EXIT
if [[ -n "$supplied_archive" ]]; then
  cp "$supplied_archive" "$work/$archive"
else
  curl --fail --silent --show-error --location --connect-timeout 15 --max-time 240 --retry 2 \
    "https://github.com/gohugoio/hugo/releases/download/v${version}/$archive" -o "$work/$archive"
fi
printf '%s  %s\n' 1529ee0f88812ade2f8b3dbea82f5947e39af2e95e1d68b2c184deb066180150 "$work/$archive" | shasum -a 256 -c -
tar -xzf "$work/$archive" -C "$work" hugo LICENSE
trap 'rm -rf "$work"; rm -f "$vendor" "$vendor.LICENSE"' EXIT
install -m 755 "$work/hugo" "$vendor"
install -m 644 "$work/LICENSE" "$vendor.LICENSE"
acdev build
test -x .acde/backend/src/vendor/hugo
