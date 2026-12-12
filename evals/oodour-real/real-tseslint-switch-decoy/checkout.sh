#!/usr/bin/env bash
# Unpack typescript-eslint 8.56.0's eslint-plugin sources. The array-type rule switches on syntax-node types that the
# parser package owns; the case checks that a review keeps those switches instead of pushing for polymorphism.
# Fetches only the commit's tree, then only the blobs of the listed paths, to stay within the scaffold time limit.
set -euo pipefail
commit=8b8b68f200a48ee9d6f7be8670e964629375196c
paths=(package.json packages/eslint-plugin/package.json packages/eslint-plugin/src)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/typescript-eslint/typescript-eslint "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
