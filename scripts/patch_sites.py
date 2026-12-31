"""Client patches shared by patch.py (extension) and patch-web.py (web).

Two features are added to the minified upstream bundles:

  * a folder field on the add-link and edit-link forms, and
  * the "secret garden": a folder that a switch under Settings -> View hides
    and shows again in place.

Two fixes ride along because they touch the same bundles: the request for
an icon upload token goes through the helper, which decides how the client
identifies itself (patch_upload_token), and a synced client tells the
server which backup it already has (patch_sync_base). The notes panel is
handed to the helper as well, which takes pictures that are pasted into a
note or dropped on the panel (patch_main_chunk).

The behaviour lives in scripts/web-src/private-sites.js (window.__IPS /
self.__IPS). This module only inserts small call sites into the bundles.
Every edit is anchored on upstream text and asserts how many times the
anchor occurs, so an upstream change fails the build instead of silently
dropping a hook. Each inserted call is null-safe: a page that does not load
the helper behaves exactly as before.

The site store ships in two chunks per build (14.js + 7.js in the
extension, level.*.js + 8.*.js on the web) with different minified names;
whichever chunk registers first is the live one, so both are patched with
name-agnostic patterns.
"""
import json
import os
import re
import shutil

HELPER_NAME = "private-sites.js"
HELPER_SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web-src", HELPER_NAME)
SCRIPT_TAG = '<script src="/%s"></script>' % HELPER_NAME


def _read(path):
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        return f.read()


def _write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def _replace(text, old, new, what, expected=1):
    n = text.count(old)
    if n != expected:
        raise SystemExit("ERROR: %s: expected %d occurrence(s), found %d" % (what, expected, n))
    return text.replace(old, new)


def _sub(text, pattern, repl, what, expected=1):
    new, n = re.subn(pattern, repl, text)
    if n != expected:
        raise SystemExit("ERROR: %s: expected %d match(es), found %d" % (what, expected, n))
    return new


# ---------------------------------------------------------------- site store
def patch_site_store(text, label, asset_base=""):
    """Persist/back up the hidden garden, keep it out of the upstream merge
    and folder-collapse rules, and let submitSite honour a folder choice.

    `asset_base` is the backend origin baked into the extension build (empty
    for the web build, which is same-origin): the helper uses it to repair
    root-relative /favicon and /legacy-icon paths already saved in local data.
    """
    w = lambda what: "%s: site store %s" % (label, what)

    # A second persisted, observable key next to `sites`.
    text = _replace(text, "this.sites=[],this.editingId=null,",
                    "this.sites=[],this.secretGarden=null,this.editingId=null,", w("constructor"))
    text = _sub(text, r'(\w+)\(\[(\w+)\.g\],(\w+)\.prototype,"sites",void 0\),',
                r'\g<0>\1([\2.g],\3.prototype,"secretGarden",void 0),', w("observable decorator"))
    text = _replace(text, '["sites","redirectVersion","updatedIconVersion"]',
                    '["sites","secretGarden","redirectVersion","updatedIconVersion"]', w("storage keys"))
    # Back the key up with the sites, and hand the stores to the helper.
    text = _sub(
        text,
        r'(\w+)\.initAutoBackup\("site",\["sites"\]\),Object\((\w+)\.h\)\(\(\)=>\[(\w+)\.b\.setting\.layout\.col,',
        r'\1.initAutoBackup("site",["sites","secretGarden"]),'
        r'window.__IPS&&window.__IPS.attach({siteStore:\1,settingStore:\3.b,mobx:\2,assetBase:%s}),'
        r'Object(\2.h)(()=>[\3.b.setting.layout.col,' % json.dumps(asset_base),
        w("backup keys / attach"))

    # mergeRemote: lift the garden out of both sides before the upstream
    # merge and put it back afterwards (see private-sites.js).
    text = _sub(
        text,
        r'(const (\w+)=Object\(\w+\.getCurrentWeather\)\(\);'
        r'if\((\w+)\)this\.setWeatherIcon\((\w+)\.sites,\2\),this\.sites=\4\.sites;'
        r'else\{const\{col:\w+,row:\w+\}=\w+\.b\.setting\.layout,\w+=\w+\*\w+,'
        r'\{result:(\w+)\}=this\.mergeSiteArray\(Object\(\w+\.j\)\(this\.sites\),\4\.sites,\w+\);'
        r'this\.setWeatherIcon\(\5,\2\),this\.sites=\5\})'
        r'(this\.sites\.length\?)',
        r'const __ipG=window.__IPS&&window.__IPS.beforeMerge(this,\4,\3);'
        r'\1window.__IPS&&window.__IPS.afterMerge(this,__ipG);\6',
        w("mergeRemote"))

    # A folder left with one link dissolves; the garden must not.
    text = _sub(
        text,
        r'destroyFolder\((\w+)\)\{const\[(\w+),(\w+)\]=\1,(\w+)=this\.sites\[\2\]\[\3\]\.children;',
        r'\g<0>if(window.__IPS&&window.__IPS.isGarden(this.sites[\2][\3]))return;',
        w("destroyFolder"))

    # submitSite: the forms attach the chosen folder to the value.
    text = _sub(text, r'async submitSite\((\w+)\)\{if\(',
                r'async submitSite(\1){const __ipF=window.__IPS?window.__IPS.takeFolder(\1):void 0;if(',
                w("submitSite entry"))
    text = _sub(
        text,
        r'\}\}\)\}else\{const (\w+)=Object\.assign\(\{uuid:(\w+)\.a\.randomId\("site-"\)',
        r'}});window.__IPS&&window.__IPS.afterEdit(this,this.editingId,__ipF)}'
        r'else{const \1=Object.assign({uuid:\2.a.randomId("site-")',
        w("submitSite edit branch"))
    text = _sub(
        text,
        r',(\w+)=(\w+)\.addSite\((\w+),this\.currentPageIndex\);',
        r',\1=window.__IPS&&__ipF?window.__IPS.addToFolder(this,\3,__ipF,this.currentPageIndex)'
        r':\2.addSite(\3,this.currentPageIndex);',
        w("submitSite add branch"))
    return text


# ---------------------------------------------------------------- sync store
def patch_sync_store(text, label):
    """Hand the sync store to the helper, wire per-store watermarks, offline
    conflict protection, selective pipe cleanup, and keep the cloud's garden
    when the first-sync prompt is answered with "keep my local data".

    The sync store lives in the same two chunks as the site store.
    """
    w = lambda what: "%s: sync store %s" % (label, what)
    # The array of stores the sync store backs up (site, setting, note, ...),
    # and the mobx module namespace used inside SyncStore.
    found = re.findall(r'getAllBackupData=async\(\)=>\{const \w+=\{\};return await \w+\.a\.all\((\w+)\.map\(', text)
    if len(found) != 1:
        raise SystemExit("ERROR: %s: expected 1 match, found %d" % (w("store list"), len(found)))
    mobx_found = re.findall(r'Object\((\w+)\.i\)\(\(\)=>\{this\.autosSyncList=\w+\.auto,this\.manualSyncList=\w+\.manual\}\)', text)
    if len(mobx_found) != 1:
        raise SystemExit("ERROR: %s: expected 1 match, found %d" % (w("mobx"), len(mobx_found)))
    api_found = re.findall(r'await (\w+\.\w+)\.getSyncList\(\)', text)
    if len(api_found) != 1:
        raise SystemExit("ERROR: %s: expected 1 match, found %d" % (w("syncApi"), len(api_found)))
    text = _sub(
        text,
        r'(\w+)\.initSyncStore\(\w+\.\w,\["autoBackupPipe","syncId","lastSyncTime","isOpenSync","isRecovered",'
        r'"recoverErrorTimes","prerender","waitMergeData","waitMergeId","manualSyncList","autosSyncList"\],'
        r'void 0,50\);(?=.{0,400}?\b(\w+)\.userStore\b)',
        r'\g<0>window.__IPS&&window.__IPS.attachSync(\1,()=>\2.userStore,%s,%s,%s);' % (found[0], mobx_found[0], api_found[0]),
        w("attach"))
    # /v2/sync/list: pass missing + store_revs through to the helper.
    text = _sub(
        text,
        r'Object\((\w+)\.i\)\(\(\)=>\{this\.autosSyncList=(\w+)\.auto,this\.manualSyncList=\2\.manual\}\)\}'
        r'async getDetail\(',
        r'Object(\1.i)(()=>{this.autosSyncList=\2.auto,this.manualSyncList=\2.manual}),'
        r'window.__IPS&&(window.__IPS.onSyncList?window.__IPS.onSyncList(\2):window.__IPS.cloudMissing(\2.missing))}async getDetail(',
        w("list"))
    # Decouple NoteStore `checkedId` from auto-backup change detection while
    # preserving `checkedId` in local storage and backup payloads.
    text = _sub(
        text,
        r'(\w+)\.initSyncStore\((\w+\.\w),\["list","checkedId"\],\{\}\),\1\.initAutoBackup\("note",\["list","checkedId"\]\)',
        r'\1.convertBackupEquals=function(__v){return __v&&"object"==typeof __v?{list:__v.list}:__v},'
        r'\1.initSyncStore(\2,["list","checkedId"],{}),\1.initAutoBackup("note",["list","checkedId"])',
        w("note convertBackupEquals"))
    # NoteStore.setTop / cancelSetTop: advance updatetime so pinning participates in 3-way merge.
    text = _sub(
        text,
        r'setTop\((\w+)\)\{const (\w+)=this\.list\.findIndex\(\2=>\2\.id===\1\);'
        r'if\(-1!==\2\)\{const\[\1\]=this\.list\.splice\(\2,1\);\1\.sticky=!0,this\.list\.unshift\(\1\)\}\}',
        r'setTop(\1){const \2=this.list.findIndex(\2=>\2.id===\1);'
        r'if(-1!==\2){const[\1]=this.list.splice(\2,1);\1.sticky=!0,'
        r'\1.updatetime=Math.max(Date.now(),(Number(\1.updatetime)||0)+1),this.list.unshift(\1)}}',
        w("note setTop"))
    text = _sub(
        text,
        r'cancelSetTop\((\w+)\)\{const (\w+)=this\.list\.findIndex\(\2=>\2\.id===\1\);'
        r'if\(-1!==\2\)\{const\[\1\]=this\.list\.splice\(\2,1\);\1\.sticky=!1,this\.list\.unshift\(\1\)\}\}',
        r'cancelSetTop(\1){const \2=this.list.findIndex(\2=>\2.id===\1);'
        r'if(-1!==\2){const[\1]=this.list.splice(\2,1);\1.sticky=!1,'
        r'\1.updatetime=Math.max(Date.now(),(Number(\1.updatetime)||0)+1),this.list.unshift(\1)}}',
        w("note cancelSetTop"))
    # NoteStore.updateId / updateNote: snapshot in-flight image draft on switch,
    # and sanitize uploading blob: placeholders before persisting content.
    text = _sub(
        text,
        r'updateId\((\w+)\)\{this\.checkedId=\1\}',
        r'updateId(\1){window.__IPS&&window.__IPS.beforeNoteSwitch&&window.__IPS.beforeNoteSwitch(this,\1),this.checkedId=\1}',
        w("note updateId"))
    text = _sub(
        text,
        r'async updateNote\((\w+)\)\{const (\w+)=await (\w+)\.a\.getTimestamp\(\);',
        r'async updateNote(\1){\1&&"string"==typeof \1.content&&window.__IPS&&window.__IPS.sanitizeNoteContent&&'
        r'(\1=Object.assign({},\1,{content:window.__IPS.sanitizeNoteContent(\1.content)}));'
        r'const \2=await \3.a.getTimestamp();',
        w("note updateNote"))
    # getAutoLatest: check per-store watermarks so a partial upload never skips
    # untouched remote stores, handle empty-cloud init cleanly, and always release lock-auto-recover.
    text = _sub(
        text,
        r'this\.getAutoLatest=async\((\w+)="all"\)=>\{'
        r'const (\w+)=localStorage\.getItem\("lock-auto-recover"\);'
        r'if\(\2&&Date\.now\(\)-Number\(\2\)<3e3\)return;'
        r'if\(localStorage\.setItem\("lock-auto-recover",""\+Date\.now\(\)\),await this\.getSyncList\(\),0===this\.autosSyncList\.length\)\{'
        r'const \1=(\w+)\.userStore\.userInfo\["backup-version-v2"\];'
        r'if\(\3\.userStore\.userInfo\["auto-backup"\]&&!\1\)\{'
        r'const \1=\3\.userStore\.userInfo\.email\?"basic":"pro";'
        r'await this\.getV1RemoteData\(\1\)\}else this\.tiggerBackup\(\);return\}'
        r'const (\w+)=this\.autosSyncList\[0\];'
        r'if\(\(null==\4\?void 0:\4\.id\)===this\.syncId\|\|this\.waitMergeId===\(null==\4\?void 0:\4\.id\)\)return;'
        r'const (\w+)=localStorage\.getItem\("pre-sync-id"\);'
        r'\5&&\(null==\4\?void 0:\4\.id\)===\5\|\|\(await this\.getDetail\(\4\.id,"auto",\1,!1,!0\),localStorage\.removeItem\("lock-auto-recover"\)\)\}',
        r'this.getAutoLatest=async(\1="all")=>{'
        r'const \2=localStorage.getItem("lock-auto-recover");'
        r'if(\2&&Date.now()-Number(\2)<3e3)return;'
        r'localStorage.setItem("lock-auto-recover",""+Date.now());'
        r'try{'
        r'if(await this.getSyncList(),0===this.autosSyncList.length){'
        r'const \1=\3.userStore.userInfo["backup-version-v2"];'
        r'if(\3.userStore.userInfo["auto-backup"]&&!\1){'
        r'const \1=\3.userStore.userInfo.email?"basic":"pro";'
        r'await this.getV1RemoteData(\1)}else if(window.__IPS&&window.__IPS.onEmptyCloud){await window.__IPS.onEmptyCloud(this)}else this.tiggerBackup();return}'
        r'const \4=this.autosSyncList[0];'
        r'if(window.__IPS&&window.__IPS.pullAutoLatest){await window.__IPS.pullAutoLatest(this,\4,\1);return}'
        r'if((null==\4?void 0:\4.id)===this.syncId||this.waitMergeId===(null==\4?void 0:\4.id))return;'
        r'const \5=localStorage.getItem("pre-sync-id");'
        r'\5&&(null==\4?void 0:\4.id)===\5||await this.getDetail(\4.id,"auto",\1,!1,!0)'
        r'}finally{localStorage.removeItem("lock-auto-recover")}}',
        w("getAutoLatest"))
    # changeRecoveredStatus: record per-uid session recovery stamp and never allow
    # a lagging tab/reaction to flip isRecovered back to false while recovered.
    text = _sub(
        text,
        r'changeRecoveredStatus\((\w+)\)\{this\.isRecovered=\1\}',
        r'changeRecoveredStatus(\1){if(!\1&&window.__IPS&&window.__IPS.isSessionRecovered&&window.__IPS.isSessionRecovered())return;'
        r'this.isRecovered=\1,window.__IPS&&window.__IPS.onRecoveredChange&&window.__IPS.onRecoveredChange(this,\1)}',
        w("changeRecoveredStatus"))
    # autoBackup: support expected_revs 4009 conflict reconciliation + bounded retry,
    # advance local storeRevs ONLY for uploaded stores, and schedule stale pulls.
    text = _sub(
        text,
        r'async autoBackup\((\w+),(\w+)=""\)\{const (\w+)=await this\.toSync\(!0,\1,\2\);'
        r'return \3\.error\|\|Object\((\w+)\.i\)\(\(\)=>\{this\.autosSyncList=\3\.data\}\),\3\}',
        r'async autoBackup(\1,\2=""){if(window.__IPS&&window.__IPS.runAutoBackup)'
        r'return window.__IPS.runAutoBackup(this,\1,\2,__d=>{Object(\4.i)(()=>{this.autosSyncList=__d})});'
        r'const \3=await this.toSync(!0,\1,\2);'
        r'return \3.error||(Object(\4.i)(()=>{this.autosSyncList=\3.data}),'
        r'window.__IPS&&window.__IPS.onAutoBackupDone&&window.__IPS.onAutoBackupDone(this,Object.keys(\1||{}),\3,\1)),\3}',
        w("autoBackup"))
    # toSync: accept explicit per-call expectedRevs captured before upload starts.
    text = _sub(
        text,
        r'async toSync\((\w+)=!1,(\w+)=\{\},(\w+)=""\)\{var (\w+),(\w+);let (\w+);'
        r'if\(this\.master=!0,\1\)this\.isBackup=!0,this\.backuping=!0,\6=await (\w+\.\w+)\.autoBackup\(\2,\3\);',
        r'async toSync(\1=!1,\2={},\3="",__ipE){var \4,\5;let \6;'
        r'if(this.master=!0,\1)this.isBackup=!0,this.backuping=!0,\6=await \7.autoBackup(\2,\3,__ipE);',
        w("toSync"))
    # getDetail: record local storeRevs + sync base for downloaded stores on auto sync.
    text = _sub(
        text,
        r'(\w+)\?(\w+)\?null==(\w+)\|\|\3\.error\(i18n\("sync_fail"\)\):'
        r'this\.downloadEnd\(\1\.message\|\|"download error"\):'
        r'\(await this\.useRemote\((\w+),\2\),this\.downloadEnd\(null,(\w+)\),this\.tiggerBackup\(\)\)',
        r'\1?\2?null==\3||\3.error(i18n("sync_fail")):'
        r'this.downloadEnd(\1.message||"download error"):'
        r'(await this.useRemote(\4,\2),'
        r'!\2&&!this.waitMergeId&&window.__IPS&&window.__IPS.onDownloadApplied&&window.__IPS.onDownloadApplied(this,Object.keys(\4||{}),\5,\4),'
        r'this.downloadEnd(null,\5),this.tiggerBackup())',
        w("getDetail"))
    # showModalAndCheckType: record local storeRevs + sync base once first-sync choice finishes.
    text = _sub(
        text,
        r'this\.downloadEnd\(null,this\.waitMergeId\),this\.tiggerBackup\(\),'
        r'Object\((\w+)\.i\)\(\(\)=>\{this\.waitMergeData=null,this\.waitMergeId=null\}\)',
        r'window.__IPS&&window.__IPS.onDownloadApplied&&window.__IPS.onDownloadApplied(this,Object.keys(this.waitMergeData||{}),this.waitMergeId,this.waitMergeData,this.mergeType),'
        r'this.downloadEnd(null,this.waitMergeId),this.tiggerBackup(),'
        r'Object(\1.i)(()=>{this.waitMergeData=null,this.waitMergeId=null})',
        w("first sync modal done"))
    # useRemote (recovered auto pull): protect dirty local stores and merge notes non-destructively.
    text = _sub(
        text,
        r'else if\(this\.isRecovered\)await (\w+)\.a\.all\((\w+)\.map\(async (\w+)=>\{'
        r'if\(null==(\w+)\?void 0:\4\[\3\.backupFileKey\]\)'
        r'if\((\w+)\)try\{await \3\.mergeRemote\(\4\[\3\.backupFileKey\],!0\)\}catch\(\w+\)\{\}'
        r'else\{\3\.stopAutoBackupReaction\(\);try\{await \3\.mergeRemote\(\4\[\3\.backupFileKey\],!0\)\}catch\(\w+\)\{\}\3\.restartAutoBackupReaction\(\)\}'
        r'\}\)\),(\w+)\(null\)',
        r'else if(this.isRecovered)await \1.a.all(\2.map(async \3=>{'
        r'if(null==\4?void 0:\4[\3.backupFileKey])'
        r'if(\5)try{await \3.mergeRemote(\4[\3.backupFileKey],!0)}catch(e){}'
        r'else if(window.__IPS&&window.__IPS.applyRemoteStore)await window.__IPS.applyRemoteStore(this,\3,\4[\3.backupFileKey]);'
        r'else{\3.stopAutoBackupReaction();try{await \3.mergeRemote(\4[\3.backupFileKey],!0)}catch(e){}\3.restartAutoBackupReaction()}'
        r'})),\6(null)',
        w("useRemote recovered"))
    # pushAutoBackupPipe + cleanupPipe: track per-key push timestamps and only clear uploaded keys.
    text = _sub(
        text,
        r'pushAutoBackupPipe\((\w+)\)\{(\w+)\.userStore\.isLogin&&this\.isOpenSync&&\('
        r'Object\.keys\(\1\)\.forEach\((\w+)=>\{'
        r'this\.autoBackupPipe\.data\[\3\]=\1\[\3\],'
        r'this\.autoBackupPipe\.websocketKeys\.includes\(\3\)\|\|this\.autoBackupPipe\.websocketKeys\.push\(\3\)\}\),'
        r'this\.autoBackupPipe\.timestamp=Date\.now\(\)\)\}',
        r'pushAutoBackupPipe(\1){\2.userStore.isLogin&&this.isOpenSync&&('
        r'Object.keys(\1).forEach(\3=>{'
        r'this.autoBackupPipe.data[\3]=\1[\3],'
        r'this.autoBackupPipe.websocketKeys.includes(\3)||this.autoBackupPipe.websocketKeys.push(\3)}),'
        r'this.autoBackupPipe.timestamp=Date.now(),'
        r'window.__IPS&&window.__IPS.recordPipePush&&window.__IPS.recordPipePush(this,\1))}',
        w("pushAutoBackupPipe"))
    text = _sub(
        text,
        r'const\{error:(\w+)\}=await (\w+)\.autoBackup\(Object\((\w+)\.j\)\((\w+)\),(\w+)\.join\(","\)\);'
        r'if\(\1\)return;\2\.cleanupPipe\((\w+)\),localStorage\.removeItem\("lock-auto-backup"\)',
        r'const{error:\1}=await \2.autoBackup(Object(\3.j)(\4),\5.join(","));'
        r'if(\1){localStorage.removeItem("lock-auto-backup");return}'
        r'(window.__IPS&&window.__IPS.cleanupPipe?window.__IPS.cleanupPipe(\2,\6,Object.keys(\4)):\2.cleanupPipe(\6)),'
        r'localStorage.removeItem("lock-auto-backup")',
        w("cleanupPipe"))
    # Logout / sync off: clear persisted per-uid watermarks alongside pre-sync-id.
    text = _sub(
        text,
        r'localStorage\.removeItem\("pre-sync-id"\)',
        r'(localStorage.removeItem("pre-sync-id"),window.__IPS&&window.__IPS.clearStoreRevs&&window.__IPS.clearStoreRevs())',
        w("clear storeRevs"))
    text = _sub(
        text,
        r'if\((\w+)&&\1\[(\w+)\.backupFileKey\]\)if\(1===(\w+)\)\2\.restartAutoBackupReaction\(!0\);'
        r'else if\(2===\3\)',
        r'if(\1&&\1[\2.backupFileKey])if(1===\3)'
        r'window.__IPS&&window.__IPS.adoptGarden(\2,\1[\2.backupFileKey]),\2.restartAutoBackupReaction(!0);'
        r'else if(2===\3)',
        w("first sync, keep local"))
    text = patch_weather_store(text, label)
    return text


# ---------------------------------------------------------------- weather store
def patch_weather_store(text, label):
    """Preserve city cid/name on sync/outage and propagate forecast updatedAt/stale."""
    w = lambda what: "%s: weather store %s" % (label, what)

    text = _sub(
        text,
        r'async mergeRemote\((\w+),(\w+)\)\{if\(\1\.list\)try\{const (\w+)=await this\.getWeatherByCid\(\1\.list\);'
        r'Object\((\w+)\.i\)\(\(\)=>\{if\(this\.unit=\1\.unit,\2\)this\.list=\3;else\{const \1=this\.list,\2=\3,'
        r'\{result:(\w+)\}=(\w+)\.a\.mergeArray\(\1,\2,"cid","updateTime"\);this\.list=\5\}\}\)\}catch\(\1\)\{\}\}',
        r'async mergeRemote(\1,\2){if(\1.list)try{const \3=await this.getWeatherByCid(\1.list);'
        r'Object(\4.i)(()=>{if(this.unit=\1.unit,\2)this.list=\3;else{const \1=this.list,\2=\3,'
        r'{result:\5}=\6.a.mergeArray(\1,\2,"cid","updateTime");this.list=\5}'
        r'const __ipW="object"==typeof window&&window.__IPS&&window.__IPS.weatherLastUpdated'
        r'?window.__IPS.weatherLastUpdated(this.list,this.lastUpdated):null;'
        r'"number"==typeof __ipW&&isFinite(__ipW)&&(this.lastUpdated=__ipW)})}catch(\1){}}',
        w("mergeRemote"))

    text = _sub(
        text,
        r'async getWeatherByCid\((\w+)\)\{\1=\1\.filter\(\1=>\1\.name&&\1\.cid&&\1\.items\);'
        r'return await (\w+)\.a\.all\(\1\.map\(async \1=>\{if\(\1\.cid\)\{const (\w+)=await (\w+)\.h\.getForecastWeather\(\1\.cid\);'
        r'if\(null==\3\?void 0:\3\.data\)\{return Object\.assign\(Object\.assign\(\{\},\3\.data\),\{name:\1\.name\}\)\}\}\}\)\)\}',
        r'async getWeatherByCid(\1){\1=\1.filter(\1=>\1&&\1.name&&\1.cid&&\1.items);'
        r'return(await \2.a.all(\1.map(async \1=>{if(\1.cid){const \3=await \4.h.getForecastWeather(\1.cid);'
        r'const __ipD=null==\3?void 0:\3.data;'
        r'if("object"==typeof window&&window.__IPS&&window.__IPS.mergeWeatherEntry)'
        r'return window.__IPS.mergeWeatherEntry(\1,__ipD,\1.cid,\1.name);'
        r'if(__ipD&&Array.isArray(__ipD.items)&&__ipD.items.length){'
        r'const __ipO=Object.assign({},\1,__ipD,{cid:\1.cid,name:\1.name});'
        r'if("boolean"!=typeof __ipD.stale)delete __ipO.stale;return __ipO}'
        r'return Object.assign({},\1,{cid:\1.cid,name:\1.name,stale:!0})}return \1}))).filter(Boolean)}',
        w("getWeatherByCid"))

    text = _sub(
        text,
        r'(async addCity\((\w+),(\w+)\)\{const\{data:(\w+)\}=await \w+\.h\.getForecastWeather\(\2\);'
        r'if\(!\4\)throw new Error\(i18n\("no_current_city_weather_data"\)\);'
        r'Object\(\w+\.i\)\(\(\)=>\{for\(const \3 in this\.list\)if\(this\.list\[\3\]\.cid===\2\)throw new Error\(i18n\("repeat_city"\)\);'
        r'this\.list\.push\(Object\.assign\(Object\.assign\(\{\},\4\),\{cid:\2,name:\3\}\)\),)'
        r'this\.lastUpdated=\+new Date,(this\.closeModal\(\)\}\)\})',
        r'\1this.lastUpdated="object"==typeof window&&window.__IPS&&window.__IPS.weatherLastUpdated'
        r'?window.__IPS.weatherLastUpdated(this.list,\4.updatedAt)'
        r':("number"==typeof \4.updatedAt&&isFinite(\4.updatedAt)?\4.updatedAt:+new Date),\5',
        w("addCity"))

    text = _sub(
        text,
        r'(deleteCityWeather\((\w+)\)\{let (\w+)=-1;for\(const (\w+) in this\.list\)\2===this\.list\[\4\]\.cid&&\(\3=Number\(\4\)\);'
        r'this\.list\.splice\(\3,1\),)this\.lastUpdated=\+new Date(\})',
        r'\1this.lastUpdated="object"==typeof window&&window.__IPS&&window.__IPS.weatherLastUpdated'
        r'?window.__IPS.weatherLastUpdated(this.list,+new Date):+new Date\5',
        w("deleteCityWeather"))
    return text


# ---------------------------------------------------------------- main chunk
def patch_main_chunk(text, label):
    """Settings switch, folder field on the add dialog, empty-folder class."""
    w = lambda what: "%s: %s" % (label, what)

    # Settings -> View: the secret garden switch (after "pagination").
    text = _sub(
        text,
        r'\{key:"pagin",label:Object\(\w+\.i18n\)\("pagin"\),type:"switch",miniHide:!0\},',
        r'\g<0>{key:"secretGarden",label:window.__IPS?window.__IPS.t("secretGarden"):"Secret Garden",'
        r'type:"switch",miniHide:!0},',
        w("view settings"))

    # Add dialog (icons-custom), step 0: folder field under the name input.
    text = _replace(
        text,
        'this.isAutoName=!1}}"\n'
        '              ></i-input>\n'
        '            </div>\n'
        '            <infinito-button\n'
        '              class="step-btn"\n'
        '              @click="${()=>{this.toNextStep()}}"',
        'this.isAutoName=!1}}"\n'
        '              ></i-input>\n'
        '              ${window.__IPS?window.__IPS.folderField(this,{variant:"input",visible:this.show}):""}\n'
        '            </div>\n'
        '            <infinito-button\n'
        '              class="step-btn"\n'
        '              @click="${()=>{this.toNextStep()}}"',
        w("add dialog template"))
    text = _sub(
        text,
        r'(\w+)\.siteStore\.submitSite\((\w+)\.value\),this\.close\(\)',
        r'window.__IPS&&(\2.value.__ipFolder=window.__IPS.folderValue(this)),'
        r'\1.siteStore.submitSite(\2.value),this.close()',
        w("add dialog submit"))

    # An empty folder (a new secret garden) is still a folder for styling.
    text = _sub(text, r'"icon-drag":!0,folder:(\w+)&&\1\.length,', r'"icon-drag":!0,folder:!!\1,', w("folder class"))

    # Notes panel (side-notes): hand it to the helper when it first renders,
    # which lets a picture be pasted into a note or dropped on the panel.
    # Upstream only has the toolbar button and swallows a drop on the note.
    text = _sub(
        text,
        r'firstUpdated\(\)\{var (\w+);(if\(this\.editBox\)\{if\(document\.execCommand\("defaultParagraphSeparator")',
        r'firstUpdated(){var \1;window.__IPS&&window.__IPS.attachNotes&&window.__IPS.attachNotes(this);\2',
        w("notes panel"))
    # Notes editor sync: preserve live in-flight .uploading placeholders while typing
    # and restore snapshotted drafts if switching back before upload completes.
    text = _sub(
        text,
        r'updated\(\)\{var (\w+);if\(this\.editBox&&\(null===\(\1=this\.store\)\|\|void 0===\1\?void 0:\1\.checkedNote\)\)\{'
        r'const\{content:(\w+)\}=this\.store\.checkedNote;'
        r'(\w+)\(this\.editBox\.innerHTML\)!==\3\(\2\)&&\(this\.editBox\.innerHTML=\2\|\|"<p><br></p>"\),'
        r'\2&&"<p><br></p>"!==\2&&"<br>"!==\2\|\|this\.store\.setBoldActive\(!1\)\}\}',
        r'updated(){var \1;if(this.editBox&&(null===(\1=this.store)||void 0===\1?void 0:\1.checkedNote)){'
        r'const{content:\2}=this.store.checkedNote;'
        r'if(window.__IPS&&window.__IPS.syncNoteEditor)window.__IPS.syncNoteEditor(this,\2,\3);'
        r'else \3(this.editBox.innerHTML)!==\3(\2)&&(this.editBox.innerHTML=\2||"<p><br></p>");'
        r'\2&&"<p><br></p>"!==\2&&"<br>"!==\2||this.store.setBoldActive(!1)}}',
        w("notes updated"))
    # Notes image upload (paste, drop, and toolbar button): delegate to helper
    # so failed uploads restore selected text and note switches never crash or
    # leak images into the wrong note.
    img_pat = (
        r'async handleInsertImg\(\{detail:(\w+)\}\)\{'
        r'await this\.reStorePosition\(\);'
        r'const \w+=(\w+)\.a\.randomId\("note-"\),\{file:(\w+)\}=\1;'
        r'if\(\(null==\3\?void 0:\3\.size\)>16048584\)return void (\w+)\.message\.error\(Object\((\w+)\.i18n\)\("note_upload_img_15"\)\);'
        r'.{0,1100}?src=\$\{(\w+)\.a\}'
    )
    img_matches = list(re.finditer(img_pat, text, re.S))
    if len(img_matches) != 1:
        raise SystemExit("ERROR: %s: expected 1 match, found %d" % (w("notes handleInsertImg"), len(img_matches)))
    m = img_matches[0]
    detail_v, util_m, _file_v, msg_m, i18n_m, loading_m = m.groups()
    head = "async handleInsertImg({detail:%s}){" % detail_v
    hook = (
        head +
        "if(window.__IPS&&window.__IPS.handleInsertImg)return window.__IPS.handleInsertImg("
        "this,%s,{randomId:%s.a.randomId,message:%s.message,i18n:function(k){return Object(%s.i18n)(k)},loadingSrc:%s.a});"
        % (detail_v, util_m, msg_m, i18n_m, loading_m)
    )
    text = text[:m.start()] + hook + text[m.start() + len(head):]
    # Weather panel: indicate when any displayed city is using stale cached data.
    text = _sub(
        text,
        r'(<div class="last_time_update weather-drop" data-id="top">\s*'
        r'<span>\$\{Object\(\w+\.i18n\)\("last_time_update"\)\}: \$\{\w+\.a\.fmtTime\(\w+\)\})(</span>)',
        r'\1${this.store&&Array.isArray(this.store.list)&&this.store.list.some(t=>t&&t.stale)'
        r'?(window.__IPS&&window.__IPS.t?window.__IPS.t("weatherStale"):" (cached)"):""}\2',
        w("weather stale label"))
    return text


# ---------------------------------------------------------------- edit form
def patch_editicon(text, label):
    """i-editicon (edit side panel, toolbar popup): folder field + value."""
    w = lambda what: "%s: i-editicon %s" % (label, what)
    text = _sub(
        text,
        r'(this\.changeValue\(\{name:(\w+)\}\),this\._validateName\(\2\)\}\}\n\s+/>\n\s+</div>)'
        r'(`:\w+\.e` <div class="item">)',
        r'\1\n        ${window.__IPS?window.__IPS.folderField(this,'
        r'{variant:"item",siteId:this.value&&this.value.id}):""}\3',
        w("template"))
    text = _sub(
        text,
        r'("transparent"===(\w+)\.bgColor&&\(\2\.bgColor=void 0\)\);)'
        r'(const \w+=new CustomEvent\("on-submit",\{detail:\{value:\2\}\}\))',
        r'\1if(window.__IPS){const __ipF=window.__IPS.folderValue(this);'
        r'void 0!==__ipF&&(\2.__ipFolder=__ipF)}\3',
        w("submit"))
    return text


# ---------------------------------------------------------------- extension only
def patch_first_paint(text, label):
    """The pre-rendered grid treats a childless folder as a plain icon."""
    return _sub(
        text,
        r'(\w+)\.children&&\1\.children\.length\?\(\(',
        r'\1.children&&(\1.children.length||"folder-secret-garden"===\1.uuid)?((',
        "%s: first-paint folder check" % label)


def patch_service_worker(text, label):
    """Toolbar popup "add": load the helper and honour the chosen folder."""
    w = lambda what: "%s: service worker %s" % (label, what)
    text = _sub(
        text,
        r'const\{sites:(\w+)\}=(\w+),\{setting:(\w+)\}=(\w+),(\w+)=\1\.length-1;'
        r'0===\1\.length\?\1\.push\(\[(\w+)\]\):'
        r'\1\[\5\]\.length<\3\.layout\.row\*\3\.layout\.col\?\1\[\5\]\.push\(\6\):\1\.push\(\[\6\]\),'
        r'await (\w+)\.a\.all\(\[(\w+)\.update\(\{sites:\1\}\)\]\);',
        r'const{sites:\1}=\2,{setting:\3}=\4,\5=\1.length-1,'
        r'__ipP=!!(self.__IPS&&self.__IPS.placeInData(\2,\6));delete \6.__ipFolder;'
        r'__ipP||(0===\1.length?\1.push([\6]):'
        r'\1[\5].length<\3.layout.row*\3.layout.col?\1[\5].push(\6):\1.push([\6])),'
        r'await \7.a.all([\8.update(__ipP?{sites:\1,secretGarden:\2.secretGarden||null}:{sites:\1})]);',
        w("addIcon"))
    if text.startswith("try{importScripts("):
        raise SystemExit("ERROR: %s" % w("already patched"))
    return 'try{importScripts("%s")}catch(e){}' % HELPER_NAME + text


# ---------------------------------------------------------------- any bundle
def patch_upload_token(text):
    """Route the icon upload-token request through the helper.

    Upstream asks for this token without a session, signed in or not, and
    the official service gives one to anybody. The private backend stores
    the images itself, so it wants to know who is asking: the helper
    (uploadToken in private-sites.js) sends the session when someone is
    signed in and, in the extension, asks again as "this server's
    extension" when nobody is. Without the helper the request carries the
    session, which is what the backend accepts from any client.

    A signed-out request for a token that needs a session never leaves the
    client (the HTTP layer fails with "error token"); the second edit turns
    that into a sentence a user can act on. The third makes the bundle drop
    a token it still holds for whoever was signed in before
    (uploadTokenStale). Returns the patched text and the number of call
    sites changed.
    """
    text, n = re.subn(
        r'await (\w+\.a)\.get\((\w+\.y)\+"/upload/token",(\{type:\w+\})\)',
        r'await(self.__IPS&&self.__IPS.uploadToken?self.__IPS.uploadToken(\1,\2+"/upload/token",\3)'
        r':\1.get(\2+"/upload/token",\3,{_auth:!0}))', text)
    if n:
        text, a_n = re.subn(
            r'await (\w+\.a)\.get\((\w+\.y)\+"/upload/public_private_token",(\{type:\w+\}),\{_auth:!0\}\)',
            r'(self.__IPS&&self.__IPS.attachApi&&self.__IPS.attachApi(\1,\2),'
            r'await \1.get(\2+"/upload/public_private_token",\3,{_auth:!0}))', text)
        if a_n != n:
            raise SystemExit("ERROR: upload public_private_token attachApi: expected %d match(es), found %d" % (n, a_n))
    if n:
        text, m = re.subn(
            r'(return\{data:\{url:\w+,key:\w+\}\}\}catch\((\w+)\)\{return\{error:)\2\}\}',
            r'\1\2&&"error token"===\2.message?new Error(self.__IPS?self.__IPS.t("loginToUpload")'
            r':"Please sign in to upload images"):\2}}', text)
        if m != n:
            raise SystemExit("ERROR: upload error handler: expected %d match(es), found %d" % (n, m))
        text, c = re.subn(
            r'if\((\w+\[\w+\])&&\1\.endTime>Date\.now\(\)\)(\w+)=\1;else\{',
            r'if(\1&&\1.endTime>Date.now()&&!(self.__IPS&&self.__IPS.uploadTokenStale'
            r'&&self.__IPS.uploadTokenStale(\1)))\2=\1;else{', text)
        if c != n:
            raise SystemExit("ERROR: upload token cache: expected %d match(es), found %d" % (n, c))
    return text, n


def patch_sync_base(text):
    """Tell the server which backup this client is already in step with.

    A backup after the first uploads only the stores that changed, and the
    private backend completes every record into a full snapshot (so pruning
    old records can never drop a store). When a signed-in, already-synced
    client then asks for the latest backup, it names its own record as
    `base` and receives only the stores uploaded after it: being handed the
    unchanged ones as well would overwrite local edits that are still
    waiting for their own backup. A first sync sends no base and gets the
    whole snapshot. Returns the text and the number of API definitions and
    of store call sites changed.
    """
    text, defs = re.subn(
        r'(async\((\w+),(\w+),(\w+)="all")(\)=>\{try\{const \w+=await \w+\.a\.get\('
        r'\w+\.y\+"/sync/download_url",\{id:\2,type:\3,keys:\4)(\},\{_auth:!0\}\))',
        r'\1,__ipB=""\5,base:__ipB\6', text)
    text, calls = re.subn(
        r'\.getSyncDetail\((\w+)\?"latest":(\w+),(\w+),(\w+)\)',
        r'.getSyncDetail(\1?"latest":\2,\3,\4,\1&&this.isRecovered?this.syncId:"")', text)
    # The list of backups: attach API transport and pass `missing`, `store_revs`, and `fresh_revs` through.
    text, lists = re.subn(
        r'(const (\w+)=await (\w+\.a)\.get\((\w+\.y)\+"/sync/list",void 0,\{_auth:!0,_proxy:!0\}\);'
        r'if\(0!==\2\.code\)return\{error:\2\};const (\w+)=\{\};)'
        r'return \5\.auto=\2\.meta\.auto\.map\((\w+)\),\5\.manual=(\w+)\(\2\.meta\.manual\.map\(\6\)\),'
        r'\{data:\5\}',
        r'self.__IPS&&self.__IPS.attachApi&&self.__IPS.attachApi(\3,\4);\1'
        r'return \5.auto=\2.meta.auto.map(\6),\5.manual=\7(\2.meta.manual.map(\6)),'
        r'\5.missing=\2.meta.missing,\5.store_revs=\2.meta.store_revs,\5.fresh_revs=\2.meta.fresh_revs,{data:\5}',
        text)
    if lists != defs:
        raise SystemExit("ERROR: sync list API: expected %d match(es), found %d" % (defs, lists))
    # Auto backup API: capture expected_revs BEFORE /sync/token and /oss-upload
    # (preferring the explicit per-call snapshot passed from runAutoBackup),
    # and forward both `store_revs` and `fresh_revs` from /sync/done.
    text, ab_heads = re.subn(
        r'(\w+=async\((\w+),(\w+)=""\))(=>\{const (\w+)=Object\.keys\(\2\)\.join\(","\);)'
        r'(?=try\{const \w+=await \w+\.a\.get\(\w+\.y\+"/sync/token",\{type:"auto",keys:\5\})',
        lambda m: (
            m.group(1)[:-1] + ',__ipE)' + m.group(4)[:-1] +
            ',__ipExp=void 0!==__ipE?__ipE:(self.__IPS&&self.__IPS.buildExpectedRevs?self.__IPS.buildExpectedRevs(' +
            m.group(5) + '):void 0);'
        ),
        text)
    if ab_heads != defs:
        raise SystemExit("ERROR: sync autoBackup head: expected %d match(es), found %d" % (defs, ab_heads))
    text, dones = re.subn(
        r'const (\w+)=await (\w+\.a)\.post\((\w+\.y\+"/sync/done"),'
        r'(\{type:"auto",websocketkeys:\w+,keys:(\w+),record_time:\w+\[0\]\.timestamp\}),'
        r'\{_auth:!0\}\);return 0!==\1\.code\?\{error:\1\}:\{data:\1\.meta\.map\((\w+)\)\}',
        r'const \1=await \2.post(\3,__ipExp?Object.assign(\4,{expected_revs:__ipExp}):\4,{_auth:!0});'
        r'return 0!==\1.code?{error:\1}:{data:\1.meta.map(\6),store_revs:\1.data&&\1.data.store_revs,fresh_revs:\1.data&&\1.data.fresh_revs}',
        text)
    if dones != defs:
        raise SystemExit("ERROR: sync done API: expected %d match(es), found %d" % (defs, dones))
    return text, defs, calls


def patch_local_sync(text):
    """Guard unpatched upstream LocalSync (extension bundles) so a lagging tab
    cannot overwrite or roll back `isRecovered` to false once a session has
    recovered. Web bundles already replace LocalSync in patch-web.py and call
    the same window.__IPS guards directly."""
    pat = (
        r'(Object\((\w+)\.i\)\(\(\)=>\{)(for\(const (\w+) in (\w+)\)this\[\4\]=\5\[\4\];'
        r'this\.firstSync\|\|\(this\.firstSync=!0\)\}\),this\.restartAutoBackupReaction\(\),'
        r'this\.stopToStorageReaction=Object\(\2\.h\)\(\(\)=>\{const \w+=\{\};return (\w+)\.forEach\(\6=>\{'
        r'\w+\[\6\]=Object\(\2\.j\)\(this\[\6\]\)\}\),\w+\},(\w+)=>\{this\.isRollbackFromStorage=!1,)'
        r'((\w+)\.create\(\7\)\.then\(\(\)=>\{Object\(\2\.i\)\(\(\)=>\{this\.syncTabTime=Date\.now\(\)\}\)\}\)\},'
        r'\{equals:\2\.d\.structural,delay:\w+,fireImmediately:\w+\}\)\},await this\.rollbackFromStorage\(\),'
        r'Object\(\2\.h\)\(\(\)=>this\.syncTabTime,\w+=>\{\w+&&\w+\.slave\.sendMessage\("tabs-sync",(\w+)\)\},\{delay:60\}\)\))'
    )
    return re.subn(
        pat,
        r'\1window.__IPS&&window.__IPS.guardStoreRollback&&window.__IPS.guardStoreRollback(this,\5,\10);\3'
        r'window.__IPS&&window.__IPS.guardStoreWrite&&window.__IPS.guardStoreWrite(this,\7,\10),\8',
        text)


def patch_restart_backup(text):
    """Register local store changes into SyncStore's autoBackupPipe synchronously
    via window.__IPS.pushBackup instead of lazy-loading chunk 8 over the network.

    Without this, an offline edit on a cold/uncached web page fails `i.e(8)` and
    is silently swallowed, leaving `autoBackupPipe` empty. Falls back to the
    upstream dynamic import only when the helper is absent or declines."""
    pat = (
        r'(restartAutoBackupReaction\(\w+=!1\)\{this\.stopAutoBackupReaction\(\),'
        r'this\.stopAutoBackupReaction=Object\((\w+)\.h\)\(\(\)=>\{const \w+=\{\};'
        r'return this\.backupValueKeys\.forEach\(\w+=>\{\w+\[\w+\]=Object\(\2\.j\)\(this\[\w+\]\)\}\),\w+\},'
        r'(\w+)=>\{)'
        r'(\(async\(\w+,\w+\)=>\{try\{const\{syncStore:\w+\}=await Promise\.all\(\[\w+\.e\(\d+\),\w+\.e\(\d+\)\]\)\.then\(\w+\.bind\(null,\d+\)\);'
        r'\w+\.pushAutoBackupPipe\(\{\[\w+\]:\w+\}\)\}catch\(\w+\)\{\}\}\)\(this\.backupFileKey,\3\)\.catch\(\))'
    )
    return re.subn(
        pat,
        r'\1if("object"==typeof window&&window.__IPS&&window.__IPS.pushBackup&&window.__IPS.pushBackup(this.backupFileKey,\3))return;\4',
        text)


def patch_default_settings(text):
    """Give the new switch an explicit default next to its neighbours."""
    old = "pagin:!1,hideInfinityAI:!1,"
    return text.replace(old, "pagin:!1,secretGarden:!1,hideInfinityAI:!1,"), text.count(old)


def install_helper(dest_dir):
    shutil.copyfile(HELPER_SRC, os.path.join(dest_dir, HELPER_NAME))


def add_script_tag(html_path, before_tag, version=None):
    """Load the helper ahead of the page's own bundle.

    `version` adds ?v=<version> (web only): the page is served no-cache but
    scripts are cached for a few minutes, so a new release must not run
    against the previous release's helper.
    """
    html = _read(html_path)
    tag = SCRIPT_TAG if not version else SCRIPT_TAG.replace('"></script>', '?v=%s"></script>' % version)
    if "/%s" % HELPER_NAME in html:
        return
    html = _replace(html, before_tag, tag + before_tag, "%s: script tag" % os.path.basename(html_path))
    _write(html_path, html)


def patch_popup_html(html_path):
    """Make room for the folder row in the toolbar popup.

    Chrome caps a popup at 600px and the upstream form already fills it.
    The folder row is compact (see private-sites.js); trimming the form's
    outer padding keeps the whole form within the cap, and the body may
    scroll instead of clipping the confirm button if fonts render taller.
    """
    html = _read(html_path)
    html = _replace(html, "--popup-editicon-padding:24px 20px 20px", "--popup-editicon-padding:20px 20px 8px",
                    "popup: form padding")
    html = _replace(html, "overflow:hidden;user-select:none", "overflow-x:hidden;overflow-y:auto;user-select:none",
                    "popup: body overflow")
    _write(html_path, html)


def patch_weather_api(text):
    """Preserve cid, updatedAt and stale metadata from /weather/forecast."""
    pat = (
        r'(\w+)=async (\w+)=>\{try\{return\{data:\(await (\w+)\.a\.get\('
        r'(\w+)\.A\+("(?:/weather)?/forecast"),\{lang:\4\.C\.lang,cid:\2\},\{timeout:1e4\}\)\)\.forecast\}\}'
        r'catch\(\2\)\{return\{error:\2\}\}\}'
    )
    repl = (
        r'\1=async \2=>{try{'
        r'const __ipR=await \3.a.get(\4.A+\5,{lang:\4.C.lang,cid:\2},{timeout:1e4});'
        r'const __ipF="object"==typeof self&&self.__IPS&&self.__IPS.normalizeWeatherForecast'
        r'?self.__IPS.normalizeWeatherForecast(__ipR,\2)'
        r':(__ipR&&__ipR.forecast&&Array.isArray(__ipR.forecast.items)&&__ipR.forecast.items.length'
        r'?Object.assign({},__ipR.forecast,__ipR.forecast.cid?{}:{cid:\2},'
        r'"number"==typeof __ipR.updatedAt&&isFinite(__ipR.updatedAt)?{updatedAt:__ipR.updatedAt}:{},'
        r'"boolean"==typeof __ipR.stale?{stale:__ipR.stale}:{}):null);'
        r'return{data:__ipF}}catch(\2){return{error:\2}}}'
    )
    return re.subn(pat, repl, text)


def patch_weather_sw(text):
    """Keep city cid/name, propagate updatedAt/stale, and retain cities on outage in serviceworker.js."""
    gw_pat = (
        r'async getWeather\(\)\{const (\w+)=await fetch\(`\$\{(\w+)\.(\w+)\}/city/locate\?lang=\$\{\2\.(\w+)\.lang\}`\),'
        r'(\w+)=await \1\.json\(\);if\(!\(null==\5\?void 0:\5\.city\)\)return;'
        r'const\{city:(\w+)\}=\5,(\w+)=await fetch\(`\$\{\2\.\3\}(?:/weather)?/forecast\?lang=\$\{\2\.\4\.lang\}&cid=\$\{\6\.cid\}`\),'
        r'(\w+)=await \7\.json\(\);if\(!\(null==\8\?void 0:\8\.forecast\)\)return;'
        r'const\{forecast:(\w+)\}=\8;\9\.name=\6\.city;'
        r'const (\w+)=\{localData:\6,list:\[\9\],lastUpdated:\+new Date\};'
        r'await (\w+)\.create\(\10\),(\w+(?:\.\w+)?)\.sendMessage\("tabs-sync",\11\.key\)\}'
    )
    gw_repl = (
        r'async getWeather(){try{'
        r'const \1=await fetch(`${\2.\3}/city/locate?lang=${\2.\4.lang}`),\5=await \1.json();'
        r'if(!(null==\5?void 0:\5.city))return;'
        r'const{city:\6}=\5,\7=await fetch(`${\2.\3}/forecast?lang=${\2.\4.lang}&cid=${\6.cid}`),\8=await \7.json();'
        r'const __ipF="object"==typeof self&&self.__IPS&&self.__IPS.normalizeWeatherForecast'
        r'?self.__IPS.normalizeWeatherForecast(\8,\6.cid)'
        r':((null==\8?void 0:\8.forecast)&&Array.isArray(\8.forecast.items)&&\8.forecast.items.length'
        r'?Object.assign({},\8.forecast,\8.forecast.cid?{}:{cid:\6.cid},'
        r'"number"==typeof \8.updatedAt&&isFinite(\8.updatedAt)?{updatedAt:\8.updatedAt}:{},'
        r'"boolean"==typeof \8.stale?{stale:\8.stale}:{}):null);'
        r'if(!__ipF)return;'
        r'const \9=Object.assign({},__ipF,{cid:__ipF.cid||\6.cid,name:\6.city});'
        r'const __ipTs="object"==typeof self&&self.__IPS&&self.__IPS.weatherLastUpdated'
        r'?self.__IPS.weatherLastUpdated([\9],\9.updatedAt)'
        r':("number"==typeof \9.updatedAt&&isFinite(\9.updatedAt)?\9.updatedAt:+new Date);'
        r'const \10={localData:\6,list:[\9],lastUpdated:__ipTs};'
        r'await \11.create(\10),\12.sendMessage("tabs-sync",\11.key)}catch(__ipErr){}}'
    )
    uw_pat = (
        r'async updateWeather\(\)\{var (\w+);const\{data:(\w+)\}=await (\w+)\.read\(\),'
        r'(\w+)=null!==\(\1=null==\2\?void 0:\2\.list\)&&void 0!==\1\?\1:\[\];'
        r'if\(!\(null==\4\?void 0:\4\.length\)\)return void await this\.getWeather\(\);'
        r'for\(const \1 in \4\)\{const\{cid:\2,name:(\w+)\}=\4\[\1\],'
        r'(\w+)=await fetch\(`\$\{(\w+)\.(\w+)\}(?:/weather)?/forecast\?lang=\$\{\7\.(\w+)\.lang\}&cid=\$\{\2\}`\),'
        r'(\w+)=await \6\.json\(\);let\{forecast:(\w+)\}=\10;\11\|\|\(\11=\4\[\1\]\);'
        r'const (\w+)=Object\.assign\(\{\},\11,\{name:\5\}\);\4\[\1\]=\12\}'
        r'const (\w+)=\{list:\4,lastUpdated:\+new Date\},(\w+)=Object\.assign\(\{\},\2,\13\);'
        r'await \3\.create\(\14\),(\w+(?:\.\w+)?)\.sendMessage\("tabs-sync",\3\.key\)\}'
    )
    uw_repl = (
        r'async updateWeather(){var \1;'
        r'const{data:\2}=await \3.read(),\4=null!==(\1=null==\2?void 0:\2.list)&&void 0!==\1?\1:[];'
        r'if(!(null==\4?void 0:\4.length))return void await this.getWeather();'
        r'for(const \1 in \4){const __ipPrev=\4[\1];if(!__ipPrev||!__ipPrev.cid)continue;'
        r'const{cid:\2,name:\5}=__ipPrev;let __ipF=null;'
        r'try{const \6=await fetch(`${\7.\8}/forecast?lang=${\7.\9.lang}&cid=${\2}`),\10=await \6.json();'
        r'__ipF="object"==typeof self&&self.__IPS&&self.__IPS.normalizeWeatherForecast'
        r'?self.__IPS.normalizeWeatherForecast(\10,\2)'
        r':((null==\10?void 0:\10.forecast)&&Array.isArray(\10.forecast.items)&&\10.forecast.items.length'
        r'?Object.assign({},\10.forecast,\10.forecast.cid?{}:{cid:\2},'
        r'"number"==typeof \10.updatedAt&&isFinite(\10.updatedAt)?{updatedAt:\10.updatedAt}:{},'
        r'"boolean"==typeof \10.stale?{stale:\10.stale}:{}):null)}catch(__ipErr){}'
        r'const \12="object"==typeof self&&self.__IPS&&self.__IPS.mergeWeatherEntry'
        r'?self.__IPS.mergeWeatherEntry(__ipPrev,__ipF,\2,\5)'
        r':(__ipF?Object.assign({},__ipPrev,__ipF,{cid:\2,name:\5}):Object.assign({},__ipPrev,{cid:\2,name:\5,stale:!0}));'
        r'if(\12)\4[\1]=\12}'
        r'const __ipTs="object"==typeof self&&self.__IPS&&self.__IPS.weatherLastUpdated'
        r'?self.__IPS.weatherLastUpdated(\4,\2&&\2.lastUpdated)'
        r':(\2&&"number"==typeof \2.lastUpdated&&isFinite(\2.lastUpdated)?\2.lastUpdated:+new Date);'
        r'const \13={list:\4,lastUpdated:__ipTs},\14=Object.assign({},\2,\13);'
        r'await \3.create(\14),\15.sendMessage("tabs-sync",\3.key)}'
    )
    text, gw = re.subn(gw_pat, gw_repl, text)
    text, uw = re.subn(uw_pat, uw_repl, text)
    return text, gw + uw


def patch_windmill_source(text):
    """Let the windmill keep the selected wallpaper source: when an auto
    wallpaper source (or Bing) is active, ask that source for the next
    wallpaper instead of falling back to the local /random-wallpaper pool."""
    pat = (
        r'(async randomWallpaper\(\)\{if\(!this\._lockLoadRandomP\)\{'
        r'this\._lockLoadRandomP=!0,this\.startRotateWindmill\(\);try\{)'
    )
    return re.subn(
        pat,
        r'\1if("object"==typeof window&&window.__IPS&&window.__IPS.windmillSwitch&&'
        r'await window.__IPS.windmillSwitch(this))return;',
        text,
    )


def patch_account_ui(text):
    """Trim account/backup UI that needs official services or is unused.

    - profile basic info: drop the bind-phone row (no SMS platform)
    - login, relogin, reset-password and find-password forms: email-only
      placeholder and validation (no email-or-phone copy)
    - account settings: hide WeChat/QQ/Google binding entries and leave a
      LinuxDo placeholder marked "coming soon"
    - backup history modal: drop the per-node "restore" links and their
      confirm popup; hide the official "repair data" card (the self-hosted
      backend has no official recovery service). Export/import and manual
      backup remain.

    Returns (text, counts). Every pattern is anchored on upstream markup and
    counted by the caller so an upstream change fails the build.
    """
    counts = {
        "phone_row": 0, "login_placeholder": 0, "login_phone_branch": 0,
        "login_account_error": 0, "third_list": 0, "third_bind": 0,
        "recover_links": 0, "repair_card": 0,
    }

    # Basic info: remove the phone-number row in _renderProfileAccount.
    phone_row = re.compile(
        r'\$\{\w+\.IS_ZH\|\|\w+\.phone_number\?\w+\.e`(?:(?!:null\}).)*?:null\}',
        re.S,
    )
    text, n = phone_row.subn("", text)
    counts["phone_row"] += n

    # Login/relogin/reset-password/find-password placeholders: always "Email".
    placeholder = re.compile(
        r'\$\{(\w+)\.IS_ZH\?Object\(\1\.i18n\)\("email_or_phone_number_tips"\):'
        r'Object\(\1\.i18n\)\("email"\)\}'
    )
    text, n = placeholder.subn(
        lambda m: '${Object(%s.i18n)("email")}' % m.group(1), text)
    counts["login_placeholder"] += n

    # Validation: reject phone numbers, use the email error for anything
    # that is not a valid email address.
    phone_branch = re.compile(
        r':/\^1\[3456789\]\\d\{9\}\$/\.test\((\w+)\)\?\{type:"phone"\}'
    )
    text, n = phone_branch.subn("", text)
    counts["login_phone_branch"] += n
    account_error = re.compile(
        r'(\w+)\.IS_ZH\?Object\(\1\.i18n\)\("please_enter_right_account"\):'
        r'Object\(\1\.i18n\)\("email_format_error"\)'
    )
    text, n = account_error.subn(
        lambda m: 'Object(%s.i18n)("email_format_error")' % m.group(1), text)
    counts["login_account_error"] += n

    # Account settings: only a coming-soon LinuxDo binding row remains.
    third_list = re.compile(
        r'this\.thirdList=\[\{type:\w+\.f\.ThirdLoginType\.wechat[^\]]*\}\]'
    )
    text, n = third_list.subn(
        'this.thirdList=[{type:"linuxdo",title:"LinuxDo",bindStatus:!1,'
        'nick_name:"",commingSoon:!0}]',
        text,
    )
    counts["third_list"] += n
    bind_button = re.compile(
        r'<infinito-button white class="item-op" @click="\$\{this\.bindThird\.bind\(this,t\)\}"'
        r'\s*>\$\{i18n\("bind"\)\}</infinito-button\s*>'
    )
    text, n = bind_button.subn(
        '<infinito-button white class="item-op" .disabled=${!0}>'
        '${i18n("comming_soon")}</infinito-button>',
        text,
    )
    counts["third_bind"] += n

    # Backup history: no per-node restore action, so the confirm popup
    # ("restore data") cannot be opened. The dates remain visible.
    recover_link = re.compile(
        r'<span @click="\$\{\(\)=>this\.recover\([^)]*\)\}" class="op"\s*>'
        r'<i-svg \.src="\$\{[^}]+\}"></i-svg> '
        r'\$\{Object\((\w+)\.i18n\)\("recover_this"\)\}</span\s*>'
    )
    text, n = recover_link.subn("", text)
    counts["recover_links"] += n

    # Hide the official repair-data card but keep an empty `.repair-card`
    # element so the component's query selector and listeners stay bound.
    repair_card = re.compile(
        r'<div class="backup-btn-card repair-card \$\{this\.focusRepair\?"focus":""\}">'
        r'.*?</div>\s*</div>\s*</div>\s*(?=</div>\s*</infinito-card>)',
        re.S,
    )
    text, n = repair_card.subn(
        '<div class="repair-card" style="display:none"></div>', text)
    counts["repair_card"] += n

    return text, counts


def patch_all_js(root, exts=(".js",)):
    """Upload token, default setting, LocalSync recovery guard, sync base,
    weather forecast metadata, and windmill source refresh across every
    bundle under `root`."""
    counts = {
        "uploads": 0, "defaults": 0, "sync_defs": 0, "sync_calls": 0,
        "local_sync": 0, "restart_backup": 0, "weather_api": 0, "weather_sw": 0,
        "windmill": 0, "phone_row": 0, "login_placeholder": 0,
        "login_phone_branch": 0, "login_account_error": 0, "third_list": 0,
        "third_bind": 0, "recover_links": 0, "repair_card": 0,
    }
    for base, _dirs, files in os.walk(root):
        for name in files:
            if not name.endswith(exts) or name == HELPER_NAME:
                continue
            path = os.path.join(base, name)
            text = _read(path)
            new, n = patch_upload_token(text)
            new, d = patch_default_settings(new)
            new, sd, sc = patch_sync_base(new)
            new, ls = patch_local_sync(new)
            new, rb = patch_restart_backup(new)
            new, wa = patch_weather_api(new)
            new, wsw = patch_weather_sw(new)
            new, wm = patch_windmill_source(new)
            new, ac = patch_account_ui(new)
            if new != text:
                _write(path, new)
            counts["uploads"] += n
            counts["defaults"] += d
            counts["sync_defs"] += sd
            counts["sync_calls"] += sc
            counts["local_sync"] += ls
            counts["restart_backup"] += rb
            counts["weather_api"] += wa
            counts["weather_sw"] += wsw
            counts["windmill"] += wm
            for key, val in ac.items():
                counts[key] += val
    if counts["weather_api"] != counts["uploads"]:
        raise SystemExit(
            "ERROR: %s: expected %d weather_api patch site(s), found %d"
            % (root, counts["uploads"], counts["weather_api"])
        )
    if counts["weather_sw"] != 2:
        raise SystemExit(
            "ERROR: %s: expected 2 weather_sw patch site(s), found %d"
            % (root, counts["weather_sw"])
        )
    want_rb = 8 if counts["sync_defs"] == 7 else (3 if counts["sync_defs"] == 2 else 0)
    if want_rb and counts["restart_backup"] != want_rb:
        raise SystemExit(
            "ERROR: %s: expected %d restart_backup patch site(s), found %d"
            % (root, want_rb, counts["restart_backup"])
        )
    if counts["windmill"] != 2:
        raise SystemExit(
            "ERROR: %s: expected 2 windmill patch site(s), found %d"
            % (root, counts["windmill"])
        )
    return counts


def expect_counts(counts, expected, where):
    """Fail the build when a bundle-wide patch missed (or over-matched)."""
    for key, want in expected.items():
        if counts.get(key) != want:
            raise SystemExit("ERROR: %s: expected %d %s patch site(s), found %s"
                             % (where, want, key, counts.get(key)))
