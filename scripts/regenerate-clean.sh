#!/usr/bin/env bash
# regenerate-clean.sh — full rebuild of the clean source tree from the original package.
#   original/ --patch.py--> rebuild/ --beautify.mjs--> clean/ --rename-*.mjs--> clean/ (renamed)
# Every step is deterministic; re-running this script reproduces clean/ byte-for-byte.
# rename-5js runs inside patch.py (on rebuild/5.js); the other rename scripts run
# here, exactly once each, on the fresh beautified tree. Re-running a rename script
# on an already-renamed file fails loudly by design, so never run them twice.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== patch.py: original/ -> rebuild/"
python3 scripts/patch.py --base-url http://127.0.0.1:17841
echo "== beautify.mjs: rebuild/ -> clean/"
node scripts/beautify.mjs
echo "== restore clean/README.md (not part of rebuild/)"
cp scripts/clean-extra/README.md clean/README.md
echo "== rename scripts (each exactly once, fresh tree only)"
node scripts/rename-api-67.mjs clean/6.js clean/7.js
for f in 22 23 24 25 26; do node scripts/rename-account-core.mjs clean/$f.js; done
for f in 40 28 9 33; do node scripts/rename-stores.mjs clean/$f.js; done
node scripts/rename-main14.mjs clean/14.js
node scripts/rename-pages-workers.mjs clean/popup/popup.js clean/serviceworker.js clean/off_screen/off_screen.js clean/newtab/newtab.js clean/user-register/user-register.js clean/user-setting/user-setting.js clean/find-password/find-password.js clean/modify-password/modify-password.js clean/reset-password/reset-password.js clean/content_scripts.js
echo "== syntax check on all renamed files"
node --check clean/5.js clean/6.js clean/7.js clean/9.js clean/14.js clean/22.js clean/23.js clean/24.js clean/25.js clean/26.js clean/28.js clean/33.js clean/40.js clean/popup/popup.js clean/serviceworker.js clean/off_screen/off_screen.js clean/newtab/newtab.js clean/user-register/user-register.js clean/user-setting/user-setting.js clean/find-password/find-password.js clean/modify-password/modify-password.js clean/reset-password/reset-password.js clean/content_scripts.js
echo "== clean/ regenerated OK"
