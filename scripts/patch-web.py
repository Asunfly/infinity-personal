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
import hashlib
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


VERSION = _read_project_version()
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


def _patch_search_labels():
    """Localize search-type labels at render time.

    The module-level fix handles a cold locale cache, but a profile that
    already persisted raw-key labels in IndexedDB restores them before any
    merge, so the first paint would still show html/photos/... . Applying
    i18n() in the renderers is idempotent and fixes both paths.
    """
    total = 0
    for p in _iter_files(OUT, (".js",)):
        text = _read(p)
        new = text
        old = "h=d.types||[]"
        n = new.count(old)
        if n:
            new = new.replace(old,
                "h=(d.types||[]).map(function(x){return x&&Object.assign({},x,"
                "{name:window.i18n?window.i18n(x.name):x.name})})")
            total += n
        new, n = re.subn(
            r'>\n(\s+)\$\{t\.name\}\n(\s*)</li>',
            r'>\n\1${window.i18n?window.i18n(t.name):t.name}\n\2</li>',
            new,
        )
        total += n
        if new != text:
            _write(p, new)
    if total != 3:
        raise SystemExit(f"ERROR: expected 3 search-label render sites, found {total}")
    print(f"  search labels: localized {total} render sites")


def _patch_setting_home_links():
    """Keep only Chrome in the install-extension modal and point it at our zip.

    The official modal listed Chrome/Edge/Firefox store links. This private
    service distributes its own unpacked zip, so the Chrome item downloads
    /extension/download and the Edge/Firefox items are removed.
    """
    old = ('Xc=[...Qc?Yc:[],{name:i18n("chrome"),desc:"chrome",'
           'url:Qc?"about:blank":"about:blank"},'
           '{name:i18n("edge"),desc:"edge",url:Qc?"about:blank":"about:blank"},'
           '{name:i18n("firefox"),desc:"firefox",url:Qc?"about:blank":"about:blank"},'
           '...Qc?[]:Yc]')
    new = 'Xc=[{name:i18n("chrome"),desc:"chrome",url:"/extension/download"}]'
    counts = _replace_pairs([(old, new)], required=True)
    if sum(counts.values()) != 1:
        raise SystemExit("ERROR: setting-home browser list not found")
    print("  setting-home: only Chrome remains; it downloads /extension/download")


def _patch_internal_site_names():
    """Localize persisted internal-app names on web (weather/settings/etc.).

    A profile restored from a raw-key backup can carry name:"weather" while
    the UI is Chinese. i18n() on an already-localized name is a no-op.
    """
    counts = _replace_pairs([
        ('<section class="icon-name" style="${f}">${this.icon.name}</section>',
         '<section class="icon-name" style="${f}">'
         '${this.icon.target&&0===this.icon.target.indexOf("infinity://")&&window.i18n'
         '?window.i18n(this.icon.name):this.icon.name}</section>'),
        ('Object(f.a)(n.name)',
         'Object(f.a)(n.target&&0===n.target.indexOf("infinity://")&&window.i18n'
         '?window.i18n(n.name):n.name)'),
    ], required=True)
    if counts.get('Object(f.a)(n.name)') != 1:
        raise SystemExit("ERROR: first-paint icon name renderer not found")
    print("  icon names: localize persisted infinity:// app names")


def _patch_icon_referrer():
    """Add a no-referrer CSS declaration next to every icon background URL.

    Grid/folder icons are CSS background-images built from stored (possibly
    absolute) URLs. The web origin sends Referer; infinitypro-img rejects
    hotlinks with 403 and Chrome blocks the error as ERR_BLOCKED_BY_ORB.
    chrome-extension:// pages send no Referer, which is why an imported
    backup renders there but not on web. The plain declaration stays first
    as a fallback for browsers without the url() modifier.
    """
    pat = re.compile(r'background-image:url\(\$\{(Object\([A-Za-z_$][\w$]*\.c\)\(([^{}]*?)\))\}\)')
    total = 0
    for p in _iter_files(OUT, (".js",)):
        text = _read(p)
        new, n = pat.subn(
            lambda m: ('background-image:url(${%s});'
                       'background-image:url("${%s}" referrer-policy(no-referrer));')
                      % (m.group(1), m.group(1)),
            text,
        )
        if n:
            total += n
            _write(p, new)
    if total != 12:
        raise SystemExit(f"ERROR: expected 12 icon background declarations, found {total}")
    print(f"  icon backgrounds: added referrer-policy(no-referrer) to {total} declarations")

    # Wallpapers restored from a backup are fetched as blobs before being
    # stored. Legacy hotlink-protected hosts reject the web Referer here too,
    # so request them without a Referer.
    blob_pairs = [
        ("fetch(e).then(e=>e.blob())", 'fetch(e,{referrerPolicy:"no-referrer"}).then(e=>e.blob())'),
        ("fetch(i).then(e=>e.blob())", 'fetch(i,{referrerPolicy:"no-referrer"}).then(e=>e.blob())'),
        ("fetch(t).then(t=>t.blob())", 'fetch(t,{referrerPolicy:"no-referrer"}).then(t=>t.blob())'),
        ("fetch(n).then(t=>t.blob())", 'fetch(n,{referrerPolicy:"no-referrer"}).then(t=>t.blob())'),
    ]
    blob_total = 0
    for p in _iter_files(OUT, (".js",)):
        text = _read(p)
        new = text
        for src, dst in blob_pairs:
            n = new.count(src)
            if n:
                blob_total += n
                new = new.replace(src, dst)
        if new != text:
            _write(p, new)
    if blob_total != 4:
        raise SystemExit(f"ERROR: expected 4 wallpaper blob fetches, found {blob_total}")
    print(f"  imported images: added no-referrer to {blob_total} blob fetches")


def _patch_web_tabs_sync():
    """Restore cross-tab sync on web without re-enabling Service Worker precaching.

    Upstream web relays `slave.sendMessage(...)` ("tabs-sync",
    "tabs-sync-status", "tabs-reload") through its Service Worker. Because
    step 6 disables Service Worker registration to avoid stale precache,
    cross-tab broadcasts silently dropped and concurrent tabs overwrote each
    other's IndexedDB and cloud state.

    Bridge every bundled copy of `slave` over native same-origin
    `BroadcastChannel("infinity-tabs-sync")` (which delivers to all other
    same-origin tabs and never echoes to the sender), and attach a
    visibilitychange/focus safety fallback on `LocalSync` that reconciles
    unlocked, non-dirty stores from IndexedDB when a hidden/blurred tab
    returns without clobbering active edits or triggering auto-backup loops.
    """
    init_re = re.compile(
        r'this\.initServiceworker=async\(\)=>\{try\{const\{createWorkBox:\w+\}'
        r'=await \w+\.e\(\d+\)\.then\(\w+\.bind\(null,\d+\)\),\w+=await \w+\(\);'
        r'if\(!\w+\)return;[\s\S]*?this\.channel\.postTask=this\.channel\.messageSW'
        r'\}catch\(\w+\)\{console\.log\("slave初始化错误：",\w+\),'
        r'this\.initReject\.forEach\(\w+=>\{\w+\(\)\}\)\}\}'
    )
    init_repl = (
        'this.initServiceworker=()=>{const __sid=("object"==typeof window?'
        '(window.__INF_TAB_ID||(window.__INF_TAB_ID=Math.random().toString(36).slice(2)+Date.now().toString(36))):'
        'Math.random().toString(36).slice(2));'
        'this._bcId=__sid;'
        'if("function"==typeof BroadcastChannel){try{'
        'const __bc=new BroadcastChannel("infinity-tabs-sync");'
        '__bc.onmessage=__ev=>{const __d=__ev&&__ev.data;'
        'if(!__d||"string"!=typeof __d.type||(__d.sender&&__d.sender===__sid))return;'
        'this.messageScheduler.execTask(__d.type,__d.payload)};'
        'this._bc=__bc}catch(__e){}}'
        'const __done=Promise.resolve();'
        'this.channel={active:__done,controlling:__done,postTask:__m=>{'
        'if(__m&&"slave:bordcast-message"===__m.type&&__m.payload&&__m.payload.data&&this._bc){'
        'try{this._bc.postMessage({type:__m.payload.data.type,payload:__m.payload.data.payload,sender:__sid})}catch(__e){}}'
        'return Promise.resolve(null)}};'
        'const __res=this.initResolve.splice(0);this.initReject.length=0;'
        '__res.forEach(__fn=>{__fn()})}'
    )

    send_re = re.compile(
        r'sendMessage\((\w+),(\w+)=""\)\{this\.postTask\("slave:bordcast-message",\{type:\1,payload:\2\}\)\}'
    )
    send_repl = (
        r'sendMessage(\1,\2=""){'
        r'if(this._bc){try{this._bc.postMessage({type:\1,payload:\2,sender:this._bcId});return}catch(__e){}}'
        r'this.postTask("slave:bordcast-message",{type:\1,payload:\2})}'
    )

    local_re = re.compile(
        r'const (?P<stores>\w+)=\{\},(?P<used>\w+)=new Set;class (?P<cls>\w+)\{'
        r'constructor\(\)\{this\.firstSync=!1,this\.syncTabTime=0,this\._lockRollback=!1,'
        r'this\.isRollbackFromStorage=!1,this\.backupFileKey="",this\.backupValueKeys=\[\],'
        r'this\.rollbackFromStorage=\(\)=>null,this\.stopToStorageReaction=\(\)=>\{\},'
        r'this\.stopAutoBackupReaction=\(\)=>\{\},this\.convertBackupEquals=\w+=>\w+\}'
        r'async initSyncStore\((?P<st>\w+),(?P<keys>\w+),(?P<defs>\w+)=\{\},(?P<delay>\w+)=20\)\{'
        r'const (?P<skey>\w+)=(?P=st)\.key;if\((?P=stores)\[(?P=skey)\]\)throw new Error\("storage key 重复"\);'
        r'(?P=stores)\[(?P=skey)\]=this,0!==(?P=keys)\.length&&\(this\.rollbackFromStorage=async\(\)=>\{'
        r'let \w+=!1;const \w+=Object\.create\(null\);'
        r'Object\.keys\((?P=defs)\)\.forEach\(\w+=>\{(?P=keys)\.includes\(\w+\)&&\(\w+\[\w+\]=(?P=defs)\[\w+\]\)\}\);'
        r'try\{const\{data:\w+,error:\w+\}=await (?P=st)\.read\(\);if\(\w+\)throw \w+;'
        r'const \w+=\w+\?Object\.keys\(\w+\):\[\];\w+&&\w+\.forEach\(\w+=>\{(?P=keys)\.includes\(\w+\)&&\(\w+\[\w+\]=\w+\[\w+\]\)\}\),'
        r'this\.firstSync\|\|\w+&&!(?P=keys)\.some\(\w+=>!\w+\.includes\(\w+\)\)\|\|\(\w+=!0\)\}'
        r'catch\(\w+\)\{console\.error\("storageSync",\w+\)\}'
        r'this\.isRollbackFromStorage=!0,this\.stopToStorageReaction\(\),this\.stopAutoBackupReaction\(\),'
        r'Object\((?P<mobx>\w+)\.i\)\(\(\)=>\{for\(const \w+ in \w+\)this\[\w+\]=\w+\[\w+\];this\.firstSync\|\|\(this\.firstSync=!0\)\}\),'
        r'this\.restartAutoBackupReaction\(\),'
        r'this\.stopToStorageReaction=Object\((?P=mobx)\.h\)\(\(\)=>\{const \w+=\{\};'
        r'return (?P=keys)\.forEach\(\w+=>\{\w+\[\w+\]=Object\((?P=mobx)\.j\)\(this\[\w+\]\)\}\),\w+\},'
        r'\w+=>\{this\.isRollbackFromStorage=!1,(?P=st)\.create\(\w+\)\.then\(\(\)=>\{'
        r'Object\((?P=mobx)\.i\)\(\(\)=>\{this\.syncTabTime=Date\.now\(\)\}\)\}\)\},'
        r'\{equals:(?P=mobx)\.d\.structural,delay:(?P=delay),fireImmediately:\w+\}\)\},'
        r'await this\.rollbackFromStorage\(\),'
        r'Object\((?P=mobx)\.h\)\(\(\)=>this\.syncTabTime,\w+=>\{\w+&&(?P<slave>\w+)\.slave\.sendMessage\("tabs-sync",(?P=skey)\)\},\{delay:60\}\)\)\}'
    )

    def _local_repl(m):
        g = m.groupdict()
        stores, used, cls = g["stores"], g["used"], g["cls"]
        st, keys, defs, delay, skey = g["st"], g["keys"], g["defs"], g["delay"], g["skey"]
        mobx, slave = g["mobx"], g["slave"]
        return (
            f'const {stores}={{}},{used}=new Set;class {cls}{{'
            f'constructor(){{this.firstSync=!1,this.syncTabTime=0,this._lockRollback=!1,'
            f'this.isRollbackFromStorage=!1,this.backupFileKey="",this.backupValueKeys=[],'
            f'this.rollbackFromStorage=()=>null,this.stopToStorageReaction=()=>{{}},'
            f'this.stopAutoBackupReaction=()=>{{}},this.convertBackupEquals=t=>t,'
            f'this._localWriting=0,this._rollingBack=!1,this._rollbackQueued=!1,'
            f'this._rollbackQueuedVis=!0,this._lastDiskSnap=null,this._recUid=""}}'
            f'async initSyncStore({st},{keys},{defs}={{}},{delay}=20){{'
            f'const {skey}={st}.key;if({stores}[{skey}])throw new Error("storage key 重复");'
            f'{stores}[{skey}]=this;'
            f'const __isSync={keys}.includes("isRecovered");'
            f'const __curUid=()=>{{const __u={stores}["store-user"];return __u&&__u.isLogin&&__u.userInfo&&__u.userInfo.uid?String(__u.userInfo.uid):""}};'
            f'const __markRec=()=>{{const __ips="object"==typeof window&&window.__IPS;if(__ips&&__ips.markSessionRecovered)try{{__ips.markSessionRecovered()}}catch(__e){{}}}};'
            f'0!=={keys}.length&&('
            f'this.rollbackFromStorage=async(__vis)=>{{'
            f'if(this.firstSync){{'
            f'if(this._lockRollback||this._localWriting>0)return;'
            f'if(__vis&&this.master&&(this.backuping||this.downloading))return;'
            f'if(this._rollingBack){{this._rollbackQueued=!0;if(!__vis)this._rollbackQueuedVis=!1;return}}'
            f'this._rollingBack=!0;this._rollbackQueuedVis=!0}}'
            f'try{{'
            f'let __fire=!1,__readErr=!1,__upgradedRec=!1;const __next=Object.create(null);'
            f'Object.keys({defs}).forEach(__k=>{{{keys}.includes(__k)&&(__next[__k]={defs}[__k])}});'
            f'try{{const{{data:__data,error:__err}}=await {st}.read();if(__err)throw __err;'
            f'const __ks=__data?Object.keys(__data):[];'
            f'__data&&__ks.forEach(__k=>{{{keys}.includes(__k)&&(__next[__k]=__data[__k])}}),'
            f'this.firstSync||__data&&!{keys}.some(__k=>!__ks.includes(__k))||(__fire=!0)}}'
            f'catch(__err){{__readErr=!0,console.error("storageSync",__err)}}'
            f'if(this.firstSync){{'
            f'if(__readErr||this._lockRollback||this._localWriting>0)return;'
            f'if(__vis&&this.master&&(this.backuping||this.downloading))return}}'
            f'if(__isSync&&!__readErr){{'
            f'const __ips="object"==typeof window&&window.__IPS;'
            f'const __diskRec=!!__next.isRecovered;'
            f'if(__ips&&__ips.beforeStoreRollback)try{{__ips.beforeStoreRollback({skey},__next,this,!!__vis)}}catch(__e){{}}'
            f'const __uid=__curUid();'
            f'const __hasFn=!!(__ips&&"function"==typeof __ips.isSessionRecovered);'
            f'const __rec=__hasFn?!!__ips.isSessionRecovered():!!(this.firstSync&&this.isRecovered&&__uid&&(!this._recUid||this._recUid===__uid));'
            f'if(!__next.isOpenSync||!__uid){{if(!__diskRec&&__next.isRecovered)__next.isRecovered=!1;this._recUid=""}}'
            f'else if(!__diskRec&&__next.isRecovered&&!__next.waitMergeId){{__upgradedRec=!0;__fire=!0;this._recUid=__uid;__markRec()}}'
            f'else if(__next.isRecovered&&!__next.waitMergeId){{this._recUid=__uid;__markRec()}}'
            f'else if(!__next.isRecovered&&!__next.waitMergeId&&__rec){{__next.isRecovered=!0;__upgradedRec=!0;__fire=!0;this._recUid=__uid;__markRec()}}'
            f'else if(!__diskRec&&__next.isRecovered){{__next.isRecovered=!1}}}}'
            f'if(this.firstSync){{'
            f'const __cur=Object.create(null);for(const __k in __next)__cur[__k]=Object({mobx}.j)(this[__k]);'
            f'if({mobx}.d.structural(__cur,__next)){{'
            f'const __eq=Object.create(null);{keys}.forEach(__k=>{{__eq[__k]=Object({mobx}.j)(this[__k])}});'
            f'this._lastDiskSnap=__eq;if(!__upgradedRec)return}}'
            f'if(__vis&&this._lastDiskSnap){{'
            f'const __prev=Object.create(null);'
            f'for(const __k in __next)if(__k in this._lastDiskSnap)__prev[__k]=this._lastDiskSnap[__k];'
            f'if(!{mobx}.d.structural(__cur,__prev))return}}}}'
            f'this.isRollbackFromStorage=!0,this.stopToStorageReaction(),this.stopAutoBackupReaction(),'
            f'Object({mobx}.i)(()=>{{for(const __k in __next)this[__k]=__next[__k];this.firstSync||(this.firstSync=!0)}}),'
            f'(()=>{{const __full=Object.create(null);{keys}.forEach(__k=>{{__full[__k]=Object({mobx}.j)(this[__k])}});this._lastDiskSnap=__full}})(),'
            f'this.restartAutoBackupReaction(),'
            f'this.stopToStorageReaction=Object({mobx}.h)(()=>{{const __snap={{}};return {keys}.forEach(__k=>{{__snap[__k]=Object({mobx}.j)(this[__k])}}),__snap}},'
            f'__snap=>{{'
            f'if(__isSync){{'
            f'const __ips="object"==typeof window&&window.__IPS;'
            f'const __wasRec=!!__snap.isRecovered;'
            f'if(__ips&&__ips.beforeStoreWrite)try{{__ips.beforeStoreWrite({skey},__snap,this)}}catch(__e){{}}'
            f'const __uid=__curUid();'
            f'const __hasFn=!!(__ips&&"function"==typeof __ips.isSessionRecovered);'
            f'const __rec=__hasFn?!!__ips.isSessionRecovered():!!(this.isRecovered&&__uid&&(!this._recUid||this._recUid===__uid));'
            f'if(!__snap.isOpenSync||!__uid){{if(!__wasRec&&__snap.isRecovered)__snap.isRecovered=!1;this._recUid=""}}'
            f'else if(!__wasRec&&__snap.isRecovered&&!__snap.waitMergeId){{this._recUid=__uid;__markRec();if(!this.isRecovered)Object({mobx}.i)(()=>{{this.isRecovered=!0}})}}'
            f'else if(__snap.isRecovered&&!__snap.waitMergeId){{this._recUid=__uid;__markRec()}}'
            f'else if(!__snap.isRecovered&&!__snap.waitMergeId&&__rec){{__snap.isRecovered=!0;this._recUid=__uid;__markRec();if(!this.isRecovered)Object({mobx}.i)(()=>{{this.isRecovered=!0}})}}'
            f'else if(!__wasRec&&__snap.isRecovered){{__snap.isRecovered=!1}}}}'
            f'this.isRollbackFromStorage=!1,this._localWriting=(this._localWriting||0)+1,'
            f'Promise.resolve().then(()=>({st}.create(__snap))).then(__r=>{{'
            f'this._localWriting=Math.max(0,(this._localWriting||1)-1);'
            f'if(!(__r&&__r.error))this._lastDiskSnap=__snap;'
            f'Object({mobx}.i)(()=>{{this.syncTabTime=Date.now()}})}},()=>{{'
            f'this._localWriting=Math.max(0,(this._localWriting||1)-1)}})}},'
            f'{{equals:{mobx}.d.structural,delay:{delay},fireImmediately:__fire}})'
            f'}}finally{{'
            f'this._rollingBack=!1;'
            f'if(this._rollbackQueued){{const __qv=this._rollbackQueuedVis;this._rollbackQueued=!1;this._rollbackQueuedVis=!0;this.rollbackFromStorage(__qv)}}}}'
            f'}},await this.rollbackFromStorage(),'
            f'Object({mobx}.h)(()=>this.syncTabTime,__t=>{{__t&&{slave}.slave.sendMessage("tabs-sync",{skey})}},{{delay:60}}))}}'
        )

    sync_tabs_re = re.compile(
        r'const (?P<fn>\w+)=(?P<arg>\w+)=>\{const (?P<st>\w+)=(?P<stores>\w+)\[(?P=arg)\];'
        r'\(null==(?P=st)\?void 0:(?P=st)\._lockRollback\)\|\|(?P=st)\.rollbackFromStorage\(\)\}'
    )

    def _sync_tabs_repl(m):
        fn, arg, st, stores = m.group("fn"), m.group("arg"), m.group("st"), m.group("stores")
        return (
            f'const {fn}={arg}=>{{const {st}={stores}[{arg}];'
            f'if(!{st}||{st}._lockRollback||!{st}.firstSync)return;'
            f'const __us="store-sync"==={arg}?{stores}["store-user"]:null;'
            f'if(__us&&!__us._lockRollback&&__us.firstSync){{'
            f'Promise.resolve(__us.rollbackFromStorage(!1)).catch(()=>{{}}).then(()=>{{'
            f'!{st}._lockRollback&&{st}.firstSync&&{st}.rollbackFromStorage(!1)}});return}}'
            f'{st}.rollbackFromStorage(!1)}};'
            f'if("object"==typeof document&&"object"==typeof window&&!window.__INF_TABS_VIS_HOOKED){{'
            f'window.__INF_TABS_VIS_HOOKED=!0;'
            f'let __comp=!1,__lastIn=0,__wasHid="hidden"===document.visibilityState,__lastVis=0;'
            f'document.addEventListener("compositionstart",()=>{{__comp=!0}},!0);'
            f'document.addEventListener("compositionend",()=>{{__comp=!1,__lastIn=Date.now()}},!0);'
            f'document.addEventListener("input",()=>{{__lastIn=Date.now()}},!0);'
            f'const __isEd=()=>{{'
            f'if(__comp||Date.now()-__lastIn<1500)return!0;'
            f'let __el=document.activeElement;'
            f'while(__el&&__el.shadowRoot&&__el.shadowRoot.activeElement)__el=__el.shadowRoot.activeElement;'
            f'if(!__el)return!1;'
            f'if(__el.isContentEditable){{'
            f'if(__el.querySelector&&__el.querySelector(".uploading[data-picture]"))return!0;'
            f'const __sel=window.getSelection&&window.getSelection();'
            f'if(__sel&&!__sel.isCollapsed)return!0}}'
            f'return!1}};'
            f'const __syncVis=()=>{{'
            f'if("visible"!==document.visibilityState)return;'
            f'const __now=Date.now();if(__now-__lastVis<300)return;__lastVis=__now;'
            f'if(__isEd())return;'
            f'const __ks=Object.keys({stores});'
            f'const __run=__k=>{{'
            f'const __s={stores}[__k];'
            f'if(!__s||__s._lockRollback||!__s.firstSync)return Promise.resolve();'
            f'if(__s.master&&(__s.backuping||__s.downloading))return Promise.resolve();'
            f'if(__s._localWriting>0)return Promise.resolve();'
            f'return Promise.resolve(__s.rollbackFromStorage(!0)).catch(()=>{{}})}};'
            f'if(__ks.includes("store-user")){{'
            f'__run("store-user").then(()=>{{__ks.forEach(__k=>{{"store-user"!==__k&&__run(__k)}})}})'
            f'}}else{{__ks.forEach(__run)}}}};'
            f'document.addEventListener("visibilitychange",()=>{{'
            f'if("hidden"===document.visibilityState)__wasHid=!0;'
            f'else if("visible"===document.visibilityState&&__wasHid){{__wasHid=!1;__syncVis()}}}});'
            f'window.addEventListener("blur",()=>{{__wasHid=!0}});'
            f'window.addEventListener("focus",()=>{{if(__wasHid){{__wasHid=!1;__syncVis()}}}})'
            f'}}'
        )

    init_count = _sub_all(init_re, init_repl, exts=(".js",))
    send_count = _sub_all(send_re, send_repl, exts=(".js",))
    local_count = _sub_all(local_re, _local_repl, exts=(".js",))
    sync_tabs_count = _sub_all(sync_tabs_re, _sync_tabs_repl, exts=(".js",))

    if init_count != 7:
        raise SystemExit(f"ERROR: expected 7 slave.initServiceworker patches, found {init_count}")
    if send_count != 7:
        raise SystemExit(f"ERROR: expected 7 slave.sendMessage patches, found {send_count}")
    if local_count != 3:
        raise SystemExit(f"ERROR: expected 3 LocalSync.initSyncStore patches, found {local_count}")
    if sync_tabs_count != 3:
        raise SystemExit(f"ERROR: expected 3 syncTabsStore patches, found {sync_tabs_count}")
    print(f"  multi-tab sync: BroadcastChannel bridge ({init_count} slave chunks) + visibility fallback ({local_count} LocalSync chunks)")


def _build_boot_sync(sync_var, user_mod, stores_var, prom_mod, mobx_mod, modal_var):
    """Build reactive login/boot recovery watchdog for a web SyncStore chunk.

    Handles both cold-boot sessions (e.g. account+password registration) and
    post-boot logins (including logins >8s after page load or across two tabs).
    Never gives up permanently just because autoBackupPipe has pending keys
    while `!isRecovered`, coordinates cleanly with `window.__IPS` (null-safe),
    respects the first-sync merge modal (`waitMergeId`), and stays completely
    idle once recovered with existing cloud backups.
    """
    S, U, ST, PR, MX, MD = sync_var, user_mod, stores_var, prom_mod, mobx_mod, modal_var
    return (
        f'(()=>{{'
        f'const __us=()=>({U}.userStore);'
        f'let __bsUid="",__bsDoneUid="",__bsBusy=!1,__bsTimers=[],__bsPending=0,__bsWaves=0;'
        f'const __bsClear=()=>{{__bsTimers.forEach(t=>clearTimeout(t));__bsTimers=[];__bsPending=0}};'
        f'const __bsRun=async(fallback=!1)=>{{'
        f'if(__bsBusy)return;'
        f'const __u=__us();'
        f'const __uid=String((__u&&__u.userInfo&&__u.userInfo.uid)||"");'
        f'if(!(__u&&__u.isLogin&&__uid&&{S}.isOpenSync&&{S}.firstSync))return;'
        f'if(__bsDoneUid===__uid&&{S}.isRecovered&&{S}.autosSyncList.length)return;'
        f'if({S}.waitMergeId||({MD}.instance&&{MD}.instance.show))return;'
        f'__bsBusy=!0;'
        f'try{{'
        f'if(__u.userProfilePromise)try{{await __u.userProfilePromise}}catch(_){{}}'
        f'if(!(__u.isLogin&&{S}.isOpenSync&&{S}.firstSync))return;'
        f'if({S}.waitMergeId||({MD}.instance&&{MD}.instance.show))return;'
        f'if({S}.backuping||{S}.downloading)return;'
        f'const __ips="object"==typeof window&&window.__IPS;'
        f'if(!{S}.isRecovered&&__ips&&__ips.isSessionRecovered&&__ips.isSessionRecovered()){{'
        f'{S}.tiggerBackup()}}'
        f'if(!{S}.isRecovered&&__ips&&__ips.ensureRecovered){{'
        f'try{{await __ips.ensureRecovered({S})}}catch(_){{}}'
        f'if({S}.isRecovered&&{S}.autosSyncList.length){{__bsDoneUid=__uid;__bsClear();return}}'
        f'if({S}.waitMergeId||({MD}.instance&&{MD}.instance.show)||{S}.backuping||{S}.downloading)return}}'
        f'const __hasPipe=!!({S}.autoBackupPipe&&{S}.autoBackupPipe.websocketKeys&&{S}.autoBackupPipe.websocketKeys.length);'
        f'if({S}.isRecovered&&__hasPipe&&!fallback)return;'
        f'await {S}.getSyncList();'
        f'if({S}.autosSyncList.length){{'
        f'if(!{S}.isRecovered){S}.autoRunGetAutoLatest();'
        f'else{{__bsDoneUid=__uid;__bsClear()}}'
        f'return}}'
        f'if(!fallback&&0===__u.userInfo["auto-backup"]){{'
        f'if(!{S}.isRecovered){S}.autoRunGetAutoLatest();return}}'
        f'if(!{ST}.every(s=>s.firstSync))return;'
        f'if({S}.backuping||{S}.downloading)return;'
        f'if({S}.isRecovered&&__hasPipe&&!fallback)return;'
        f'const __ik="ips-init-lock:"+__uid;'
        f'const __il=localStorage.getItem(__ik),__lk=localStorage.getItem("lock-auto-backup"),__now=Date.now();'
        f'if((__il&&__now-Number(__il)<4e3)||(__lk&&__now-Number(__lk)<4e3))return;'
        f'localStorage.setItem(__ik,""+__now);localStorage.setItem("lock-auto-backup",""+__now);'
        f'try{{'
        f'await {S}.getSyncList();'
        f'if({S}.autosSyncList.length){{'
        f'if(!{S}.isRecovered){S}.autoRunGetAutoLatest();'
        f'else{{__bsDoneUid=__uid;__bsClear()}}'
        f'return}}'
        f'const __pts=({S}.autoBackupPipe&&{S}.autoBackupPipe.timestamp)||0;'
        f'const __d={{}};await {PR}.a.all({ST}.map(async s=>{{__d[s.backupFileKey]=await s.getBackupData()}}));'
        f'{S}.changeRecoveredStatus(!0);'
        f'if(__ips&&__ips.markSessionRecovered)try{{__ips.markSessionRecovered()}}catch(_){{}}'
        f'const __res=await {S}.autoBackup(Object({MX}.j)(__d),{ST}.map(s=>s.backupFileKey).join(","));'
        f'if(!__res||!__res.error){{'
        f'if(__pts){{if(__ips&&__ips.cleanupPipe)__ips.cleanupPipe({S},__pts,Object.keys(__d));else {S}.cleanupPipe(__pts)}}'
        f'__bsDoneUid=__uid;__bsClear()}}'
        f'}}finally{{localStorage.removeItem("lock-auto-backup");localStorage.removeItem(__ik)}}'
        f'}}catch(e){{console.log("[web-sync]",String(e))}}'
        f'finally{{__bsBusy=!1}}}};'
        f'const __bsSchedule=()=>{{'
        f'__bsClear();__bsWaves+=1;'
        f'[[1500,!1],[4800,!0],[8200,!0]].forEach(([__ms,__fb])=>{{'
        f'__bsPending+=1;'
        f'__bsTimers.push(setTimeout(()=>{{__bsPending=Math.max(0,__bsPending-1);__bsRun(__fb)}},__ms))}})}};'
        f'Object({MX}.c)(()=>{{'
        f'const __u=__us();'
        f'const __on=!!({S}.firstSync&&__u&&__u.isLogin&&{S}.isOpenSync);'
        f'const __uid=__on?String((__u.userInfo&&__u.userInfo.uid)||""):"";'
        f'const __rec=!!{S}.isRecovered;'
        f'const __cnt={S}.autosSyncList?{S}.autosSyncList.length:0;'
        f'const __wm=!!{S}.waitMergeId;'
        f'const __pk=({S}.autoBackupPipe&&{S}.autoBackupPipe.websocketKeys)?{S}.autoBackupPipe.websocketKeys.length:0;'
        f'if(!__on||!__uid){{__bsUid="";__bsDoneUid="";__bsWaves=0;__bsClear();return}}'
        f'if(__rec&&!__wm){{const __ips="object"==typeof window&&window.__IPS;if(__ips&&__ips.markSessionRecovered)try{{__ips.markSessionRecovered()}}catch(_){{}}}}'
        f'if(__wm){{__bsClear();return}}'
        f'if(__rec&&__cnt>0){{__bsUid=__uid;__bsDoneUid=__uid;__bsWaves=0;__bsClear();return}}'
        f'if(__uid!==__bsUid){{__bsUid=__uid;__bsWaves=0;__bsSchedule()}}'
        f'else if(!__rec&&__pk>0&&0===__bsPending&&__bsWaves<3){{__bsSchedule()}}'
        f'}});'
        f'}})();'
    )


def _patch_sites_features(level, chunk8):
    """Folder choice for added links + the secret garden (see patch_sites.py)."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import patch_sites as ps

    for path, fns in (
        (level, (ps.patch_site_store, ps.patch_sync_store, ps.patch_main_chunk, ps.patch_editicon)),
        (chunk8, (ps.patch_site_store, ps.patch_sync_store)),
    ):
        text = _read(path)
        for fn in fns:
            text = fn(text, os.path.basename(path))
        _write(path, text)
    counts = ps.patch_all_js(OUT)
    ps.expect_counts(counts, {
        "uploads": 2, "defaults": 2, "sync_defs": 2, "sync_calls": 2,
        "restart_backup": 3, "phone_row": 1, "login_placeholder": 2,
        "login_phone_branch": 2, "login_account_error": 2, "third_list": 3,
        "third_bind": 1, "recover_links": 3, "repair_card": 1,
    }, "web/")
    ps.install_helper(OUT)
    ps.add_script_tag(os.path.join(OUT, "index.html"),
                      '<script src="/newtab/newtab.fddd9784.js"></script>')
    print("  sites: folder field on add/edit forms, secret garden switch, icon upload tokens via the helper, sync base")
    print("  account: email-only login, LinuxDo placeholder, trimmed backup/repair UI")


def _file_hash8(path):
    """Deterministic 8-hex SHA-256 prefix of a built asset file."""
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()[:8]


def _tree_js_hash8(root):
    """Deterministic 8-hex SHA-256 prefix over every JS file under `root`."""
    h = hashlib.sha256()
    paths = sorted(
        _iter_files(root, (".js",)),
        key=lambda p: os.path.relpath(p, root).replace(os.sep, "/"),
    )
    for p in paths:
        rel = os.path.relpath(p, root).replace(os.sep, "/")
        h.update(rel.encode("utf-8"))
        h.update(b"\0")
        with open(p, "rb") as f:
            h.update(f.read())
        h.update(b"\0")
    return h.hexdigest()[:8]


def _version_assets():
    """Make every rebuild reach browsers at once, even within the same VERSION.

    The bundle file names are upstream content hashes and do not change when
    this script patches the files, while the backend lets browsers cache
    scripts for ten minutes. Putting `?v=<VERSION>-<8hex>` (computed from file
    content) on both the webpack chunk URL builders and every local script/CSS
    tag ensures warm-cache upgrades bust stale scripts immediately while
    staying byte-for-byte deterministic across identical rebuilds.
    """
    chunk_token = f"{VERSION}-{_tree_js_hash8(OUT)}"
    runtimes = 0
    for path in _iter_files(OUT, (".js",)):
        text = _read(path)
        new, n = re.subn(r'\+"\.js"\}\((\w)\)', r'+".js?v=%s"}(\1)' % chunk_token, text)
        if n:
            _write(path, new)
            runtimes += n
    if runtimes < 1 or '".js?v=%s"' % chunk_token not in _read(os.path.join(OUT, "newtab", "newtab.fddd9784.js")):
        raise SystemExit("ERROR: webpack chunk URL builder not found in the web runtime")

    tags = 0
    for html_path in _iter_files(OUT, (".html",)):
        text = _read(html_path)
        html_dir = os.path.dirname(html_path)

        def versioned(m):
            nonlocal tags
            url = m.group(2)
            if "?" in url or "//" in url:
                return m.group(0)
            target = os.path.join(OUT, url.lstrip("/")) if url.startswith("/") else os.path.join(html_dir, url)
            target = os.path.normpath(target)
            token = f"{VERSION}-{_file_hash8(target)}" if os.path.isfile(target) else VERSION
            tags += 1
            return m.group(1) + url + "?v=" + token + m.group(3)

        new = re.sub(r'(<script[^>]*\ssrc=")([^"]+\.js)(")', versioned, text)
        new = re.sub(r'(<link[^>]*\shref=")([^"]+\.css)(")', versioned, new)
        if new != text:
            _write(html_path, new)
    print(f"  release versioning: {runtimes} chunk URL builders (?v={chunk_token}), {tags} script/style tags (content-hashed)")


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

    # 4b. web error reporting: same no-op treatment as the extension build.
    collect = re.compile(
        r'const ([A-Za-z_$][\w$]*)=await [A-Za-z_$][\w$]*\.a\.post\('
        r'[A-Za-z_$][\w$]*\.y\+"/collect",[\s\S]*?\);'
        r'if\(0===\1\.code\)return\{data:\1\.data\};throw \1')
    n = _sub_all(collect, "return{data:{}}")
    print(f"  disabled web /v2/collect error reporting: {n} copies")
    if n == 0:
        raise SystemExit("ERROR: web /v2/collect caller not found")

    # 4c. Legacy email/SMS-code pages use a Secure captcha cookie; on a
    # plain-HTTP LAN origin the browser rejects it. Use the body token there.
    cookie = _replace_pairs([(
        'get supportCookie(){return!g&&"safari"!==this.runtimePlatform}',
        'get supportCookie(){if(g||"safari"===this.runtimePlatform)return!1;'
        'try{var u=new URL(location.origin);return"https:"===u.protocol||'
        r'/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)'
        '}catch(e){return!0}}',
    )], required=True)
    print(f"  auth: captcha cookie fallback on plain-HTTP LAN: {sum(cookie.values())}")
    if sum(cookie.values()) != 1:
        raise SystemExit("ERROR: web supportCookie getter not found")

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

    # 6a. restore cross-tab sync via BroadcastChannel + visibilitychange
    # fallback while keeping Service Worker precaching disabled.
    _patch_web_tabs_sync()

    # 6b. The web build resolves i18n through an async locale cache, but the
    # wallpaper-source array is evaluated together with its module before
    # initI18n() finishes (`var T=n(297)` precedes the bootstrap await), so
    # its names/descriptions freeze to raw keys. Re-resolve the entries in
    # place once the cache is populated. The extension is unaffected: it uses
    # the synchronous chrome.i18n path.
    l10n = _replace_pairs([(
        "window.__INFINITY__.wallpaper_sources=o,",
        "window.__INFINITY__.wallpaper_sources=o,"
        "window.__INFINITY__.wallpaper_sources.forEach(function(s){"
        "var n=window.i18n(s.name),d=window.i18n(s.desc);"
        "if(n)s.name=n;if(d)s.desc=d}),",
    )], required=True)
    print(f"  re-localized frozen wallpaper-source labels: {sum(l10n.values())}")

    # 6c. Same freeze, same module: the default search-engine literals call
    # i18n() before initI18n() fills the async cache, so the search-type tabs
    # render as html/photos/news/videos/map until a synced backup replaces
    # them. Re-resolve name/desc/types in place after initI18n and before the
    # level chunk builds SearchStore from these exports.
    engine_l10n = _replace_pairs([(
        "{color_list:i,wallpaper_sources:o}=await Promise.resolve().then(n.bind(null,297));",
        "{color_list:i,wallpaper_sources:o,defaultSearch:__ds,"
        "BAIDU_SEARCH:__baidu,GOOGLE_SEARCH:__google,BING_SEARCH:__bing,"
        "searchEngineList:__sel}"
        "=await Promise.resolve().then(n.bind(null,297));"
        "[__ds,__baidu,__google,__bing].concat(__sel||[]).forEach(function(e){"
        "if(!e)return;"
        "var n=window.i18n(e.name),d=window.i18n(e.desc);"
        "if(n)e.name=n;if(d)e.desc=d;"
        "(e.types||[]).forEach(function(t){"
        "if(t&&t.name){var n=window.i18n(t.name);if(n)t.name=n}"
        "})"
        "});",
    )], required=True)
    print(f"  re-localized frozen search-engine labels: {sum(engine_l10n.values())}")

    # 6d. The weather client appends "/weather/forecast" to the configured
    # weather base (which already ends in /weather), producing
    # /weather/weather/forecast. Add-city silently failed on that 404.
    weather_path = _sub_all(
        re.compile(r'([A-Za-z_$][\w$]*)\.A\+"/weather/forecast"'),
        r'\1.A+"/forecast"',
    )
    if not weather_path:
        raise SystemExit("ERROR: web weather forecast path not found")
    print(f"  weather: fixed duplicated /weather path in {weather_path} client copies")

    # 7. static index.html cleanup
    index = os.path.join(OUT, "index.html")
    htext = _read(index)
    htext = _drop_block(htext, '<div class="icp zh hide">', "</div>")
    htext = _drop_block(htext, '<div class="icp en hide">', "</div>")
    # Dead AI chat / QR-login portals: the features are removed/unsupported.
    htext = _drop_block(htext, '<infinito-portal-destination name="modal-chatai">', "</infinito-portal-destination>")
    htext = _drop_block(htext, '<infinito-portal-destination name="mobile-qrcode">', "</infinito-portal-destination>")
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

    # Fetched cloud icons are selected by clicking the tile. Upstream only
    # listens to the cropper's on-change event, so clicking a fetched icon
    # leaves bgType/imgType at their defaults and Add silently emits a color
    # icon. Remote icons need no crop; local uploads keep the cropper.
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
    n_cloud = text.count(cloud_old)
    if n_cloud:
        text = text.replace(cloud_old, cloud_new)
    edit_old = ('this._editImg=()=>{this.cropper.init(this.preViewImgUrl,this.bgColor),'
                'this.cropper.show()}')
    edit_new = ('this._editImg=()=>{if(!this.canDelete)return;'
                'this.cropper.init(this.preViewImgUrl,this.bgColor),this.cropper.show()}')
    n_edit = text.count(edit_old)
    if n_edit:
        text = text.replace(edit_old, edit_new)
    handle_re = re.compile(
        r'(this\.handleValue=async\(\)=>\{try\{await this\.saveImage\(\)\})'
        r'catch\(t\)\{return!!this\.localImagePreViewUrl&&\(t&&t\.message\?'
        r'([A-Za-z_$][\w$]*)\.message\.error\(t\.message\):'
        r'\2\.message\.error\(t\|\|"upload error"\),!1\)\}(return!0\})')
    text, n_handle = handle_re.subn(
        lambda m: ('%scatch(t){t&&t.message?%s.message.error(t.message):'
                   '%s.message.error(t||"upload error");return!1}%s'
                   % (m.group(1), m.group(2), m.group(2), m.group(3))), text)
    submit_re = re.compile(
        r'\}catch\(t\)\{if\(this\.subSpin=!1,!this\.localImagePreViewUrl\)return;'
        r'return void\(t&&t\.message\?([A-Za-z_$][\w$]*)\.message\.error\(t\.message\):'
        r'\1\.message\.error\(t\|\|"upload error"\)\)\}')
    text, n_submit = submit_re.subn(
        lambda m: ('}catch(t){this.subSpin=!1;return void(t&&t.message?%s.message.error(t.message):'
                   '%s.message.error(t||"upload error"))}' % (m.group(1), m.group(1))), text)
    print(f"  add icon: cloud select {n_cloud}, cropper guard {n_edit}, "
          f"handle errors {n_handle}, submit errors {n_submit}")

    # The user-share tab has local curated content, not community submissions.
    old_tab = 'text:Object(J.i18n)("share_by_user")'
    if text.count(old_tab) != 1:
        raise SystemExit("ERROR: user-share tab label not found")
    text = text.replace(old_tab, 'text:Object(J.i18n)("local_picks")', 1)
    print("  add panel: renamed user-share tab to local picks")

    # Retired UI: the AI chat is gone, so its "hide top AI icon" switch is
    # meaningless; remove it. The forgot-password flow is undecided, so hide
    # only the login entry and keep toFindPassword()/the page/API intact.
    setting = ',{key:"hideInfinityAI",label:Object(J.i18n)("hideInfinityAI"),type:"switch"}'
    if text.count(setting) != 1:
        raise SystemExit(f"ERROR: expected 1 hideInfinityAI setting, found {text.count(setting)}")
    text = text.replace(setting, "")
    forget = re.compile(
        r'\s*<p @click="\$\{this\.toFindPassword\}">\$\{Object\(J\.i18n\)\("forget_password"\)\}</p>')
    text, m = forget.subn("", text)
    if m != 2:
        raise SystemExit(f"ERROR: expected 2 forgot-password links, found {m}")
    print("  hid: hideInfinityAI setting and forgot-password login entry")

    # Persisted/remote search-engine objects may still carry raw i18n keys
    # (backups written before the init-order fix, or by the web build with a
    # cold locale cache). Re-localize names when a store is merged.
    transform_old = ('transformSearchI18n(t){const e=Object.create(null);this.list.forEach(t=>{e[t.uuid]=t});'
                     'const i=t=>e[t.uuid]?Object.assign(Object.assign({},t),e[t.uuid]):t;'
                     'return{custom:t.custom,addList:t.addList,current:i(t.current),all:t.all.map(t=>i(t))}}')
    transform_new = ('transformSearchI18n(t){const e=Object.create(null);this.list.forEach(t=>{e[t.uuid]=t});'
                     'const i=t=>e[t.uuid]?Object.assign(Object.assign({},t),e[t.uuid]):t;'
                     'const C=function(u){if(typeof u!=="string"||!u)return u;'
                     'try{var x=new URL(u,location.origin);if(x.protocol!=="http:"&&x.protocol!=="https:")return u;'
                     '["isource","iname","src","euid","utm_source","utm_medium","utm_campaign","utm_term","utm_content","spm","from_source"].forEach(function(k){x.searchParams.delete(k)});'
                     'var h=x.hostname.toLowerCase().replace(/^www\\./,"");'
                     'if(h==="homepage."+("in"+"ftab.com")||h===("in"+"ftab.com")||h===("infinity"+"tab.com")||h===("infinity"+"newtab.com")||h==="m."+("in"+"ftab.com")||h==="hello."+("wet"+"ab.link"))return"about:blank";'
                     'if(h==="s.click."+"taobao.com"||h==="ai."+"taobao.com")return"https://www.taobao.com/";'
                     'if(h==="click.union."+"vip.com")return"https://www.vip.com/";'
                     'if(h==="sovrn."+"co"||h==="c."+"duomai.com"||h==="redirect."+"viglink.com"||h==="union."+"dangdang.com")return"about:blank";'
                     'x.searchParams.sort();return x.toString()}catch(e){return u}};'
                     'const L=t=>{if(!t)return t;const e=Object.assign({},t),'
                     'f=typeof window.i18n==="function"?window.i18n:function(x){return x},'
                     'n=f(e.name),d=f(e.desc);if(n)e.name=n;if(d)e.desc=d;'
                     'if("string"==typeof e.target)e.target=C(e.target);'
                     'if(Array.isArray(e.types))e.types=e.types.map(function(t){'
                     'if(!t||"object"!=typeof t)return t;const e=Object.assign({},t),n=f(e.name);'
                     'if(n)e.name=n;if("string"==typeof e.url)e.url=C(e.url);'
                     'if("string"==typeof e.target)e.target=C(e.target);return e});return e};'
                     'const A=t=>Array.isArray(t)?t.map(L):t;'
                     'return{custom:A(t.custom),addList:A(t.addList),current:L(i(t.current)),all:t.all.map(t=>L(i(t)))}}')
    if text.count(transform_old) != 1:
        raise SystemExit("ERROR: transformSearchI18n anchor not found")
    text = text.replace(transform_old, transform_new, 1)
    print("  search store: re-localize persisted/backup engine labels")

    # The sync chunk carries a duplicate SearchStore; imported backups are
    # merged through that instance, so clean its search-engine URLs too.
    transform_old8 = ('transformSearchI18n(e){const t=Object.create(null);this.list.forEach(e=>{t[e.uuid]=e});'
                      'const i=e=>t[e.uuid]?Object.assign(Object.assign({},e),t[e.uuid]):e;'
                      'return{custom:e.custom,addList:e.addList,current:i(e.current),all:e.all.map(e=>i(e))}}')
    transform_new8 = (
        'transformSearchI18n(e){const t=Object.create(null);this.list.forEach(e=>{t[e.uuid]=e});'
        'const i=e=>t[e.uuid]?Object.assign(Object.assign({},e),t[e.uuid]):e;'
        'const C=function(u){if(typeof u!=="string"||!u)return u;'
        'try{var x=new URL(u,location.origin);if(x.protocol!=="http:"&&x.protocol!=="https:")return u;'
        '["isource","iname","src","euid","utm_source","utm_medium","utm_campaign","utm_term","utm_content","spm","from_source"].forEach(function(k){x.searchParams.delete(k)});'
        'var h=x.hostname.toLowerCase().replace(/^www\\./,"");'
        'if(h==="homepage."+("in"+"ftab.com")||h===("in"+"ftab.com")||h===("infinity"+"tab.com")||h===("infinity"+"newtab.com")||h==="m."+("in"+"ftab.com")||h==="hello."+("wet"+"ab.link"))return"about:blank";'
        'if(h==="s.click."+"taobao.com"||h==="ai."+"taobao.com")return"https://www.taobao.com/";'
        'if(h==="click.union."+"vip.com")return"https://www.vip.com/";'
        'if(h==="sovrn."+"co"||h==="c."+"duomai.com"||h==="redirect."+"viglink.com"||h==="union."+"dangdang.com")return"about:blank";'
        'x.searchParams.sort();return x.toString()}catch(e){return u}};'
        'const L=e=>{if(!e)return e;const t=Object.assign({},e),'
        'f=typeof window.i18n==="function"?window.i18n:function(x){return x},'
        'n=f(t.name),d=f(t.desc);if(n)t.name=n;if(d)t.desc=d;'
        'if("string"==typeof t.target)t.target=C(t.target);'
        'if(Array.isArray(t.types))t.types=t.types.map(function(e){'
        'if(!e||"object"!=typeof e)return e;const t=Object.assign({},e),n=f(t.name);'
        'if(n)t.name=n;if("string"==typeof t.url)t.url=C(t.url);'
        'if("string"==typeof t.target)t.target=C(t.target);return t});return t};'
        'const A=e=>Array.isArray(e)?e.map(L):e;'
        'return{custom:A(e.custom),addList:A(e.addList),current:L(i(e.current)),all:e.all.map(e=>L(i(e)))}}')
    counts8 = _replace_pairs([(transform_old8, transform_new8)], required=True)
    if sum(counts8.values()) != 1:
        raise SystemExit("ERROR: chunk-8 SearchStore transform not found")
    print("  search store (sync chunk): normalize persisted engine URLs")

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

    # Imported/synced backups can carry official Infinity targets, affiliate
    # URLs and official CDN icon URLs. Normalize them on merge (shared helper
    # with the extension patch) so private deployments stop contacting those
    # hosts after a backup import.
    merge_anchor = "mergeRemote(t,e){if(!t.sites)return;const i=Object(h.getCurrentWeather)()"
    if text.count(merge_anchor) != 1:
        raise SystemExit("ERROR: mergeRemote anchor not found")
    with open(LEGACY_NORMALIZER, "r", encoding="utf-8") as f:
        norm_js = f.read().strip()
    text = text.replace(
        "mergeRemote(t,e){if(!t.sites)return;",
        "mergeRemote(t,e){if(!t.sites)return;" + norm_js +
        "__normalizeLegacySites(t.sites,location.origin);",
        1,
    )
    print("  imported data: normalize legacy site targets/icons")

    # Reactive recovery watchdog for both restored sessions (account+password
    # registration page) and post-boot logins (including multi-tab logins after
    # 8s). Does not give up permanently when autoBackupPipe has pending keys
    # while `!isRecovered`, and stays idle once recovered with cloud backups.
    sync_init = ('C.initSyncStore(I.i,["autoBackupPipe","syncId","lastSyncTime","isOpenSync",'
                 '"isRecovered","recoverErrorTimes","prerender","waitMergeData","waitMergeId",'
                 '"manualSyncList","autosSyncList"],void 0,50);')
    if sync_init not in text:
        raise SystemExit("ERROR: sync store init not found")
    boot = _build_boot_sync("C", "g", "j", "n", "r", "w")
    text = text.replace(sync_init, sync_init + boot, 1)
    _write(level, text)

    # The same store also ships in the shared chunk used by the entry points;
    # patch both copies so whichever module instance runs gets the watchdog.
    chunk8 = os.path.join(OUT, "8.6775e1caae6eb929589a.js")
    t8 = _read(chunk8)
    sync8 = ('E.initSyncStore(S.i,["autoBackupPipe","syncId","lastSyncTime","isOpenSync",'
             '"isRecovered","recoverErrorTimes","prerender","waitMergeData","waitMergeId",'
             '"manualSyncList","autosSyncList"],void 0,50);')
    if sync8 not in t8:
        raise SystemExit("ERROR: sync store init not found in chunk 8")
    boot8 = _build_boot_sync("E", "g", "R", "s", "a", "v")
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

    # 11c. stored icon URLs are CSS background-images; suppress Referer so
    # hotlink-protected legacy icon hosts do not 403 the web page.
    _patch_icon_referrer()

    # 11d. persisted/default search labels: localize at render time too.
    _patch_search_labels()

    # 11e. install-extension modal downloads our private zip; only Chrome.
    _patch_setting_home_links()

    # 11f. internal app names restored from raw-key backups.
    _patch_internal_site_names()

    # 11g. folder field on the add/edit link forms and the secret garden
    # switch (helper: web-src/private-sites.js; shared with the extension).
    _patch_sites_features(level, chunk8)

    # 11h. version every script URL (must run after all page/bundle edits)
    _version_assets()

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
