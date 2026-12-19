#!/usr/bin/env bash
# Unpack ngx-yeti at the parent of the commit that let its styles loader read its own config (the maintainers'
# change, 47d8a3f7). Only the library's styles entry point and the source it imports, so the unpack stays well under
# the 120 s limit. Fetches only the commit's tree, then only the blobs of the listed paths.
set -euo pipefail
commit=7925d9de1f1661140562944a66b6762189f49223
paths=(package.json packages/ngx-yeti/styles packages/ngx-yeti/src)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/LayZeeDK/ngx-yeti "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
