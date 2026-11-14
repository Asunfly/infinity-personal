#!/usr/bin/env python3
"""Download every literal CDN asset URL referenced by the original extension
so the mock server can serve them locally.

Hosts mapped:
  infinityicon.infinitynewtab.com      -> assets/cdn/icon/
  infinitypro-img.infinitynewtab.com  -> assets/cdn/img/
  infinity-permanent.infinitynewtab.com -> assets/cdn/permanent/

Template-literal URLs containing ${...} are skipped (dynamic; the mock
serves a generated placeholder for those paths instead).
Query strings (?imageView2/...) are stripped for the local filename.
"""
import os
import re
import subprocess
import sys

SRC = "/home/hatch/workspace/infinity-pro-tab/original/wemark"
OUT = "/home/hatch/workspace/infinity-pro-tab/mock-server/assets"

HOSTS = {
    "infinityicon.infinitynewtab.com": "cdn/icon",
    "infinitypro-img.infinitynewtab.com": "cdn/img",
    "infinity-permanent.infinitynewtab.com": "cdn/permanent",
}

URL_RE = re.compile(r"https://([a-z0-9.-]*infinity(?:icon|pro-img|-permanent)?\.infinitynewtab\.com)([^\"' )`]+)")

found = {}  # (host, path) -> full url
for root, _dirs, files in os.walk(SRC):
    for name in files:
        if not (name.endswith(".js") or name.endswith(".html")):
            continue
        p = os.path.join(root, name)
        try:
            with open(p, "r", encoding="utf-8", errors="ignore") as f:
                text = f.read()
        except OSError:
            continue
        for m in URL_RE.finditer(text):
            host, rest = m.group(1), m.group(2)
            if "${" in rest or "`" in rest:
                continue
            path = rest.split("?")[0].split("#")[0]
            if not path or path.endswith("/"):
                continue
            found.setdefault((host, path), m.group(0))

print(f"distinct literal CDN urls: {len(found)}")
ok, fail = 0, 0
failed = []
for (host, path), url in sorted(found.items()):
    sub = HOSTS.get(host)
    if sub is None:
        continue
    dest = os.path.join(OUT, sub, path.lstrip("/"))
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        ok += 1
        continue
    r = subprocess.run(
        ["curl", "-fsSL", "--max-time", "30", "-o", dest, url],
        capture_output=True, text=True)
    if r.returncode == 0 and os.path.getsize(dest) > 0:
        ok += 1
    else:
        fail += 1
        failed.append(url)
        try:
            os.remove(dest)
        except OSError:
            pass

print(f"downloaded/present: {ok}, failed: {fail}")
for u in failed:
    print("FAILED:", u)
