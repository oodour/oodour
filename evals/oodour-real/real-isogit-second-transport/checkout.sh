#!/usr/bin/env bash
# Unpack isomorphic-git at the parent of the commit that chose the remote transport by URL protocol (the
# maintainers' change, 139d2a05). Only the sources and the manifest; the test fixtures are large and not needed.
# Fetches only the commit's tree, then only the blobs of the listed paths, to stay within the scaffold time limit.
set -euo pipefail
commit=cc3f111d8c3dde6d207439191952cc32afa3a68e
paths=(package.json src)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/isomorphic-git/isomorphic-git "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
