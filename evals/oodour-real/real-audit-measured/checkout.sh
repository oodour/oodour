#!/usr/bin/env bash
# Unpack stryker-js's api and core packages at a pinned commit, the same tree real-stryker-json-reporter audits a
# question about. No Git history comes along, so the audit is an untrusted one that measures with the plugin's command.
# Fetches only the commit's tree, then only the blobs of the listed paths, to stay within the scaffold time limit.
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
