#!/usr/bin/env bash
set -euo pipefail

version=1.2.3-ces.7
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

curl --fail --silent --show-error --location --retry 2 \
  https://dl.0x00.community/ces/acdev/ces-7/install.sh -o "$work/install.sh"

# The 1.2.3 archive has an acdev binary. The current installer expects acde.
# Preserve the official archive downloads and checksum verification.
sed -e 's@"\$stage/runtime/acde"@"$stage/runtime/acdev"@g' \
  -e 's@"\$unpacked/libexec/acde"@"$unpacked/libexec/acdev"@g' \
  -e 's@../libexec/acde "\$unpacked/bin/acde"@../libexec/acdev "$unpacked/bin/acde"@g' \
  "$work/install.sh" > "$work/install-legacy.sh"
sh "$work/install-legacy.sh" --version "$version" --no-modify-path
