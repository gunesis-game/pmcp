#!/usr/bin/env bash
# Installs the pinned native Node.js and pnpm releases on a Linux x64 runner.
# Archives are kept in PMCP_TOOLCHAIN_CACHE (restored by actions/cache) so a
# warm run skips the downloads; every archive is checksum-verified before use,
# cached or not. Usage: install-linux-toolchain.sh [node|all]
set -euo pipefail
node_version=26.13.1
node_sha256=5c063e46bab0fbc1c17cc445d7ff129cbdcd0471be6ed83b6ab864f8143bc864
pnpm_version=12.24.0
pnpm_sha256=1c67021e5203fb4c9cf11d9a4ade225417b299e6ef0316203e15b85cbe374585
scope="${1:-all}"
[[ "$scope" == node || "$scope" == all ]] || { echo "Usage: $0 [node|all]" >&2; exit 2; }
test "$(uname -m)" = x86_64
cache="${PMCP_TOOLCHAIN_CACHE:-$(mktemp -d)}"
mkdir -p "$cache"
fetch() { # fetch <url> <file> <sha256>
  if ! echo "$3  $cache/$2" | sha256sum --check --status 2>/dev/null; then
    curl --fail --silent --show-error --location --retry 3 --proto '=https' --tlsv1.2 "$1" --output "$cache/$2"
  fi
  echo "$3  $cache/$2" | sha256sum --check
}
bin="$(mktemp -d)"
fetch "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-x64.tar.xz" "node-v$node_version-linux-x64.tar.xz" "$node_sha256"
tar -xJf "$cache/node-v$node_version-linux-x64.tar.xz" -C "$bin" --strip-components=2 "node-v$node_version-linux-x64/bin/node"
if [[ "$scope" == all ]]; then
  fetch "https://github.com/pnpm/pnpm/releases/download/v$pnpm_version/pnpm-linux-x64.tar.gz" "pnpm-$pnpm_version-linux-x64.tar.gz" "$pnpm_sha256"
  unpacked="$(mktemp -d)"
  tar -xzf "$cache/pnpm-$pnpm_version-linux-x64.tar.gz" -C "$unpacked"
  native="$(find "$unpacked" -type f -name pnpm -print)"
  test -f "$native"
  install -m 0755 "$native" "$bin/pnpm"
fi
test "$("$bin/node" --version)" = "v$node_version"
if [[ "$scope" == all ]]; then test "$("$bin/pnpm" --version)" = "$pnpm_version"; fi
echo "$bin" >> "$GITHUB_PATH"
