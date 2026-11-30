#!/usr/bin/env bash
# Unpack stryker-js's api and core packages at a pinned commit, the same tree real-stryker-json-reporter audits a
# question about. No Git history comes along, so the audit is an untrusted one that measures with the plugin's command.
set -euo pipefail
git -C 'D:/projects/github/stryker-mutator/stryker-js' archive 494e8212bdc9bdebde262cf24f4cc5ca53f0fc79 \
  package.json packages/api packages/core | tar -x
