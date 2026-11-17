# Original web build (pristine)

Downloaded from the public Infinity New Tab web edition on 2026-11-17:

- https://inftab.com/ (index.html)
- https://inftab.com/newtab/newtab.fddd9784.js (entry)
- https://inftab.com/vendor/spec.js?v=1787193695967
- https://inftab.com/vendor/color-thief.min.js
- https://inftab.com/serviceworker.js?v=1787193695967
- https://inftab.com/<chunk>.<hash>.js (code-split chunks listed by the
  webpack runtime in the entry, account-page bundles, and the service
  worker chunks)
- https://inftab.com/user-register/index.html (+ bundle)
- https://inftab.com/user-setting/index.html (+ bundle)
- https://inftab.com/find-password/index.html (+ bundle)
- https://inftab.com/reset-password/index.html (+ bundle)
- https://inftab.com/modify-password/index.html (+ bundle)
- https://inftab.com/icon/favicon.ico

Version string in the bundle: 11.0.43, build id 1787193695967.

This directory is the untouched reference. `scripts/patch-web.py` copies it
to `web/` and applies the private-backend rewrite + debrand steps. The web
build is origin-relative (`/v2`, `/cdn/icon`, ...), so it works on any host
without rebuilding. Do not
edit files here. Shared images (`/images/*`) and `/_locales/*` are served
from `rebuild/` at runtime; the hashed filenames are identical between the
extension and web builds.
