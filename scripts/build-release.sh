#!/usr/bin/env bash
# build-release.sh — release packaging entry point.
#
# Bumps the patch version exactly once, then rebuilds both clients from the
# pristine original/ trees. Run this before committing/deploying a release so
# the extension manifest, extension About card and web About card all carry
# the same new version. Do not call it from routine tests.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== bump version"
node scripts/bump-version.mjs
echo "== rebuild extension + clean/"
bash scripts/regenerate-clean.sh
echo "== rebuild web/"
python3 scripts/patch-web.py
echo "== verify no official dependencies"
node scripts/verify-no-infinity.mjs
echo "== release build OK ($(cat VERSION))"
