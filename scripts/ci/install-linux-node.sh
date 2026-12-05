#!/usr/bin/env bash
set -euo pipefail
test "$(uname -m)" = x86_64
tool_dir="$(mktemp -d)"
curl --fail --silent --show-error --location --retry 3 --proto '=https' --tlsv1.2 'https://nodejs.org/dist/v26.13.1/node-v26.13.1-linux-x64.tar.xz' --output "$tool_dir/node.tar.xz"
echo "5c063e46bab0fbc1c17cc445d7ff129cbdcd0471be6ed83b6ab864f8143bc864  $tool_dir/node.tar.xz" | sha256sum --check
tar -xJf "$tool_dir/node.tar.xz" -C "$tool_dir"
mkdir -p "$tool_dir/bin"
install -m 0755 "$tool_dir/node-v26.13.1-linux-x64/bin/node" "$tool_dir/bin/node"
echo "$tool_dir/bin" >> "$GITHUB_PATH"
