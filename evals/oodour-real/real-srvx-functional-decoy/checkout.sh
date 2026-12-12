#!/usr/bin/env bash
# Unpack srvx 0.12.4. Its middleware and plugins are plain functions composed once; the case checks that a review
# leaves that design as it is instead of turning the functions into classes.
# Fetches only the commit's tree, then only the blobs of the listed paths, to stay within the scaffold time limit.
set -euo pipefail
commit=55d90b39840a5bb7236e23c4e326ee4fc3842d57
paths=(package.json src)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/h3js/srvx "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
