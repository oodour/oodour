#!/usr/bin/env bash
# Unpack msw at the parent of the commit that added WebSocket mocking (the maintainers' change, ae786f5), where
# HttpHandler and GraphQLHandler extend the abstract RequestHandler.
# Fetches only the commit's tree, then only the blobs of the listed paths, to stay within the scaffold time limit.
set -euo pipefail
commit=562fac96fb5ba1da950bba170ecb05f5156be938
paths=(package.json src)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
git -C "$repo" init -q
git -C "$repo" fetch -q --depth 1 --filter=blob:none https://github.com/mswjs/msw "$commit"
git -C "$repo" sparse-checkout set --no-cone "${paths[@]/#//}"
git -C "$repo" checkout -q FETCH_HEAD
git -C "$repo" archive "$commit" "${paths[@]}" | tar -x
