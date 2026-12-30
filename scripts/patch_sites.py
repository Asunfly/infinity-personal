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
def patch_site_store(text, label):
    """Persist/back up the hidden garden, keep it out of the upstream merge
    and folder-collapse rules, and let submitSite honour a folder choice."""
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
        r'window.__IPS&&window.__IPS.attach({siteStore:\1,settingStore:\3.b,mobx:\2}),'
        r'Object(\2.h)(()=>[\3.b.setting.layout.col,',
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
    text = _sub(
        text,
        r'(\w+)\.initSyncStore\(\w+\.\w,\["autoBackupPipe","syncId","lastSyncTime","isOpenSync","isRecovered",'
        r'"recoverErrorTimes","prerender","waitMergeData","waitMergeId","manualSyncList","autosSyncList"\],'
        r'void 0,50\);(?=.{0,400}?\b(\w+)\.userStore\b)',
        r'\g<0>window.__IPS&&window.__IPS.attachSync(\1,()=>\2.userStore,%s,%s);' % (found[0], mobx_found[0]),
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
        r'await (\w+\.a)\.get\((\w+\.y\+"/upload/token"),(\{type:\w+\})\)',
        r'await(self.__IPS&&self.__IPS.uploadToken?self.__IPS.uploadToken(\1,\2,\3)'
        r':\1.get(\2,\3,{_auth:!0}))', text)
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
    # The list of backups: pass the server's `missing` hint and `store_revs` through.
    text, lists = re.subn(
        r'return (\w+)\.auto=(\w+)\.meta\.auto\.map\((\w+)\),\1\.manual=(\w+)\(\2\.meta\.manual\.map\(\3\)\),'
        r'\{data:\1\}',
        r'return \1.auto=\2.meta.auto.map(\3),\1.manual=\4(\2.meta.manual.map(\3)),'
        r'\1.missing=\2.meta.missing,\1.store_revs=\2.meta.store_revs,{data:\1}', text)
    if lists != defs:
        raise SystemExit("ERROR: sync list API: expected %d match(es), found %d" % (defs, lists))
    # Auto backup commit (/sync/done): attach expected_revs CAS guard and pass
    # `data.store_revs` alongside `meta`.
    text, dones = re.subn(
        r'const (\w+)=await (\w+\.a)\.post\((\w+\.y\+"/sync/done"),'
        r'(\{type:"auto",websocketkeys:\w+,keys:(\w+),record_time:\w+\[0\]\.timestamp\}),'
        r'\{_auth:!0\}\);return 0!==\1\.code\?\{error:\1\}:\{data:\1\.meta\.map\((\w+)\)\}',
        r'const __ipE=self.__IPS&&self.__IPS.buildExpectedRevs?self.__IPS.buildExpectedRevs(\5):void 0;'
        r'const \1=await \2.post(\3,__ipE?Object.assign(\4,{expected_revs:__ipE}):\4,{_auth:!0});'
        r'return 0!==\1.code?{error:\1}:{data:\1.meta.map(\6),store_revs:\1.data&&\1.data.store_revs}',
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


def patch_all_js(root, exts=(".js",)):
    """Upload token, default setting, LocalSync recovery guard, and sync base
    across every bundle under `root`. Returns how many places each patch touched."""
    counts = {"uploads": 0, "defaults": 0, "sync_defs": 0, "sync_calls": 0, "local_sync": 0}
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
            if new != text:
                _write(path, new)
            counts["uploads"] += n
            counts["defaults"] += d
            counts["sync_defs"] += sd
            counts["sync_calls"] += sc
            counts["local_sync"] += ls
    return counts


def expect_counts(counts, expected, where):
    """Fail the build when a bundle-wide patch missed (or over-matched)."""
    for key, want in expected.items():
        if counts.get(key) != want:
            raise SystemExit("ERROR: %s: expected %d %s patch site(s), found %s"
                             % (where, want, key, counts.get(key)))
