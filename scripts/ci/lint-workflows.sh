#!/usr/bin/env bash
# Valida workflows dentro del detector de CI; sin un workflow separado.
set -euo pipefail
version=1.7.12
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
base="https://github.com/rhysd/actionlint/releases/download/v${version}"
archive="actionlint_${version}_linux_amd64.tar.gz"
# Verified SHA-256 from official actionlint_1.7.12_checksums.txt release asset.
expected_sha256="8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8"
curl --connect-timeout 15 --max-time 90 -sSfL -o "$temp/$archive" "$base/$archive"
printf '%s  %s\n' "$expected_sha256" "$temp/$archive" | sha256sum --check -
tar -xzf "$temp/$archive" -C "$temp" actionlint
"$temp/actionlint" -color
