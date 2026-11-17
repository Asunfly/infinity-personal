#!/usr/bin/env python3
"""Build `web/` from the pristine official web edition in `original/web/`.

Usage:
    python3 scripts/patch-web.py

The web build is same-origin: every API/CDN address becomes a path on the
page's own origin (for example /v2 and /cdn/icon). That means one build works
on localhost, a LAN host, or a public https domain. The backend still needs
PUBLIC_BASE_URL set to the address clients use, because JSON responses such
as /v2/sync/token return absolute upload/download URLs.

What it does:
  1. Copies original/web -> web/ (re-runnable; web/ is generated).
  2. Rewrites every Infinity/API/CDN address to the private backend.
  3. Applies the same debrand policy as scripts/patch.py: removes official
     ICP/affiliate disclosure, side-panel promo cards, WeChat/QQ/mobile QR
     blocks, third-party login buttons, Infinity Games/Infinitytab default
     tiles, affiliate/tracking URLs and the GA sendLog beacon.
  4. Removes the AI chat entry points (kept out of this project by user
     decision) and points its iframe at about:blank.
  5. Disables the webpack service-worker registration (the private build
     serves content directly; no stale precache).
  6. Replaces the official e-mail-code registration page with an
     account+password page (web-src/user-register/) that signs the user in
     through the same localforage session object the app uses.

Shared assets are not duplicated: `web/` relies on the backend serving
`/images/*`, `/icon/*` and `/_locales/*` from `rebuild/` when the file is not
present under `web/`. Hashed filenames are identical in both builds.
"""
import json
import os
import re
import shutil
import sys

PROJECT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGINAL = os.path.join(PROJECT, "original", "web")
OUT = os.path.join(PROJECT, "web")
SRC = os.path.join(PROJECT, "scripts", "web-src")
REBUILD = os.path.join(PROJECT, "rebuild")
BACKEND_ASSETS = os.path.join(PROJECT, "backend", "assets")

VERSION = "11.0.43"
BUILD_ID = "1787193695967"


def _iter_files(root, exts):
    for base, _dirs, files in os.walk(root):
        for name in files:
            if any(name.endswith(e) for e in exts):
                yield os.path.join(base, name)


def _read(path):
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        return f.read()


def _write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def _replace_pairs(pairs, exts=(".js", ".html"), required=False):
    counts = {src: 0 for src, _dst in pairs}
    for p in _iter_files(OUT, exts):
        text = _read(p)
        new = text
        for src, dst in pairs:
            n = new.count(src)
            if n:
                counts[src] += n
                new = new.replace(src, dst)
        if new != text:
            _write(p, new)
    for src, _dst in pairs:
        if counts[src] == 0:
            msg = f"no occurrence of {src!r}"
            if required:
                raise SystemExit("ERROR: " + msg)
            print(f"  note: {msg} (already gone)")
    return counts


def _sub_all(pattern, repl, exts=(".js", ".html")):
    total = 0
    for p in _iter_files(OUT, exts):
        text = _read(p)
        new, n = pattern.subn(repl, text)
        if n:
            total += n
            _write(p, new)
    return total


def _drop_block(text, start, end, expected=1):
    n = text.count(start)
    if n != expected:
        raise SystemExit(f"ERROR: expected {expected} occurrences of {start!r}, found {n}")
    for _ in range(n):
        i = text.find(start)
        j = text.find(end, i)
        if j == -1:
            raise SystemExit(f"ERROR: end marker {end!r} not found after {start!r}")
        text = text[:i] + text[j + len(end):]
    return text


def _drop_balanced(text, start, tag="div", expected=1):
    """Drop `start` and everything up to its matching closing tag."""
    n = text.count(start)
    if n != expected:
        raise SystemExit(f"ERROR: expected {expected} occurrences of {start!r}, found {n}")
    open_re = re.compile(r"<%s\b" % re.escape(tag))
    close_re = re.compile(r"</%s\s*>" % re.escape(tag))
    for _ in range(n):
        i = text.find(start)
        open_end = text.find(">", i)
        if open_end == -1:
            raise SystemExit(f"ERROR: unfinished opening tag for {start!r}")
        pos = open_end + 1
        depth = 1
        while depth > 0:
            mo = open_re.search(text, pos)
            mc = close_re.search(text, pos)
            if not mc:
                raise SystemExit(f"ERROR: no closing </{tag}> for {start!r} (depth {depth})")
            if mo and mo.start() < mc.start():
                depth += 1
                pos = mo.end()
            else:
                depth -= 1
                pos = mc.end()
        text = text[:i] + text[pos:]
    return text


def _clean_tracking_urls():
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
    for p in _iter_files(OUT, (".js", ".html")):
        text = _read(p)
        new, n = url_re.subn(clean, text)
        if n:
            changed += n
            _write(p, new)
    return changed


def main():
    # The web edition is served by the backend, so all backend/CDN addresses
    # are origin-relative paths.

    # 1. fresh copy
    if os.path.exists(OUT):
        shutil.rmtree(OUT)
    shutil.copytree(ORIGINAL, OUT)
    print(f"web/ re-synced from original/web ({len(os.listdir(OUT))} top-level entries)")

    # 2. backend / CDN addresses (longest first)
    _replace_pairs([
        ("https://api.inftab.com/v2", "/v2"),
        ("https://api-infinitynewtab-com.test690.com/v2", "/v2"),
        ("https://api.inftab.com", ""),
        ("https://api-infinitynewtab-com.test690.com", ""),
        ("https://infinity-api.infinitynewtab.com", "/inf"),
        ("https://weatheroffer.com/api/extfans", "/weather"),
        ("https://infinityicon.infinitynewtab.com", "/cdn/icon"),
        ("https://infinitypro-img.infinitynewtab.com", "/cdn/img"),
        ("https://infinity-permanent.infinitynewtab.com", "/cdn/permanent"),
    ], required=True)

    # The official spec.js redirected mobile browsers to m.inftab.com. The
    # private build is responsive and has no separate mobile site, so drop
    # the redirect instead of pointing it at the backend.
    n = _sub_all(re.compile(r'location\.href="https://m\.inftab\.com/"'), "void 0")
    if n == 0:
        raise SystemExit("ERROR: mobile redirect not found in spec.js")

    # 3. official links / store pages / policies -> local or about:blank
    _replace_pairs([
        ("https://privacy.inftab.com/privacy", "about:blank"),
        ("https://homepage.inftab.com/policies/about.html", "about:blank"),
        ("https://homepage.inftab.com/policies/contact.html", "about:blank"),
        ("https://homepage.inftab.com/policies/terms.html", "about:blank"),
        ("https://infinity.mikecrm.com/x5tPd5V", "about:blank"),
        ("https://hello.wetab.link/", "about:blank"),
        ("https://uninstall.infinitynewtab.com/?from=", "about:blank?from="),
        ("https://favicon.infinitynewtab.com/", "/favicon/"),
        ("https://img.infinitynewtab.com/bingWallpaper/bg.jpg?md5=", "/assets/bing/latest.jpg?md5="),
        ("https://img.infinitynewtab.com/bingWallpaper/bg.jpg", "/assets/bing/latest.jpg"),
        ("https://www.infinitynewtab.com/jd.pro.html", "https://www.jd.com/"),
        ("https://homepage.inftab.com/jd.pro.html", "https://www.jd.com/"),
        ("https://games.infinitynewtab.com/", "about:blank"),
        ("https://games.inftab.com/", "about:blank"),
        ("https://www.infinitytab.com/?utm_source=extension", "about:blank"),
        ("https://www.infinitytab.com/", "about:blank"),
        ("https://infinitynewtab.com", "about:blank"),
        ("http://weibo.com/u/5868302170", "about:blank"),
        ("infinitynewtab@gmail.com", ""),
        ("https://m.inftab.com/", "/"),
        ("https://test.inftab.com", ""),
        ("https://inftab.com", ""),
        ("jiaocheng.inftab.com", "disabled.invalid"),
        ("qzeuoq1yf.hn-bkt.clouddn.com", "disabled.invalid"),
        ("https://chrome.google.com/webstore/detail/infinity-new-tab-pro/nnnkddnnlpamobajfibfdgfnbcnkgngh", "about:blank"),
        ("https://chrome.google.com/webstore/detail/infinity-new-tab/dbfmnekepjoapopniengjbcpnbljalfg?hl=en-US", "about:blank"),
        ("https://microsoftedge.microsoft.com/addons/detail/infinity-new-tab-pro/hajlmbnnniemimmaehcefkamdadpjlfa", "about:blank"),
        ("https://microsoftedge.microsoft.com/addons/detail/infinity-new-tab/aadnmeanpbokjjahcnikajejglihibpd?hl=en-US", "about:blank"),
        ("https://addons.mozilla.org/zh-CN/firefox/addon/infinity-new-tab-pro-firefox", "about:blank"),
        ("https://addons.mozilla.org/en-GB/firefox/addon/infinity-new-tab", "about:blank"),
        ("itms-apps://apps.apple.com/cn/app/id1600202109", "about:blank"),
        ('if(o.r){const t="itms-apps://apps.apple.com/cn/app/"+"id1600202109";window.open(t,"_blank")}', "if(o.r){}"),
    ])

    # legacy wallpaper template -> local backend
    _replace_pairs([
        ("https://wallpaper.infinitynewtab.com/InfinityWallpaper/${t.getMonth()+1}_${t.getDate()}.jpg",
         "/assets/wallpapers/wallpaper-1.jpg"),
    ])

    # affiliate targets -> clean canonical destinations
    affiliate = [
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
    for pat, repl in affiliate:
        n = _sub_all(re.compile(pat), repl)
        if not n:
            print(f"  note: affiliate pattern not found: {pat}")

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
    cleaned = _clean_tracking_urls()
    print(f"  cleaned tracking params on {cleaned} URL strings")

    # store review pages (dead code after the promo cards are removed, but
    # the strings must not survive in the shipped bundle)
    n = _sub_all(re.compile(r"https://chrome\.google\.com/webstore/detail/infinity-new-tab-pro/\$\{[^}]+\}/reviews\?utm_source=infinity-rate"), "about:blank")
    n += _sub_all(re.compile(r'"https://microsoftedge\.microsoft\.com/addons/detail/infinity-new-tab-pro/"'), '"about:blank/"')
    n += _sub_all(re.compile(r'"https://addons\.mozilla\.org/"\+[A-Za-z_$][\w$]*\.C\.lang\+"/firefox/addon/infinity-new-tab-pro-firefox/"'), '"about:blank"')
    print(f"  neutralized store review URLs: {n}")

    # 4. telemetry: GA sendLog -> no-op
    n = _sub_all(re.compile(r"([A-Za-z_$][\w$]*)=async t=>\{await [A-Za-z_$][\w$]*\.a\.get\(t,void 0,\{_proxy:!0,_proxyIgnoreRes:!0\}\)\}"),
                 r"\1=async t=>{}")
    print(f"  neutralized sendLog implementations: {n}")
    if n == 0:
        raise SystemExit("ERROR: sendLog implementation not found")

    # 5. AI chat removed (user decision 2026-11-13)
    _replace_pairs([
        ('src="../chatai/chat/index.html"', 'src="about:blank"'),
        ("infinity://chatai", "infinity://removed"),
    ], required=False)
    n = _sub_all(re.compile(r"infinity://chatai"), "infinity://removed")

    # 6. service-worker registration: off (no stale precache)
    off = _replace_pairs([
        ('t.s&&"serviceWorker"in navigator', "!1"),
        ('t.g&&"serviceWorker"in navigator', "!1"),
    ])
    if sum(off.values()) == 0:
        raise SystemExit("ERROR: service-worker registration not found")

    # The official web routes API calls through its service worker
    # (`_proxy:true`) to dodge CORS for the cross-origin api.inftab.com.
    # With the worker disabled and the API same-origin, fetch directly.
    proxy = _replace_pairs([
        ("i=t._proxy?await y(t):await b(t)", "i=await b(t)"),
        ("o=t._proxy?await m(t):await b(t)", "o=await b(t)"),
    ])
    if sum(proxy.values()) == 0:
        raise SystemExit("ERROR: proxy dispatch not found in web bundles")
    print(f"  disabled service-worker proxy for {sum(proxy.values())} API clients")

    # 7. static index.html cleanup
    index = os.path.join(OUT, "index.html")
    htext = _read(index)
    htext = _drop_block(htext, '<div class="icp zh hide">', "</div>")
    htext = _drop_block(htext, '<div class="icp en hide">', "</div>")
    # Keep the hidden home/AI buttons from ever being shown (the JS removes
    # `hide` when settings allow it; display:none is idempotent and safe).
    rule = ("\n/* private web build: no Infinity AI / no set-as-homepage */\n"
            ".btn-chatai,.btn-setting-home{display:none!important}\n"
            ".btn-update{display:none!important}\n")
    if "</style>" not in htext:
        raise SystemExit("ERROR: </style> not found in web index.html")
    htext = htext.replace("</style>", rule + "</style>", 1)
    _write(index, htext)
    print("  index.html: removed ICP blocks, hid AI/home/update buttons")

    # 8. level chunk: side-panel promo cards, QR blocks, third-party login
    level_files = [p for p in _iter_files(OUT, (".js",)) if os.path.basename(p).startswith("level.")]
    if len(level_files) != 1:
        raise SystemExit(f"ERROR: expected 1 level chunk, found {level_files}")
    level = level_files[0]
    text = _read(level)

    for key in ("user_evaluation", "give_money", "share", "follow_us", "support", "about"):
        start = '<infinito-card cTitle="${Object(J.i18n)("%s")}">' % key
        text = _drop_block(text, start, "</infinito-card>")

    text = _drop_block(text, '<div class="icp ${J.IS_ZH&&o.s&&!l.settingStore.setting.view.isHideIcp?"":"hide"}">', "</div>")
    text = _drop_block(text, '<div class="icp ${J.IS_EN&&!l.settingStore.setting.view.isHideIcp?"":"hide"}">', "</div>")
    text = _drop_block(text, '<div class="icp ${J.IS_ZH&&o.s?"":"hide"}">', "</div>")
    text = _drop_block(text, '<div class="concat-email">', "</div>")
    text = _drop_block(text, '<div class="qr-code"', "</div>")
    text = _drop_block(text, '<infinito-portal-entrance destination="mobile-qrcode">', "</infinito-portal-entrance>")
    text = _drop_block(text, '<infinito-portal-entrance destination="donate">', "</infinito-portal-entrance>")
    text = _drop_block(text, '<infinito-portal-entrance destination="qqgroup">', "</infinito-portal-entrance>")
    text = _drop_block(text, "<infinito-modal .open=${this.affiliateShow}", "</infinito-modal>")
    # The share card is gone; drop the socialShare() call that initialised it
    # (it looks up the removed .social-share nodes and throws on null).
    text = _drop_block(text, "window.socialShare(", 'sites:["qzone","douban","weibo"]}),')
    text = _drop_balanced(text, '<div class="third-party">', "div", expected=2)
    text = _drop_balanced(text, '<div class="weixin">', "div", expected=1)

    # The official web relies on the login flow to kick off the first sync
    # (getAutoLatest -> isRecovered -> auto-backup). A session restored from
    # IndexedDB (our account+password registration page) never goes through
    # that flow, so trigger the same recovery check a couple of times once
    # the user store has loaded. It is a no-op when already recovered.
    sync_init = ('C.initSyncStore(I.i,["autoBackupPipe","syncId","lastSyncTime","isOpenSync",'
                 '"isRecovered","recoverErrorTimes","prerender","waitMergeData","waitMergeId",'
                 '"manualSyncList","autosSyncList"],void 0,50);')
    if sync_init not in text:
        raise SystemExit("ERROR: sync store init not found")
    boot = ('let __bootSyncRan=!1;const __bootSync=async()=>{if(__bootSyncRan)return;'
            'try{'
            'if(!(g.userStore&&g.userStore.isLogin&&C.isOpenSync&&C.firstSync))return;'
            'await C.getSyncList();'
            'if(C.autosSyncList.length){C.autoRunGetAutoLatest();__bootSyncRan=!0;return}'
            'const d={};await n.a.all(j.map(async s=>{d[s.backupFileKey]=await s.getBackupData()}));'
            'C.changeRecoveredStatus(!0);'
            'await C.toSync(!0,Object(r.j)(d),j.map(s=>s.backupFileKey).join(","));'
            '__bootSyncRan=!0'
            '}catch(e){console.log("[web-sync]",String(e))}};'
            'setTimeout(__bootSync,2500),setTimeout(__bootSync,8000);')
    text = text.replace(sync_init, sync_init + boot, 1)
    _write(level, text)

    # The same store also ships in the shared chunk used by the entry points;
    # patch both copies so whichever module instance runs gets the trigger.
    chunk8 = os.path.join(OUT, "8.6775e1caae6eb929589a.js")
    t8 = _read(chunk8)
    sync8 = ('E.initSyncStore(S.i,["autoBackupPipe","syncId","lastSyncTime","isOpenSync",'
             '"isRecovered","recoverErrorTimes","prerender","waitMergeData","waitMergeId",'
             '"manualSyncList","autosSyncList"],void 0,50);')
    if sync8 not in t8:
        raise SystemExit("ERROR: sync store init not found in chunk 8")
    boot8 = ('const __bootSync8=()=>{try{if(g.userStore&&g.userStore.isLogin&&E.isOpenSync'
             '&&!E.isRecovered)E.autoRunGetAutoLatest()}catch(e){}};'
             'setTimeout(__bootSync8,2000),setTimeout(__bootSync8,6000);')
    t8 = t8.replace(sync8, sync8 + boot8, 1)
    _write(chunk8, t8)
    print("  level chunk: removed promo cards, ICP, QR, affiliate modal, third-party login")

    # 9. default-site Infinity tiles -> filtered out; extension management is
    # meaningless in a web page (no chrome.management API).
    for rel in ("8.6775e1caae6eb929589a.js", "newtab/newtab.fddd9784.js"):
        path = os.path.join(OUT, rel)
        d = _read(path)
        for name, expected in (("Infinity Games", 2), ("Infinitytab", 2)):
            marker = '{name:"%s",' % name
            n = d.count(marker)
            if n != expected:
                raise SystemExit(f"ERROR: expected {expected} {name} entries in {rel}, found {n}")
            d = d.replace(marker, "null&&" + marker)
        for marker, expected in (
            ('(s.i||s.k)&&{name:"扩展管理",', 1),
            ('(i.i||i.k)&&{name:"扩展管理",', 1),
        ):
            n = d.count(marker)
            if n == expected:
                d = d.replace(marker, 'null&&{name:"扩展管理",')
            elif n:
                raise SystemExit(f"ERROR: unexpected count {n} of {marker!r} in {rel}")
        _write(path, d)
    print("  filtered Infinity Games/Infinitytab and extension-management tiles")

    # 10. shared images that are not in the extension tree
    img_dir = os.path.join(OUT, "images")
    os.makedirs(img_dir, exist_ok=True)
    sync_left = os.path.join(BACKEND_ASSETS, "cdn", "icon", "assets", "images", "sync-left.jpg")
    if os.path.exists(sync_left):
        shutil.copyfile(sync_left, os.path.join(img_dir, "sync-left.jpg"))

    # 11. account+password registration page (replaces the e-mail-code page)
    reg_dir = os.path.join(OUT, "user-register")
    os.makedirs(reg_dir, exist_ok=True)
    for name in ("index.html", "register.js", "md5.js", "style.css"):
        src = os.path.join(SRC, "user-register", name)
        if not os.path.exists(src):
            raise SystemExit(f"ERROR: missing web source {src}")
        shutil.copyfile(src, os.path.join(reg_dir, name))
    print("  installed account+password registration page")

    # 11b. browser-extension download entry (zip generated by the backend
    # from rebuild/ and PUBLIC_BASE_URL; see backend/src/extension-package.js)
    shutil.copyfile(os.path.join(SRC, "private-web.js"), os.path.join(OUT, "private-web.js"))
    index = os.path.join(OUT, "index.html")
    htext = _read(index)
    tag = '<script src="/private-web.js"></script>'
    if tag not in htext:
        if "</body>" not in htext:
            raise SystemExit("ERROR: </body> not found in web index.html")
        htext = htext.replace("</body>", tag + "</body>", 1)
        _write(index, htext)
    print("  added browser-extension download entry")

    # 12. build marker
    _write(os.path.join(OUT, "BUILD-INFO.json"),
           json.dumps({"name": "infinity-personal-web", "version": VERSION,
                       "buildId": BUILD_ID, "baseUrl": "origin-relative"}, ensure_ascii=False, indent=2) + "\n")

    # 13. verification: no official/affiliate/tracking tokens may remain
    forbidden = [
        "infinitynewtab.com", "inftab.com", "infinitytab.com", "wetab.link",
        "mikecrm.com", "beian.miit.gov.cn", "qzeuoq1yf.hn-bkt.clouddn.com",
        "infinity-new-tab-pro", "infinity-new-tab/", "infinitynewtab@gmail.com",
        "weibo.com/u/5868302170", "itms-apps", "id1600202109",
        "isource=infinity", "src=infinitynewtab", "utm_source=infinity",
        "euid=infinity", "pid=sogou-site-", "tn=75144485_dg",
        "tn=44004473_48_oem_dg", "ls=sm2054017", "lm_extend=ctype:4",
        "ac=6891140047", "sovrn.co", "c.duomai.com", "redirect.viglink.com",
        "s.click.taobao.com", "ai.taobao.com", "click.union.vip.com",
        "union.dangdang.com", "campid=5339103610", "customid=infinity",
        "booking.com/index.html?aid=", "chatai/chat",
    ]
    hits = []
    for p in _iter_files(OUT, (".js", ".html", ".json", ".css")):
        text = _read(p)
        for tok in forbidden:
            i = text.find(tok)
            if i != -1:
                line = text[:i].count("\n") + 1
                hits.append(f"{os.path.relpath(p, PROJECT)}:{line}: {tok}")
    if hits:
        print("FAIL: forbidden reference(s) remain:")
        for h in hits[:80]:
            print("  " + h)
        sys.exit(1)
    print("verify: no official/affiliate/tracking tokens in web/ (origin-relative build)")


if __name__ == "__main__":
    main()
