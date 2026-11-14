#!/usr/bin/env python3
"""Point the rebuild copy of Infinity Pro Tab at YOUR private backend.

Usage:
    python3 patch.py [--base-url http://127.0.0.1:17841]

What it does:
  1. Re-syncs rebuild/ from original/wemark (pristine), so the script is
     re-runnable for any base URL.
  2. Replaces every Infinity server address literal with the given base URL.
     Only string literals are replaced; no code is restructured.
     Replacements run longest-first so the /v2 base is replaced before the
     bare base that is its prefix.
  3. Verifies no target string remains.

The base URL is the public address of your backend (backend/config.json
publicBaseUrl). For local use keep the default http://127.0.0.1:17841;
for a deployed server use its https address, e.g.
https://inftab.example.com -- then restart the backend with the same
publicBaseUrl so the URLs it returns match.

Deliberately NOT patched (left pointing at the real internet):
  - https://inftab.com, https://privacy.inftab.com : plain navigation links
  - https://suggestion.baidu.com, https://www.google.com : search/suggest
  - https://mail.google.com : Gmail widget
  - https://favicon.infinitynewtab.com : favicon service
  - https://clients2.google.com : extension update URL in manifest
  (AI chat has been REMOVED from this project at the user's request, see
  remove_ai_chat() below: the chatai/ directory is deleted, its iframe is
  pointed at about:blank, the auto-add-home-AI check is neutralized, and
  the top-right AI button is hidden with CSS. The pristine original/ copy
  still contains chatai/ as the untouched reference.)
"""
import argparse
import os
import shutil
import sys

PROJECT = "/home/hatch/workspace/infinity-pro-tab"
ORIGINAL = os.path.join(PROJECT, "original", "wemark")
REBUILD = os.path.join(PROJECT, "rebuild")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="http://127.0.0.1:17841",
                    help="public base URL of your private backend")
    args = ap.parse_args()
    mock = args.base_url.rstrip("/")
    if "://" not in mock:
        ap.error("--base-url must include a scheme, e.g. http://127.0.0.1:17841")

    # 1. fresh copy from the pristine original
    if os.path.exists(REBUILD):
        shutil.rmtree(REBUILD)
    shutil.copytree(ORIGINAL, REBUILD)
    print(f"rebuild/ re-synced from original/wemark ({len(os.listdir(REBUILD))} top-level entries)")

    # 2. replacements, longest first
    replacements = [
        ("https://api.inftab.com/v2", mock + "/v2"),
        ("https://api-infinitynewtab-com.test690.com/v2", mock + "/v2"),
        ("https://api.inftab.com", mock),
        ("https://api-infinitynewtab-com.test690.com", mock),
        ("https://infinity-api.infinitynewtab.com", mock + "/inf"),
        ("https://weatheroffer.com/api/extfans", mock + "/weather"),
        ("https://infinityicon.infinitynewtab.com", mock + "/cdn/icon"),
        ("https://infinitypro-img.infinitynewtab.com", mock + "/cdn/img"),
        ("https://infinity-permanent.infinitynewtab.com", mock + "/cdn/permanent"),
    ]

    total = {}
    changed_files = []
    for root, _dirs, files in os.walk(REBUILD):
        for name in files:
            if not (name.endswith(".js") or name.endswith(".html")):
                continue
            p = os.path.join(root, name)
            with open(p, "rb") as f:
                data = f.read()
            orig = data
            for src, dst in replacements:
                n = data.count(src.encode())
                if n:
                    total[src] = total.get(src, 0) + n
                    data = data.replace(src.encode(), dst.encode())
            if data != orig:
                changed_files.append(p)
                with open(p, "wb") as f:
                    f.write(data)

    print(f"base URL: {mock}")
    print(f"patched files: {len(changed_files)}")
    for src, n in total.items():
        print(f"  {n:4d} x {src}")
    for p in sorted(changed_files):
        print("  file:", os.path.relpath(p, REBUILD))

    # 2b. remove AI chat (user decision 2026-11-13: not needed, delete it)
    remove_ai_chat()

    # 2c. rename config locals (5.js) to readable names via Babel
    # (see scripts/rename-5js.mjs: only module 0's locals; export keys stay)
    import subprocess
    r = subprocess.run(
        ["node", os.path.join(PROJECT, "scripts", "rename-5js.mjs"),
         os.path.join(REBUILD, "5.js")],
        capture_output=True, text=True)
    print(r.stdout, end="")
    if r.returncode != 0:
        print(r.stderr, end="")
        sys.exit(1)

    # 3. verification: no target string may remain
    leftovers = []
    for src, _ in replacements:
        for root, _dirs, files in os.walk(REBUILD):
            for name in files:
                if not (name.endswith(".js") or name.endswith(".html")):
                    continue
                p = os.path.join(root, name)
                with open(p, "rb") as f:
                    if src.encode() in f.read():
                        leftovers.append((src, p))
    if leftovers:
        print("LEFTOVER TARGETS (BAD):")
        for src, p in leftovers:
            print(f"  {src} in {p}")
        sys.exit(1)
    print("verify: no target strings remain in rebuild/")
    print("verify: chatai/ removed, AI entry points neutralized")


def remove_ai_chat():
    """Delete the AI chat feature from the rebuild copy.

    - removes rebuild/chatai/ (84 files, the whole AI chat app)
    - 14.js: the modal iframe src "../chatai/chat/index.html" (exactly 1
      occurrence) becomes about:blank, so no failed subframe load at boot
    - 14.js: the auto-add-home-AI condition
      l.pluginStore.pluginViews.includes("infinity://chatai") (exactly 1
      occurrence) becomes includes("infinity://removed"), so logging in no
      longer adds an AI shortcut icon to the home grid
    - newtab/index.html: CSS hides the static top-right AI button
      (.btn-chatai) even if JS removes its `hide` class
    Each replacement asserts its expected count so a future upstream change
    fails loudly instead of silently leaving the feature half-alive.
    """
    chatai_dir = os.path.join(REBUILD, "chatai")
    if os.path.isdir(chatai_dir):
        n = sum(len(fs) for _, _, fs in os.walk(chatai_dir))
        shutil.rmtree(chatai_dir)
        print(f"removed chatai/ ({n} files)")
    else:
        print("chatai/ already absent")

    js14 = os.path.join(REBUILD, "14.js")
    with open(js14, "rb") as f:
        data = f.read()
    pairs = [
        (b'src="../chatai/chat/index.html"', b'src="about:blank"'),
        (b'l.pluginStore.pluginViews.includes("infinity://chatai")',
         b'l.pluginStore.pluginViews.includes("infinity://removed")'),
    ]
    for src, dst in pairs:
        n = data.count(src)
        assert n == 1, f"expected exactly 1 occurrence of {src!r} in 14.js, found {n}"
        data = data.replace(src, dst)
        print(f"  neutralized in 14.js: {src.decode()[:60]}...")
    with open(js14, "wb") as f:
        f.write(data)

    html = os.path.join(REBUILD, "newtab", "index.html")
    with open(html, "r", encoding="utf-8") as f:
        text = f.read()
    rule = "\n/* AI chat removed 2026-11-13: hide the AI entry button */\n.btn-chatai{display:none!important}\n"
    assert "</style>" in text
    assert ".btn-chatai{display:none!important}" not in text
    text = text.replace("</style>", rule + "</style>", 1)
    with open(html, "w", encoding="utf-8") as f:
        f.write(text)
    print("  hid .btn-chatai in newtab/index.html")


if __name__ == "__main__":
    main()
