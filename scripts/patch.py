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
  3. Runs debrand(): removes Infinity official navigation/promo links, ICP,
     store rating pages, uninstall beacon, error reporting/analytics and
     affiliate/tracking parameters; rewrites favicon/legacy Bing/wallpaper
     URLs to the private backend. See docs/third-party.md for the remaining
     public third-party services (Bing/Open-Meteo, search suggestions,
     Gmail feed) and for OAuth/SMTP/SMS credentials that must be applied
     for a production deployment.
  4. Verifies no Infinity official target remains.

The base URL is the public address of your backend (backend/config.json
publicBaseUrl). For local use keep the default http://127.0.0.1:17841;
for a deployed server use its https address, e.g.
https://inftab.example.com -- then restart the backend with the same
publicBaseUrl so the URLs it returns match.

Public third-party services intentionally kept (documented, not Infinity):
  - https://suggestion.baidu.com, https://www.google.com : search/suggest
  - https://mail.google.com : optional Gmail widget
  - Bing/Open-Meteo calls are made by backend/, not the extension.
  (AI chat has been REMOVED from this project at the user's request, see
  remove_ai_chat() below: the chatai/ directory is deleted, its iframe is
  pointed at about:blank, the auto-add-home-AI check is neutralized, and
  the top-right AI button is hidden with CSS. The pristine original/ copy
  still contains chatai/ as the untouched reference.)
"""
import argparse
import json
import os
import re
import shutil
import sys

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGINAL = os.path.join(PROJECT, "original", "wemark")
REBUILD = os.path.join(PROJECT, "rebuild")
LEGACY_NORMALIZER = os.path.join(PROJECT, "scripts", "legacy-url-normalizer.js")


def _read_project_version():
    try:
        with open(os.path.join(PROJECT, "VERSION"), "r", encoding="utf-8") as f:
            v = f.read().strip()
    except OSError:
        v = "0.0.1"
    if not re.match(r"^\d+\.\d+\.\d+$", v):
        raise SystemExit(f"invalid VERSION: {v!r} (want x.y.z)")
    return v


PROJECT_VERSION = _read_project_version()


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

    # 2b1. hide retired UI entries (keep the underlying code)
    hide_retired_ui()

    # 2b2. remove Infinity official dependencies/links/telemetry
    debrand(mock)

    # 2b2b. make fetched cloud icons selectable by click, not only by the
    # cropper change event (remote icons have no local crop step).
    patch_add_icon_flow()

    # 2b2c. folder field on the add/edit link forms and the secret garden
    # switch (helper: scripts/web-src/private-sites.js; shared with web).
    patch_sites_features(mock)

    # 2b3. account+password registration page, shared with the web build
    install_register_page(mock)

    # 2b4. the user-share tab now shows local curated sites, not real
    # community submissions; give it an honest label.
    _add_local_picks_locale()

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

    # 2c1. private project version (after rename-5js exposes extensionVersion)
    set_project_version()

    # 2d. Legacy email/SMS-code pages use a Secure captcha cookie, which is
    # rejected on plain-HTTP LAN origins. Fall back to the body token there.
    _patch_support_cookie()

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


def set_project_version():
    """Use the private project version (0.0.1) in the manifest, the runtime
    config and the About card. The extension marks 'local' only when its
    configured backend host is a loopback address; the production zip gets
    the same bundle with the base URL rewritten by extension-package.js, so
    the runtime check removes the marker there automatically."""
    manifest = os.path.join(REBUILD, "manifest.json")
    with open(manifest, "r", encoding="utf-8") as f:
        m = json.load(f)
    old_version = str(m.get("version") or "11.0.41")
    m["version"] = PROJECT_VERSION
    with open(manifest, "w", encoding="utf-8") as f:
        json.dump(m, f, ensure_ascii=False, indent=2)

    # Each entry bundle (newtab, popup, background, account chunks) carries
    # its own copy of webpack module 0. Module 0 is whatever copy loaded
    # first, so patch every copy, not just 5.js.
    old_literal = json.dumps(old_version)
    new_literal = json.dumps(PROJECT_VERSION)
    version_count = 0
    for p in _iter_files(REBUILD, (".js",)):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        n = text.count(old_literal)
        if not n:
            continue
        with open(p, "w", encoding="utf-8") as f:
            f.write(text.replace(old_literal, new_literal))
        version_count += n
    assert version_count > 0, "extension version literal not found in bundles"

    js14 = os.path.join(REBUILD, "14.js")
    with open(js14, "r", encoding="utf-8", errors="ignore") as f:
        text = f.read()
    old_about = '<p class="version">v${o.z}</p>'
    assert text.count(old_about) == 1, "About version markup not found"
    local_marker = (
        '<p class="version">v${o.z}'
        '${/^(localhost|127\\.0\\.0\\.1|\\[::1\\])$/.test('
        '(function(){try{return new URL(o.B).hostname}catch(e){return""}})())'
        '?" local":""}</p>'
    )
    text = text.replace(old_about, local_marker, 1)
    with open(js14, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"  version: {PROJECT_VERSION} (local marker for loopback backend)")


def hide_retired_ui():
    """Hide entries for features that are no longer supported.

    - The AI chat was removed, so the "hide top AI icon" switch in Settings
      has no effect. Drop the switch object from both settings arrays.
    - The forgot-password flow is not finalized. Remove the login-page entry
      link only; toFindPassword(), the page and its API remain intact so the
      flow can be re-enabled by deleting this patch.
    """
    js14 = os.path.join(REBUILD, "14.js")
    with open(js14, "r", encoding="utf-8", errors="ignore") as f:
        text = f.read()
    setting = ',{key:"hideInfinityAI",label:Object(Z.i18n)("hideInfinityAI"),type:"switch"}'
    n = text.count(setting)
    assert n == 1, f"expected 1 hideInfinityAI setting, found {n}"
    text = text.replace(setting, "")
    forget = re.compile(
        r'\s*<p @click="\$\{this\.toFindPassword\}">\$\{Object\(Z\.i18n\)\("forget_password"\)\}</p>')
    text, m = forget.subn("", text)
    assert m == 2, f"expected 2 forgot-password links, found {m}"
    with open(js14, "w", encoding="utf-8") as f:
        f.write(text)
    print("  hid: hideInfinityAI setting and forgot-password login entry")


def patch_add_icon_flow():
    """Select fetched icons on click; keep the cropper for local uploads.

    Upstream wires cloud icons only through i-imgicon's on-change event, which
    is emitted by the cropper. Clicking a fetched icon therefore opens the
    cropper but leaves bgType/imgType at their defaults, so Add silently
    submits a color icon (or aborts without feedback). Remote icons need no
    crop, so select them directly and skip the cropper; local uploaded icons
    keep the existing crop/confirm path (canDelete=true).

    This component exists in both the newtab bundle (14.js) and the toolbar
    popup quick-add bundle (popup/popup.js), so patch both copies.
    """
    cloud_old = (
        'class="img-item-box cloud-img-box '
        '${"image"===this.value.bgType&&"cloud"===this.imgType&&this.imgIndex===e?"active":""}"\n'
        '          >'
    )
    cloud_new = (
        'class="img-item-box cloud-img-box '
        '${"image"===this.value.bgType&&"cloud"===this.imgType&&this.imgIndex===e?"active":""}"\n'
        '            @click="${()=>this.chooseCloudImg(e)}"\n'
        '          >'
    )
    edit_old = ('this._editImg=()=>{this.cropper.init(this.preViewImgUrl,this.bgColor),'
                'this.cropper.show()}')
    edit_new = ('this._editImg=()=>{if(!this.canDelete)return;'
                'this.cropper.init(this.preViewImgUrl,this.bgColor),this.cropper.show()}')
    handle_re = re.compile(
        r'(this\.handleValue=async\(\)=>\{try\{await this\.saveImage\(\)\})'
        r'catch\(t\)\{return!!this\.localImagePreViewUrl&&\(t&&t\.message\?'
        r'([A-Za-z_$][\w$]*)\.message\.error\(t\.message\):'
        r'\2\.message\.error\(t\|\|"upload error"\),!1\)\}(return!0\})')
    submit_re = re.compile(
        r'\}catch\(t\)\{if\(this\.subSpin=!1,!this\.localImagePreViewUrl\)return;'
        r'return void\(t&&t\.message\?([A-Za-z_$][\w$]*)\.message\.error\(t\.message\):'
        r'\1\.message\.error\(t\|\|"upload error"\)\)\}')

    for rel in ("14.js", "popup/popup.js"):
        path = os.path.join(REBUILD, rel)
        if not os.path.exists(path):
            continue
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        n_cloud = text.count(cloud_old)
        if n_cloud:
            text = text.replace(cloud_old, cloud_new)
        n_edit = text.count(edit_old)
        if n_edit:
            text = text.replace(edit_old, edit_new)

        def _show_error(m):
            sym = m.group(2)
            return ('%scatch(t){t&&t.message?%s.message.error(t.message):'
                    '%s.message.error(t||"upload error");return!1}%s'
                    % (m.group(1), sym, sym, m.group(3)))

        text, n_handle = handle_re.subn(_show_error, text)
        text, n_submit = submit_re.subn(
            lambda m: ('}catch(t){this.subSpin=!1;return void(t&&t.message?%s.message.error(t.message):'
                       '%s.message.error(t||"upload error"))}' % (m.group(1), m.group(1))),
            text)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        print(f"  add icon {rel}: cloud select {n_cloud}, cropper guard {n_edit}, "
              f"handle errors {n_handle}, submit errors {n_submit}")

def patch_sites_features(asset_base):
    """Folder choice for added links + the secret garden (see patch_sites.py)."""
    import patch_sites as ps
    site_patch = lambda text, label: ps.patch_site_store(text, label, asset_base)

    targets = (
        ("14.js", (site_patch, ps.patch_sync_store, ps.patch_main_chunk, ps.patch_editicon)),
        ("7.js", (site_patch, ps.patch_sync_store)),
        (os.path.join("popup", "popup.js"), (ps.patch_editicon,)),
        (os.path.join("newtab", "newtab.js"), (ps.patch_first_paint,)),
        ("serviceworker.js", (ps.patch_service_worker,)),
    )
    for rel, fns in targets:
        path = os.path.join(REBUILD, rel)
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        for fn in fns:
            text = fn(text, rel)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    counts = ps.patch_all_js(REBUILD)
    # One copy of the upload helper / default settings / sync API per entry
    # bundle (newtab, popup and the five account pages); the sync store
    # lives in 14.js and 7.js.
    ps.expect_counts(counts, {
        "uploads": 7, "defaults": 7, "sync_defs": 7, "sync_calls": 2,
        "phone_row": 1, "login_placeholder": 3, "login_phone_branch": 4,
        "login_account_error": 4, "third_list": 8, "third_bind": 1,
        "recover_links": 3, "repair_card": 1,
    }, "rebuild/")
    uploads = counts["uploads"]
    ps.install_helper(REBUILD)
    ps.add_script_tag(os.path.join(REBUILD, "newtab", "index.html"),
                      '<script src="/newtab/newtab.js"></script>')
    ps.add_script_tag(os.path.join(REBUILD, "popup", "index.html"),
                      '<script src="/popup/popup.js"></script>')
    ps.patch_popup_html(os.path.join(REBUILD, "popup", "index.html"))
    print("  sites: folder field on add/edit forms, secret garden switch, "
          f"icon upload tokens via the helper ({uploads} bundles), sync base "
          f"({counts['sync_defs']} API copies, {counts['sync_calls']} stores)")
    print("  account: email-only login, LinuxDo placeholder, trimmed backup/repair UI")


def _iter_files(root, exts):
    for base, _dirs, files in os.walk(root):
        for name in files:
            if any(name.endswith(e) for e in exts):
                yield os.path.join(base, name)


def _drop_block(text, start, end, expected=1):
    n = text.count(start)
    assert n == expected, f"expected {expected} occurrences of {start!r}, found {n}"
    for _ in range(n):
        i = text.find(start)
        j = text.find(end, i)
        assert j != -1, f"end marker {end!r} not found after {start!r}"
        text = text[:i] + text[j + len(end):]
    return text


def _drop_balanced(text, start, tag="div", expected=1):
    """Drop `start` and everything up to its matching closing tag."""
    n = text.count(start)
    assert n == expected, f"expected {expected} occurrences of {start!r}, found {n}"
    open_re = re.compile(r"<%s\b" % re.escape(tag))
    close_re = re.compile(r"</%s\s*>" % re.escape(tag))
    for _ in range(n):
        i = text.find(start)
        open_end = text.find(">", i)
        assert open_end != -1, f"unfinished opening tag for {start!r}"
        pos = open_end + 1
        depth = 1
        while depth > 0:
            mo = open_re.search(text, pos)
            mc = close_re.search(text, pos)
            assert mc, f"no closing </{tag}> for {start!r} (depth {depth})"
            if mo and mo.start() < mc.start():
                depth += 1
                pos = mo.end()
            else:
                depth -= 1
                pos = mc.end()
        text = text[:i] + text[pos:]
    return text


def _replace_pairs(pairs, exts=(".js", ".html")):
    counts = {src: 0 for src, _dst in pairs}
    for p in _iter_files(REBUILD, exts):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        new = text
        for src, dst in pairs:
            n = new.count(src)
            if n:
                counts[src] += n
                new = new.replace(src, dst)
        if new != text:
            with open(p, "w", encoding="utf-8") as f:
                f.write(new)
    for src, _dst in pairs:
        if counts[src] == 0:
            print(f"  note: no occurrence of {src!r} (already removed by a block deletion?)")
    return counts


def _sub_all(pattern, repl, exts=(".js", ".html")):
    total = 0
    for p in _iter_files(REBUILD, exts):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        new, n = pattern.subn(repl, text)
        if n:
            total += n
            with open(p, "w", encoding="utf-8") as f:
                f.write(new)
    return total


def _clean_tracking_urls():
    """Drop Infinity/affiliate tracking parameters from quoted URLs.

    Operates on URL string values only, so JS `&&` operators are never
    touched. Exact affiliate host replacements are handled separately.
    """
    url_re = re.compile(r'"((?:https?:)?//[^"\s]+)"')
    drop_src = {"infinitynewtab", "lm"}
    drop_utm = {"infinity", "extension"}
    drop_tn = {"75144485_dg", "44004473_48_oem_dg"}

    def clean(m):
        url = m.group(1)
        if "?" not in url:
            return m.group(0)
        base, query = url.split("?", 1)
        host = ""
        try:
            host = url.split("://", 1)[1].split("/", 1)[0].lower()
        except IndexError:
            pass
        kept = []
        for part in query.split("&"):
            if not part:
                continue
            key, _, val = part.partition("=")
            drop = (
                (key == "isource" and val == "infinity")
                or key == "iname"
                or (key == "src" and val in drop_src)
                or (key == "utm_source" and val in drop_utm)
                or (key == "pid" and val.startswith("sogou-site-"))
                or (key == "tn" and val in drop_tn)
                or (key == "ls" and val == "sm2054017")
                or (key == "lm_extend" and val == "ctype:4")
                or (key == "ac" and val == "6891140047")
                or (key == "ch" and val == "3" and "baidu.com" in host)
            )
            if not drop:
                kept.append(part)
        return '"' + base + (("?" + "&".join(kept)) if kept else "") + '"'

    changed = 0
    for p in _iter_files(REBUILD, (".js", ".html")):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        new, n = url_re.subn(clean, text)
        if n:
            changed += n
            with open(p, "w", encoding="utf-8") as f:
                f.write(new)
    return changed


def debrand(mock):
    """Remove Infinity official links/assets/telemetry and clean affiliate
    tracking. Runs on rebuild/ after the base-URL patch; regenerate-clean.sh
    then produces a matching clean/ tree.
    """
    mock = mock.rstrip("/")

    # --- SideUser official cards/portals (14.js, minified) ---------------
    js14 = os.path.join(REBUILD, "14.js")
    with open(js14, "r", encoding="utf-8", errors="ignore") as f:
        text = f.read()
    # Drop the CRX-install WeChat QR block (official QR image), including
    # its surrounding ${o.C.isZh ? ... : null} conditional.
    wi = text.find('class="weixin"')
    if wi != -1:
        qr_start = text.rfind("${o.C.isZh?a.e`", 0, wi)
        qr_end = text.find(":null}", wi)
        assert qr_start != -1 and qr_end != -1, "WeChat QR conditional not found"
        text = text[:qr_start] + text[qr_end + len(":null}"):]
    card_blocks = [
        ('<infinito-card cTitle="${Object(Z.i18n)("user_evaluation")}">', "</infinito-card>"),
        ('<infinito-card cTitle="${Object(Z.i18n)("give_money")}">', "</infinito-card>"),
        ('<infinito-card cTitle="${Object(Z.i18n)("share")}">', "</infinito-card>"),
        ('<infinito-card cTitle="${Object(Z.i18n)("follow_us")}">', "</infinito-card>"),
        ('<infinito-card cTitle="${Object(Z.i18n)("support")}">', "</infinito-card>"),
        ('<div class="icp ${Z.IS_ZH&&o.s?"":"hide"}">', "</div>"),
        ('<div class="icp ${Z.IS_ZH&&o.s&&!l.settingStore.setting.view.isHideIcp?"":"hide"}">', "</div>"),
        ('<div class="icp ${Z.IS_EN&&!l.settingStore.setting.view.isHideIcp?"":"hide"}">', "</div>"),
        ('<div class="concat-email">', "</div>"),
        ('<div class="qr-code"', "</div>"),
        ('<infinito-portal-entrance destination="mobile-qrcode">', "</infinito-portal-entrance>"),
        ('<infinito-portal-entrance destination="donate">', "</infinito-portal-entrance>"),
        ('<infinito-portal-entrance destination="qqgroup">', "</infinito-portal-entrance>"),
    ]
    for start, end in card_blocks:
        text = _drop_block(text, start, end)
    # Keep the About card (expanded, shows the version) but drop its official
    # policy links: debrand points those URLs at about:blank, so leaving the
    # list would render four dead entries.
    text = _drop_block(text, '<ul class="about-us">', "</ul>")
    # socialShare init (official share URL); keep the surrounding comma expr valid
    text = _drop_block(text, "window.socialShare(", 'sites:["qzone","douban","weibo"]}),')
    # Third-party login (user decision: hide it everywhere, same as web).
    text = _drop_balanced(text, '<div class="third-party">', "div", expected=2)
    # Registration opens in the same tab: the register page then navigates
    # that tab to a fresh new-tab page. Keeping the old tab would leave a
    # signed-out new-tab behind, since chrome.tabs.create passes no opener.
    register_call = ('toRegister(t){t.preventDefault();let e="/user-register/index.html";'
                     'o.l&&(e=window.chrome.runtime.getURL(e)),c.a.openUrl(e,!0,t)}')
    assert text.count(register_call) == 2, "toRegister call sites not found"
    text = text.replace(register_call, register_call.replace("openUrl(e,!0,t)", "openUrl(e,!1,t)"))
    # SettingGuide store-promo array -> empty
    bc_start = text.find("bc=[")
    bc_end_marker = "{src:i(779)(`./${t.desc}.png`)}));"
    bc_end = text.find(bc_end_marker, bc_start)
    assert bc_start != -1 and bc_end != -1, "SettingGuide bc array not found"
    text = text[:bc_start] + "bc=[];" + text[bc_end + len(bc_end_marker):]

    # Normalize legacy backup data on import/sync merge: official/affiliate
    # targets and official CDN icon URLs must not survive into a private
    # deployment. The helper is shared with the web patch.
    with open(LEGACY_NORMALIZER, "r", encoding="utf-8") as f:
        norm_js = f.read().strip()
    site_merge = "mergeRemote(t,e){if(!t.sites)return;const i=Object(h.getCurrentWeather)()"
    assert text.count(site_merge) == 1, "siteStore.mergeRemote anchor not found"
    text = text.replace(
        site_merge,
        "mergeRemote(t,e){if(!t.sites)return;" + norm_js +
        # Extension pages have a chrome-extension:// origin, so asset paths
        # must be absolute. The build base is known here; the zip packager
        # rewrites this literal to PUBLIC_BASE_URL for each deployment.
        "__normalizeLegacySites(t.sites," + json.dumps(mock) + ");"
        "const i=Object(h.getCurrentWeather)()",
        1,
    )
    # The tab has local curated content; do not call it "user shares".
    old_tab = 'text:Object(Z.i18n)("share_by_user")'
    assert text.count(old_tab) == 1, "user-share tab label not found"
    text = text.replace(old_tab, 'text:Object(Z.i18n)("local_picks")', 1)
    # Clean tracking/official/affiliate URLs in imported search engines.
    old_transform = ('transformSearchI18n(t){const e=Object.create(null);this.list.forEach(t=>{e[t.uuid]=t});'
                     'const i=t=>e[t.uuid]?Object.assign(Object.assign({},t),e[t.uuid]):t;'
                     'return{custom:t.custom,addList:t.addList,current:i(t.current),all:t.all.map(t=>i(t))}}')
    new_transform = (
        'transformSearchI18n(t){const __C=function(u){if(typeof u!=="string"||!u)return u;'
        'try{var x=new URL(u,location.origin);if(x.protocol!=="http:"&&x.protocol!=="https:")return u;'
        '["isource","iname","src","euid","utm_source","utm_medium","utm_campaign","utm_term","utm_content","spm","from_source"].forEach(function(k){x.searchParams.delete(k)});'
        'var h=x.hostname.toLowerCase().replace(/^www\\./,"");'
        'if(h==="homepage."+("in"+"ftab.com")||h===("in"+"ftab.com")||h===("infinity"+"tab.com")||h===("infinity"+"newtab.com")||h==="m."+("in"+"ftab.com")||h==="hello."+("wet"+"ab.link"))return"about:blank";'
        'if(h==="s.click."+"taobao.com"||h==="ai."+"taobao.com")return"https://www.taobao.com/";'
        'if(h==="click.union."+"vip.com")return"https://www.vip.com/";'
        'if(h==="sovrn."+"co"||h==="c."+"duomai.com"||h==="redirect."+"viglink.com"||h==="union."+"dangdang.com")return"about:blank";'
        'x.searchParams.sort();return x.toString()}catch(e){return u}};'
        'const e=Object.create(null);this.list.forEach(t=>{e[t.uuid]=t});'
        'const i=t=>e[t.uuid]?Object.assign(Object.assign({},t),e[t.uuid]):t;'
        'const f=t=>{if(!t||"object"!=typeof t)return t;const e=Object.assign({},t);'
        'if(Array.isArray(e.types))e.types=e.types.map(function(t){if(!t||"object"!=typeof t)return t;'
        'const e=Object.assign({},t);if("string"==typeof e.url)e.url=__C(e.url);'
        'if("string"==typeof e.target)e.target=__C(e.target);return e});'
        'if("string"==typeof e.target)e.target=__C(e.target);return e};'
        'const a=t=>Array.isArray(t)?t.map(f):t;'
        'return{custom:a(t.custom),addList:a(t.addList),current:f(i(t.current)),all:t.all.map(t=>f(i(t)))}}'
    )
    assert text.count(old_transform) == 1, "transformSearchI18n not found"
    text = text.replace(old_transform, new_transform, 1)
    print("  debrand: normalize legacy site targets/icons, search URLs; renamed local-picks tab")

    with open(js14, "w", encoding="utf-8") as f:
        f.write(text)
    print("  debrand: removed SideUser promo cards, ICP, QR, repair email, share init")

    # --- static ICP copies in newtab/index.html --------------------------
    html = os.path.join(REBUILD, "newtab", "index.html")
    with open(html, "r", encoding="utf-8", errors="ignore") as f:
        htext = f.read()
    for start in ('<div class="icp zh hide">', '<div class="icp en hide">'):
        htext = _drop_block(htext, start, "</div>")
    # Dead AI chat / QR-login portals: the features are removed/unsupported.
    htext = _drop_block(htext, '<infinito-portal-destination name="modal-chatai">', "</infinito-portal-destination>")
    htext = _drop_block(htext, '<infinito-portal-destination name="mobile-qrcode">', "</infinito-portal-destination>")
    with open(html, "w", encoding="utf-8") as f:
        f.write(htext)
    print("  debrand: removed static ICP footers and dead AI/QR portals")

    # --- exact official URL replacements --------------------------------
    pairs = [
        ("https://privacy.inftab.com/privacy", "about:blank"),
        ("https://homepage.inftab.com/policies/about.html", "about:blank"),
        ("https://homepage.inftab.com/policies/contact.html", "about:blank"),
        ("https://homepage.inftab.com/policies/terms.html", "about:blank"),
        ("https://infinity.mikecrm.com/x5tPd5V", "about:blank"),
        ("https://hello.wetab.link/", "about:blank"),
        ("https://uninstall.infinitynewtab.com/?from=", "about:blank?from="),
        ("https://favicon.infinitynewtab.com/", mock + "/favicon/"),
        ("https://img.infinitynewtab.com/bingWallpaper/bg.jpg?md5=", mock + "/assets/bing/latest.jpg?md5="),
        ("https://img.infinitynewtab.com/bingWallpaper/bg.jpg", mock + "/assets/bing/latest.jpg"),
        ("https://www.infinitynewtab.com/jd.pro.html", "https://www.jd.com/"),
        ("https://homepage.inftab.com/jd.pro.html", "https://www.jd.com/"),
        ("https://games.infinitynewtab.com/", "about:blank"),
        ("https://games.inftab.com/", "about:blank"),
        ("https://www.infinitytab.com/?utm_source=extension", "about:blank"),
        ("https://www.infinitytab.com/", "about:blank"),
        ("https://infinitynewtab.com", "about:blank"),
        ("http://weibo.com/u/5868302170", "about:blank"),
        ("infinitynewtab@gmail.com", ""),
        ("https://test.inftab.com", mock),
        ("https://inftab.com", mock),
        ("jiaocheng.inftab.com", ""),
        ("qzeuoq1yf.hn-bkt.clouddn.com", ""),
        ("https://chrome.google.com/webstore/detail/infinity-new-tab-pro/nnnkddnnlpamobajfibfdgfnbcnkgngh", "about:blank"),
        ("https://chrome.google.com/webstore/detail/infinity-new-tab/dbfmnekepjoapopniengjbcpnbljalfg?hl=en-US", "about:blank"),
        ("https://microsoftedge.microsoft.com/addons/detail/infinity-new-tab-pro/hajlmbnnniemimmaehcefkamdadpjlfa", "about:blank"),
        ("https://microsoftedge.microsoft.com/addons/detail/infinity-new-tab/aadnmeanpbokjjahcnikajejglihibpd?hl=en-US", "about:blank"),
        ("https://addons.mozilla.org/zh-CN/firefox/addon/infinity-new-tab-pro-firefox", "about:blank"),
        ("https://addons.mozilla.org/en-GB/firefox/addon/infinity-new-tab", "about:blank"),
        ("itms-apps://apps.apple.com/cn/app/id1600202109", "about:blank"),
        ('if(o.r){const t="itms-apps://apps.apple.com/cn/app/"+"id1600202109";window.open(t,"_blank")}', "if(o.r){}"),
    ]
    _replace_pairs(pairs)

    # legacy wallpaper templates -> local backend
    _replace_pairs([
        ("https://wallpaper.infinitynewtab.com/InfinityWallpaper/${t.getMonth()+1}_${t.getDate()}.jpg",
         mock + "/assets/wallpapers/wallpaper-1.jpg"),
    ])

    # review URLs (dynamic templates / helper functions)
    _sub_all(
        re.compile(r"https://chrome\.google\.com/webstore/detail/infinity-new-tab-pro/\$\{[^}]+\}/reviews\?utm_source=infinity-rate"),
        "about:blank",
    )
    _sub_all(re.compile(r"https://microsoftedge\.microsoft\.com/addons/detail/infinity-new-tab-pro/"), "about:blank")
    _sub_all(re.compile(r'"/firefox/addon/infinity-new-tab-pro-firefox/"'), '""')

    # --- affiliate / promo targets -> clean canonical destinations -------
    affiliate_patterns = [
        (r"https://s\.click\.taobao\.com/t\?e=[^\"]+", "https://www.tmall.com/"),
        (r"https://ai\.taobao\.com/\?pid=[^\"]+", "https://www.taobao.com/"),
        (r"http://click\.union\.vip\.com/redirect\.php\?url=[^\"]+", "https://www.vip.com/"),
        (r"https://www\.gaoding\.com/utms/[^\"]+", "https://www.gaoding.com/"),
        (r"https?://www\.ctrip\.com/\?allianceid=[^\"]+", "https://www.ctrip.com/"),
        (r"https://c\.duomai\.com/track\.php\?aid=4705[^\"]+", "https://www.xiaomiyoupin.com/"),
        (r"https://c\.duomai\.com/track\.php\?aid=387[^\"]+", "https://www.vmall.com/"),
        (r"http://union\.dangdang\.com/transfer\.php\?[^\"]+", "http://www.dangdang.com/"),
        (r"https://c\.duomai\.com/track\.php\?aid=2649[^\"]+", "https://www.microsoft.com/zh-cn/"),
        (r"https://www\.ebay\.com/\?[^\"]+", "https://www.ebay.com/"),
        (r"http://s\.click\.aliexpress\.com/e/[^\"]+", "https://www.aliexpress.com/"),
        (r"https://www\.booking\.com/index\.html\?aid=[^\"]+", "https://www.booking.com/"),
        (r"https://www\.iqiyi\.com/\?vfm=[^\"]+", "https://www.iqiyi.com/"),
        (r"https://papercat\.pro\?pic=[^\"]+", "https://papercat.pro/"),
        (r"https://www\.baidu\.com/\?tn=[^\"]+", "https://www.baidu.com/"),
        (r"https://deepsider\.ai/\?utm_source=infinity", "https://deepsider.ai/"),
        (r"https://www\.lemurbrowser\.com/app/(?:zh|en)/\?utm_source=infinity", "https://www.lemurbrowser.com/"),
    ]
    for pat, repl in affiliate_patterns:
        n = _sub_all(re.compile(pat), repl)
        assert n > 0, f"affiliate URL pattern not found: {pat}"

    # sovrn short links (map by id to the real destination)
    sovrn = {
        "11h5wnr": "https://www.amazon.com/",
        "19egzal": "https://www.spotify.com/",
        "3to9uma": "https://www.microsoft.com/",
        "9mrq11x": "https://turbotax.intuit.com/",
        "15mhkmf": "https://www.samsung.com/",
        "o8pohng": "https://www.indeed.com/",
        "c6vffrc": "https://www.hulu.com/",
        "1laxjon": "https://www.lenovo.com/",
        "0qtuyb4": "https://www.macys.com/",
        "1afrm3y": "https://www.expedia.com/",
        "l1ewazi": "https://www.airbnb.com/",
        "153zpbb": "https://www.att.com/",
    }
    _replace_pairs([(f"https://sovrn.co/{k}", v) for k, v in sovrn.items()])
    _replace_pairs([
        ("https://redirect.viglink.com?key=ddac7c192269498283581986ec8a9aaa&u=https%3A%2F%2Fwww.walmart.com%2F",
         "https://www.walmart.com/"),
        ("https://redirect.viglink.com?key=ddac7c192269498283581986ec8a9aaa&u=https%3A%2F%2Fwww.tripadvisor.com%2F",
         "https://www.tripadvisor.com/"),
    ])

    # --- tracking parameters on remaining quoted URLs --------------------
    cleaned = _clean_tracking_urls()
    print(f"  debrand: cleaned tracking params on {cleaned} URL strings")

    # --- weather API path fix (client appended an extra /weather) --------
    n = _sub_all(re.compile(r'([A-Za-z_$][\w$]*)\.A\+"/weather/forecast"'), r'\1.A+"/forecast"')
    assert n > 0, "client weather path not found"
    n = _sub_all(re.compile(r'\$\{([A-Za-z_$][\w$]*)\.m\}/weather/forecast'), r'${\1.m}/forecast')
    assert n > 0, "service-worker weather path not found"

    # --- telemetry / error reporting / uninstall ------------------------
    sendlog = re.compile(
        r"([A-Za-z_$][\w$]*)=async\s*\(?t\)?\s*=>\s*\{await\s+[A-Za-z_$][\w$]*\.a\.get\(t,void 0,\{_proxy:!0,_proxyIgnoreRes:!0\}\)\}"
    )
    n = _sub_all(sendlog, r"\1=async t=>{}")
    assert n > 0, "sendLog implementation not found"

    collect = re.compile(
        r'const ([A-Za-z_$][\w$]*)=await [A-Za-z_$][\w$]*\.a\.post\([A-Za-z_$][\w$]*\.y\+"/collect",[\s\S]*?\);if\(0===\1\.code\)return\{data:\1\.data\};throw \1'
    )
    n = _sub_all(collect, "return{error:t}")
    assert n > 0, "/collect caller not found"

    uninstall = re.compile(r'chrome\.runtime\.setUninstallURL\("about:blank[^"]*"(?:\+[A-Za-z_$][\w$.]*)?\)')
    n = _sub_all(uninstall, "void 0")
    assert n > 0, "setUninstallURL call not found after URL rewrite"

    # --- add-panel data must not be served from a stale SW cache --------
    # The official SW caches /get-icons forever (StaleWhileRevalidate, no
    # expiration). This private backend now owns that catalog and changes
    # with the code, so always go to the network for it. Removing the cache
    # route is the simplest reliable fix; the request is local and cheap.
    sw_cache = _replace_pairs([
        ('O(({url:t})=>"/get-icons"===t.pathname,new A({cacheName:"infinity-data-api"}))',
         'O(()=>!1,new A({cacheName:"infinity-data-api"}))'),
        ('({url:t})=>"/get_concat_info"===t.pathname', '()=>!1'),
        ('({url:t})=>"/v2/get_ext_version"===t.pathname', '()=>!1'),
        ('({url:t})=>"/v2/get_user_wallpaper_library"===t.pathname', '()=>!1'),
        ('({url:t})=>"/get-wallpaper"===t.pathname', '()=>!1'),
        ('({url:t})=>["/api/chat/list","/api/chat/recommended","/api/chat/assistant-list","/api/chat-pay/vip-group"].includes(t.pathname)',
         '()=>!1'),
    ])
    if sum(sw_cache.values()) != 6:
        raise SystemExit("ERROR: service-worker data cache routes not found")
    print("  debrand: disabled stale service-worker API data caches")

    # --- default-site Infinity tiles -> filtered out --------------------
    for rel in ("7.js", os.path.join("newtab", "newtab.js")):
        path = os.path.join(REBUILD, rel)
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            d = f.read()
        for name, expected in (("Infinity Games", 2), ("Infinitytab", 2)):
            marker = '{name:"%s",' % name
            n = d.count(marker)
            assert n == expected, f"expected {expected} {name} entries in {rel}, found {n}"
            d = d.replace(marker, "null&&" + marker)
        with open(path, "w", encoding="utf-8") as f:
            f.write(d)
    print("  debrand: filtered Infinity Games/Infinitytab default tiles")

    # --- manifest update_url -------------------------------------------
    manifest = os.path.join(REBUILD, "manifest.json")
    with open(manifest, "r", encoding="utf-8") as f:
        m = json.load(f)
    if "update_url" in m:
        del m["update_url"]
        with open(manifest, "w", encoding="utf-8") as f:
            json.dump(m, f, ensure_ascii=False, indent=2)
        print("  debrand: removed manifest update_url")

    # --- locale homepage guides ----------------------------------------
    locale_count = 0
    for p in _iter_files(os.path.join(REBUILD, "_locales"), (".json",)):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            d = f.read()
        if "https://inftab.com" in d:
            d = d.replace("https://inftab.com", mock)
            with open(p, "w", encoding="utf-8") as f:
                f.write(d)
            locale_count += 1
    assert locale_count > 0, "no locale homepage guide with inftab.com found"
    print(f"  debrand: rewrote homepage guides in {locale_count} locale files")

    # --- verification --------------------------------------------------
    forbidden = [
        "infinitynewtab.com", "inftab.com", "infinitytab.com", "wetab.link",
        "mikecrm.com", "beian.miit.gov.cn", "qzeuoq1yf.hn-bkt.clouddn.com",
        "infinity-new-tab-pro", "infinitynewtab@gmail.com",
        "weibo.com/u/5868302170", "itms-apps://apps.apple.com/cn/app/id1600202109",
        "itms-apps", "id1600202109",
        "isource=infinity", "src=infinitynewtab", "utm_source=infinity",
        "euid=infinity", "pid=sogou-site-", "tn=75144485_dg",
        "tn=44004473_48_oem_dg", "ls=sm2054017", "lm_extend=ctype:4", "ac=6891140047",
        "sovrn.co", "c.duomai.com", "redirect.viglink.com",
        "s.click.taobao.com", "ai.taobao.com", "click.union.vip.com", "union.dangdang.com",
        "customid=infinity", "campid=5339103610", "booking.com/index.html?aid=",
    ]
    leftovers = []
    for p in _iter_files(REBUILD, (".js", ".html", ".json")):
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            d = f.read()
        for token in forbidden:
            if token in d:
                leftovers.append((token, os.path.relpath(p, REBUILD)))
    if leftovers:
        print("LEFTOVER INFINITY REFERENCES (BAD):")
        for token, p in leftovers[:40]:
            print(f"  {token} in {p}")
        raise AssertionError(f"{len(leftovers)} leftover Infinity references")
    print("  debrand: verify no Infinity official URLs/params remain")


def _add_local_picks_locale():
    """Add a local_picks label for the renamed user-share tab."""
    count = 0
    for p in _iter_files(os.path.join(REBUILD, "_locales"), (".json",)):
        locale = os.path.basename(os.path.dirname(p))
        msg = "本地精选" if locale.startswith("zh") else "Local picks"
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            text = f.read()
        if '"local_picks"' in text:
            continue
        i = text.find("{")
        assert i != -1, f"invalid locale JSON: {p}"
        entry = '"local_picks":{"message":%s},' % json.dumps(msg, ensure_ascii=False)
        with open(p, "w", encoding="utf-8") as f:
            f.write(text[:i + 1] + entry + text[i + 1:])
        count += 1
    assert count > 0, "no locale files found"
    print(f"  locales: added local_picks to {count} locales")


REGISTER_SRC = os.path.join(PROJECT, "scripts", "web-src", "user-register")


def _patch_support_cookie():
    """Use the captcha body token on plain-HTTP non-loopback origins.

    The legacy email/SMS-code pages rely on a Secure SameSite=None cookie.
    Browsers reject it on http://<LAN-IP>, so those pages loop on 3021. The
    client already supports sending the token in the request body; choose
    that path when the API base is not HTTPS and not loopback.
    """
    p = os.path.join(REBUILD, "5.js")
    with open(p, "r", encoding="utf-8") as f:
        text = f.read()
    old = 'get supportCookie() {return !g && "safari" !== this.runtimePlatform;}'
    new = ('get supportCookie() {if (g || "safari" === this.runtimePlatform) return false;'
           'try {var u = new URL(apiBaseV2, location.origin);'
           'return u.protocol === "https:" || '
           r'/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);'
           '} catch (e) {return true;}}')
    assert text.count(old) == 1, "supportCookie getter not found"
    with open(p, "w", encoding="utf-8") as f:
        f.write(text.replace(old, new, 1))
    print("  auth: captcha token fallback for plain-HTTP LAN")



def install_register_page(mock):
    """Ship the account+password registration page with the extension.

    The page is shared with the web build (scripts/patch-web.py installs the
    same four files). It writes the session to IndexedDB for web and to
    localStorage for the extension's localStorage-backed user store.
    """
    dst = os.path.join(REBUILD, "user-register")
    for name in ("index.html", "md5.js", "register.js", "style.css"):
        shutil.copyfile(os.path.join(REGISTER_SRC, name), os.path.join(dst, name))
    # Point the extension page at this build's base URL. The packager later
    # rewrites the canonical base to PUBLIC_BASE_URL for downloaded zips.
    default_base = "http://127.0.0.1:17841"
    if mock != default_base:
        p = os.path.join(dst, "register.js")
        with open(p, "r", encoding="utf-8") as f:
            text = f.read()
        assert default_base in text, "extension register base URL not found"
        with open(p, "w", encoding="utf-8") as f:
            f.write(text.replace(default_base, mock))
    print("  register: installed account+password page for the extension")


if __name__ == "__main__":
    main()
