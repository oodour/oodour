#!/usr/bin/env bash
# Unpack muir at the parent of the commit that added its console ignorer (the maintainers' change, c6564248).
# Only the JSX mutators package, which the question is about, so the unpack stays well under the 120 s limit.
# Fetches only the commit's tree, then only the blobs of the listed paths.
set -euo pipefail
commit=31d718023e7410b1d541cd50a1fdbe594d159922
paths=(package.json packages/stryker-jsx-mutators)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/muirjs/muir "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
