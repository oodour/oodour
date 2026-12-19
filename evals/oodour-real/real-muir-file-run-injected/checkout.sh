#!/usr/bin/env bash
# Unpack muir at the parent of the commit that moved its test-file run out of the runner (the maintainers' change,
# 7c90f838). Only the node:test runner package, which the question is about, so the unpack stays well under the 120 s
# limit. Fetches only the commit's tree, then only the blobs of the listed paths.
set -euo pipefail
commit=b577647a2f918379a82f3dcbd9d5fd32b9126b08
paths=(package.json packages/siryn-node-test)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/muirjs/muir "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
