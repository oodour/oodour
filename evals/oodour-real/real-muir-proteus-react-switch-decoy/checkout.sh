#!/usr/bin/env bash
# Unpack muir at the parent of the commit whose maintainers kept, and made exhaustive, the switches on each kind in
# proteus-react (1d79551b). Only that package, which the question is about, so the unpack stays well under the 120 s
# limit. Fetches only the commit's tree, then only the blobs of the listed paths.
set -euo pipefail
commit=466d14d694bff601e0345d4eb94cf55eacb8f7a5
paths=(package.json packages/proteus-react)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/muirjs/muir "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
