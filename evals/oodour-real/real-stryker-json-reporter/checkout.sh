#!/usr/bin/env bash
# Unpack stryker-js at the parent of the commit that added its JSON reporter (the maintainers' change, d18c4aaa3).
# Only the api and core packages, which the question is about, so the unpack stays well under the 120 s limit.
# Fetches only the commit's tree, then only the blobs of the listed paths.
set -euo pipefail
commit=494e8212bdc9bdebde262cf24f4cc5ca53f0fc79
paths=(package.json packages/api packages/core)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/stryker-mutator/stryker-js "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
