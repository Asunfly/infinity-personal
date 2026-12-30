#!/usr/bin/env node
/**
 * Infinity Personal | 运行 node scripts/test-review-regression.mjs（或在 backend/ 下运行 npm run test:review）
 * 可选 --extension 把第二台设备与单机检查换成后端实际分发的扩展。
 * 只用临时本机服务、测试账号和浏览器配置。标准输出为 JSON，进度送到标准错误。
 * 退出码 0 全通过，1 检查发现行为不符合预期，2 至少一项运行条件不满足。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {strict as assert} from 'node:assert';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const useExt = process.argv.includes('--extension');
if (process.argv.includes('--help')) {
  console.log('用法: node scripts/test-review-regression.mjs [--extension] [--only=offline-2,offline-3,offline-merge,skipped,tabs,paste,images,profile,first-backup,selection,reconnect,login-tabs,deletion,online-delete,extras,interrupted,replacement,clear-pending,weather,age]（也可在 backend/ 下运行 npm run test:review 或 npm run test:edge）。first-backup 仅在扩展模式运行。');
  process.exit(0);
}
const only = process.argv.find(x => x.startsWith('--only='))?.slice(7).split(',');
if (!fs.existsSync(path.join(repo,'scripts/lib/throwaway.mjs')) || !fs.existsSync(path.join(repo,'backend/server.js'))) {
  console.error('无法定位 infinity-personal 仓库根目录（缺少 scripts/lib/throwaway.mjs 或 backend/server.js）。');
  process.exit(2);
}
const lib = name => import(pathToFileURL(path.join(repo, 'scripts/lib', name + '.mjs')));
const {launch, PAGE_HELPERS, sleep, findChrome} = await lib('cdp');
const {DRIVER} = await lib('sites-driver');
const {startBackend, fetchExtension, IMAGE_HELPERS, saveImage} = await lib('throwaway');
const results = [];
const localTemp = process.platform === 'darwin' ? '/private/tmp' : os.tmpdir();
process.env.TMPDIR = localTemp;
for (const k of ['BASE_URL', 'BACKEND_DIR', 'MAX_BODY_MB', 'MAX_UPLOAD_MB', 'UPLOAD_QUOTA_MB']) delete process.env[k];
if (!findChrome() && process.platform === 'darwin') {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const entries = fs.existsSync(cache) ? fs.readdirSync(cache).filter(x => /^chromium-\d+$/.test(x)) : [];
  for (const dir of entries.sort((a,b) => b.localeCompare(a, 'en', {numeric:true}))) {
    const bin = path.join(cache, dir, 'chrome-mac-' + process.arch, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (fs.existsSync(bin)) { process.env.CHROME = bin; break; }
  }
}
if (!findChrome()) { console.error('请将 CHROME 设为 Chrome for Testing 可执行文件的绝对路径。'); process.exit(2); }

async function freePort() {
  const server = net.createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  await new Promise(ok => server.close(ok));
  return port;
}
async function until(check, label, ms = 25000) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const value = await check();
    if (value) return value;
    await sleep(250);
  }
  throw Error('等待超时 ' + label);
}
const js = (p, fn, ...args) => p.eval('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
const state = p => js(p, () => {
  const s = __IPS._.sync().sync;
  return {base:s.syncId, ready:s.isRecovered, pending:Array.from(s.autoBackupPipe.websocketKeys),
    titles:notes().list.map(n=>n.title), modal:!!__t.one('modal-first-sync')?.show};
});
const add = (p, title) => js(p, async title => {
  await notes().add({title, content:'<p>' + title + '</p>'});
  return notes().checkedNote.title;
}, title);
const network = (p, offline, latency = 0) => p.send('Network.emulateNetworkConditions', {
  offline, latency, downloadThroughput: -1, uploadThroughput: -1
});
async function boot(p) {
  await p.front();
  await p.waitFor("!!(window.__IPS && __IPS.state().ready && __IPS._.sync()?.sync?.firstSync && customElements.get('icons-custom'))", 35000,'页面初始化');
  for (const src of [PAGE_HELPERS, DRIVER, IMAGE_HELPERS]) await p.eval(src);
  await js(p, () => {
    window.notes = () => __IPS._.sync().stores.find(s => s.backupFileKey === 'note');
    window.account = () => __IPS._.sync().user();
    window.box = () => __t.one('side-notes')?.editBox;
    return true;
  });
  await p.waitFor("!!__t.one('side-setting') && !!__t.one('icons-custom') && !!__d.gear()", 25000,'控制面板');
  await sleep(650);
  return p;
}
async function reload(p) {
  await p.send('Page.reload', {ignoreCache:true});
  await sleep(1200);
  await boot(p);
  await sleep(1200);
}
async function panel(p) {
  await js(p, async () => {
    if (__t.visible(box())) return true;
    const icon = __d.byUrl('infinity://notes');
    const where = __IPS._.locate(__d.deps().siteStore.sites, icon.id);
    document.querySelector('newtab-main').toPage(where.indexs[0]);
    await new Promise(ok => setTimeout(ok,700));
    __d.fire(__d.section(__d.iconEl(icon.id)), 'click');
    return true;
  });
  await p.waitFor("!!__t.one('note-editor-options') && __t.visible(box())",12000,'打开笔记');
  await sleep(700);
}
const disk = p => js(p, async () => {
  const read = request => new Promise((ok,fail) => {
    request.onsuccess = () => ok(request.result);
    request.onerror = () => fail(request.error);
  });
  const db = await read(indexedDB.open('localforage'));
  try {
    const kv = db.transaction('keyvaluepairs','readonly').objectStore('keyvaluepairs');
    const [n,s] = await Promise.all([read(kv.get('store-notes')),read(kv.get('store-sync'))]);
    return {titles:n.list.map(x=>x.title),draft:n.list.some(x=>x.title==='draft'), pending:s.autoBackupPipe.websocketKeys,
      queued:JSON.stringify(s.autoBackupPipe.data).includes('draft')};
  } finally {db.close();}
});

function withTimeout(promise, ms, label, keepAlive = false) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('超时 ' + label)), ms);
    if (!keepAlive && timer.unref) timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function withServer(test, overrides = {}) {
  const service = await startBackend(Object.assign({ WEATHER_UPSTREAM: 'off' }, overrides));
  const dir = fs.mkdtempSync(path.join(localTemp,'infinity-check-'));
  const browsers = [];
  try {
    assert.match(service.base,/^http:\/\/127\.0\.0\.1:\d+$/);
    await until(() => service.log().includes('data dir: ' + service.data), '确认临时服务的数据目录', 2200);
    const email = 'review-' + randomUUID().slice(0,8) + '@example.com';
    const password = 'Test' + randomUUID().slice(0,8) + '42';
    const {token} = await service.register(email,password);
    const api = async suffix => {
      const res = await fetch(service.base + '/v2/' + suffix, {headers:{Authorization:'Bearer ' + token}});
      const data = await res.json();
      assert.equal(data.code,0,'接口失败 ' + suffix.split('?')[0]);
      return data;
    };
    const ids = async () => (await api('sync/list')).meta.auto.map(x=>String(x._id));
    const files = async (key, id='latest', base='') =>
      (await api('sync/download_url?' + new URLSearchParams({id,type:'auto',keys:key,base}))).data;
    async function cloud(key='note',id) {
      const file = (await files(key,id)).find(x => x.fileKey===key);
      if (!file) return null;
      assert.equal(new URL(file.url).origin,service.base);
      const r = await fetch(file.url);
      assert.ok(r.ok, '云端文件读取失败');
      return r.json();
    }
    const titles = async id => (await cloud('note',id))?.list.map(n=>n.title) || [];
    const ready = p => until(async () => {
      const s = await state(p);
      return s.ready && !s.pending.length && s.base && s.base===(await ids())[0] && s;
    }, '客户端与最新备份对齐');
    async function client(extension=false, login=true) {
      const profile = path.join(dir,'profile-' + browsers.length);
      const extensionDir = extension ? await fetchExtension(service.base,profile+'-ext') : undefined;
      const browser = await launch({port:await freePort(), profile, extensionDir});
      browsers.push(browser);
      const url = extension ? 'chrome-extension://' + await browser.extensionId() + '/newtab/index.html' : service.base+'/';
      const open = async () => boot(await browser.newPage(url));
      const p = await open();
      // 扩展安装时自己打开一个欢迎页。每台设备只保留一个工作标签。
      if (extension) for (const t of await browser.targets()) {
        if (t.id!==p.targetId && t.type==='page' && (t.url==='chrome://newtab/' || t.url.startsWith('chrome-extension://'))) {
          await browser.send('Target.closeTarget',{targetId:t.id});
        }
      }
      if (login) {
        await js(p, async (email,password) => {
          await account().login({type:'email',account:email,password});
          return true;
        }, email,password);
        await p.waitFor('!!(account().isLogin && account().userInfo.uid)',20000,'登录');
        await until(async () => {
          const s = await state(p);
          if (s.modal) {await p.eval('__t.one("modal-first-sync").handleCheck(2)'); await sleep(700);}
          return s.ready;
        },'首次同步');
      }
      return {p,open,url};
    }
    await withTimeout(
      test({service,dir,api,email,password,token,client,cloud,titles,ids,files,ready}),
      180000,
      '单个回归用例执行',
      true
    );
  } finally {
    await Promise.allSettled(browsers.map(b => withTimeout(b.close(), 5000, '关闭测试浏览器')));
    await withTimeout(service.stop(), 5000, '停止临时后端').catch(() => {});
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}

async function pair(ctx, extra = false) {
  const {client,ready,ids,titles} = ctx;
  const {p:a,open} = await client();
  if (extra) await add(a,'shared-document');
  await add(a,'baseline');
  await until(async () => (await ids()).length && (await titles()).includes('baseline'),'云端出现基准笔记');
  await sleep(4500);
  await ready(a);
  const {p:b} = await client(useExt);
  await sleep(5700);
  await ready(b);
  await reload(a);
  await sleep(4600);
  const left = await ready(a), right = await ready(b);
  assert.equal(left.base,right.base);
  assert.ok(left.titles.includes('baseline') && right.titles.includes('baseline'),'两端必须都有基准笔记');
  return {a,b,open,base:left.base};
}
async function toggle(p, {ready,ids,cloud}) {
  const before = (await ids())[0];
  const newValue = await js(p, () => {
    const {settingStore,mobx} = __d.deps();
    const v = settingStore.setting.view;
    mobx.i(() => { v.pagin = !v.pagin; });
    return v.pagin;
  });
  await until(async () => (await ids())[0]!==before && (await cloud('setting')).setting.view.pagin===newValue, '单独备份设置');
  await ready(p);
  await sleep(500);
}
async function offline(count, ctx) {
  const {a,b,open,base} = await pair(ctx);
  const {files,ids,titles,service} = ctx;
  await network(a,true);
  await add(a,'draft');
  await sleep(7600);
  const before = await disk(a);
  assert.ok(before.draft && before.queued && before.pending.includes('note'),'离线草稿必须已经写入硬盘和队列');
  await a.close();
  const mark = service.requests().length;
  for (let i=0;i<count;i++) await toggle(b,ctx);
  const updates = service.requests().slice(mark).filter(l=>l.includes('/sync/token?')).map(l => new URLSearchParams(l.split('?')[1].split(' ')[0]).get('keys'));
  assert.deepEqual(updates,Array(count).fill('setting'),'对照条件要求只上传指定次数的设置');
  const baseRetained = (await ids()).includes(base);
  const offered = (await files('all','latest',base)).map(x=>x.fileKey).sort();
  const reopened = await open();
  await sleep(8500);
  const after = await disk(reopened);
  const history = await Promise.all((await ids()).map(async id => (await titles(id)).includes('draft')));
  const hasLocal = (await state(reopened)).titles.includes('draft');
  return {pass:hasLocal && after.draft && (history[0] || after.queued),
    evidence:{updates,baseRetained,offered,before,after,hasLocal,cloudContainsDraftNewestFirst:history}};
}
async function offlineMerge(ctx) {
  const {a,b,open} = await pair(ctx);
  const {titles,ready,cloud} = ctx;
  // Device A goes offline, adds a distinct note AND updates baseline locally.
  await network(a,true);
  await add(a,'offline-A');
  await js(a, async () => {
    const n = notes().list.find(x => x.title === 'baseline');
    await notes().updateNote(Object.assign({}, n, { content: '<p>baseline-from-A</p>' }));
    return true;
  });
  await sleep(6000);
  const beforeDisk = await disk(a);
  assert.ok(beforeDisk.titles.includes('offline-A') && beforeDisk.pending.includes('note'));
  await a.close();
  // Device B stays online and adds another distinct note.
  await add(b,'online-B');
  await until(async () => (await titles()).includes('online-B'), '设备 B 的并发笔记');
  await ready(b);
  // Device A reopens online: must auto-merge BOTH notes with no modal and upload merged result.
  const reopened = await open();
  await until(async () => {
    const t = await titles();
    return t.includes('offline-A') && t.includes('online-B');
  }, '并发离线笔记自动合并上传', 30000);
  await ready(reopened);
  const stateA = await state(reopened);
  await reload(b);
  await until(async () => {
    const t = (await state(b)).titles;
    return t.includes('offline-A') && t.includes('online-B');
  }, '设备 B 拉取合并后的笔记', 25000);
  const cloudNotes = (await cloud('note'))?.list || [];
  const cloudTitles = cloudNotes.map(n => n.title);
  const baselineContent = cloudNotes.find(n => n.title === 'baseline')?.content || '';
  const stateB = await state(b);
  const hasBoth = list => list.includes('offline-A') && list.includes('online-B') && list.includes('baseline');
  return {
    pass: !stateA.modal && hasBoth(stateA.titles) && hasBoth(stateB.titles) && hasBoth(cloudTitles) && baselineContent.includes('baseline-from-A') && reopened.exceptions.length === 0,
    evidence: { modal: stateA.modal, stateA: stateA.titles, stateB: stateB.titles, cloudTitles, baselineContent, exceptions: reopened.exceptions.length },
  };
}
async function skipped(ctx) {
  const {a,b} = await pair(ctx);
  const {titles,ready,ids} = ctx;
  await add(a,'from-A');
  await until(async () => (await titles()).includes('from-A'),'设备 A 的新增笔记');
  await toggle(b,ctx);
  const beforeReload = await state(b);
  assert.ok((await titles()).includes('from-A'),'改设置时云端必须仍有 A 的笔记');
  await sleep(4200);
  const mark = b.requests.length;
  await reload(b);
  await sleep(4400);
  const requests = b.requests.slice(mark).filter(x=>x.includes('/v2/sync/')).map(x=>new URL(x).pathname);
  const seenAfterReload = (await state(b)).titles.includes('from-A');
  await add(b,'from-B');
  await until(async () => (await titles()).includes('from-B'),'设备 B 的新增笔记');
  await ready(b);
  const history = await Promise.all((await ids()).map(id=>titles(id)));
  return {pass:seenAfterReload && history[0].includes('from-A') && history[0].includes('from-B'),
    evidence:{beforeReload:beforeReload.titles,requests,seenAfterReload,cloudTitlesNewestFirst:history}};
}
async function failedPaste({client,cloud,ready,service}) {
  const {p} = await client(useExt);
  const original = 'alpha SAVED TEXT omega';
  await add(p,original);
  await sleep(750);
  await panel(p);
  await ready(p);
  const content = async () => (await cloud()).list.find(x=>x.title===original)?.content;
  const before = await content();
  assert.ok(before.includes('SAVED TEXT'));
  const selected = await js(p, async () => {
    const dt = new DataTransfer();
    dt.items.add(await __img.file('paste.png','red',300,100));
    box().focus();
    const t = box().querySelector('p').firstChild;
    const range = new Range();
    range.setStart(t,6); range.setEnd(t,16);
    const sel = getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    const text = sel.toString();
    t.parentNode.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true,composed:true}));
    return text;
  });
  assert.equal(selected,'SAVED TEXT');
  await until(() => service.requests().some(x => x.includes('POST /oss-upload -> 413')), '上传因配额被拒');
  await sleep(6300);
  const after = await content();
  await reload(p);
  const reopened = await p.eval('notes().checkedNote.content');
  return {pass:after===before && reopened===before,evidence:{before,selected,uploadStatus:413,after,reopened}};
}
async function images({client,dir,ready,cloud}) {
  const {p} = await client(useExt);
  await add(p,'B'); await add(p,'A');
  await sleep(900); await panel(p); await ready(p);
  const files = [await saveImage(p,path.join(dir,'1.png'),'red',300,100),
                 await saveImage(p,path.join(dir,'2.png'),'blue',400,100)];
  async function pick(title) {
    const pt = await js(p, title => {
      const root = __t.all('side-notes-item').find(el=>el.data.title===title).shadowRoot;
      const r = root.querySelector('.note-item').getBoundingClientRect();
      return {x:r.x+20,y:r.y+20};
    }, title);
    await p.click(pt.x,pt.y);
    await until(async () => await p.eval('notes().checkedNote.title')===title, '切换到 '+title);
  }
  async function drop() {
    const pt = await js(p, () => {
      const room = __t.one('note-editor').shadowRoot.querySelector('.edit-wrapper').getBoundingClientRect();
      const r = box().getBoundingClientRect(), scale = r.width/box().offsetWidth;
      return {x:Math.round(Math.min(r.right,room.right)-30*scale),y:Math.round(Math.min(r.bottom,room.bottom)-12*scale)};
    });
    for (const e of ['dragEnter','dragOver','drop']) await p.dragFiles(e,pt.x,pt.y,files);
  }
  const widths = list => Object.fromEntries(list.filter(n=>['A','B'].includes(n.title)).map(n => [
    n.title, Array.from(n.content.matchAll(/data-width="(\d+)"/g), m=>Number(m[1]))
  ]));
  assert.equal(await p.eval('notes().checkedNote.title'),'A');
  await network(p,false,1100);
  await drop();
  await p.waitFor('!!box().querySelector(".note-img-wrapper.uploading")',4000,'第一张图片上传中');
  await pick('B');
  await sleep(6700);
  await network(p,false);
  await sleep(5500);
  const snapshot = widths((await cloud()).list);
  const local = widths(await p.eval('notes().list.map(n=>({title:n.title,content:n.content}))'));
  await pick('A'); await sleep(600); await drop();
  await until(async () => (await p.eval('box().querySelectorAll(".note-img-wrapper:not(.uploading)").length'))>=local.A.length+2,'不切换笔记的对照组');
  await sleep(650);
  const control = widths(await p.eval('notes().list.map(n=>({title:n.title,content:n.content}))')).A.slice(-2);
  assert.deepEqual(control,[300,400]);
  const singleFile = [await saveImage(p,path.join(dir,'single.png'),'green',250,100)];
  async function dropFiles(list) {
    const pt = await js(p, () => {
      const room = __t.one('note-editor').shadowRoot.querySelector('.edit-wrapper').getBoundingClientRect();
      const r = box().getBoundingClientRect(), scale = r.width/box().offsetWidth;
      return {x:Math.round(Math.min(r.right,room.right)-30*scale),y:Math.round(Math.min(r.bottom,room.bottom)-12*scale)};
    });
    for (const e of ['dragEnter','dragOver','drop']) await p.dragFiles(e,pt.x,pt.y,list);
  }
  await pick('A'); await sleep(400);
  const beforeSingleCount = widths(await p.eval('notes().list.map(n=>({title:n.title,content:n.content}))')).A.length;
  await network(p,false,1100);
  await dropFiles(singleFile);
  await p.waitFor('!!box().querySelector(".note-img-wrapper.uploading")',4000,'单图上传中');
  await pick('B');
  await sleep(4500);
  await network(p,false);
  await sleep(5500);
  const singleLocal = widths(await p.eval('notes().list.map(n=>({title:n.title,content:n.content}))'));
  const singleCloud = widths((await cloud()).list);
  const ok = result => result.B.length===0 && result.A.join(',')==='300,400';
  const okSingle = result => result.B.length===0 && result.A.length===beforeSingleCount+1 && result.A.at(-1)===250;
  return {pass:ok(snapshot) && ok(local) && okSingle(singleLocal) && okSingle(singleCloud) && p.exceptions.length===0,
    evidence:{droppedOnA:[300,400],local,cloud:snapshot,control,singleLocal,singleCloud,exceptions:p.exceptions.length}};
}

async function profile({client,api,email}) {
  const {p} = await client(useExt);
  await js(p, async () => {
    await __d.openDrawer();
    const card = __t.all('*').find(el=>typeof el.openProfile==='function' && el.store===account());
    card.openProfile();
    return true;
  });
  await p.waitFor("__t.all('user-profile').some(el=>__t.visible(el))",8000,'账号资料');
  await sleep(1100);
  const before = await js(p, email => {
    const el = __t.all('user-profile').find(x=>__t.visible(x)).shadowRoot;
    const read = {hasEmail:account().userInfo.email===email,
      passwordVisible:__t.all('.item-password').some(x=>__t.visible(x))};
    el.querySelector('.info-content .item-op').click();
    return read;
  },email);
  await p.waitFor("__t.all('i-userinput[name=username]').some(el=>__t.visible(el))",7000,'昵称输入框');
  await sleep(550);
  await js(p, async () => {
    const field = __t.all('i-userinput[name=username]').find(el=>__t.visible(el));
    const input = field.shadowRoot.querySelector('input');
    input.focus();
    input.value = 'NewNick';
    input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
    await new Promise(ok=>setTimeout(ok,220));
    field.getRootNode().querySelector('.footer infinito-button[primary]').click();
    return true;
  });
  await sleep(900);
  const serverSaved = (await api('user/get_user_profile')).data.name==='NewNick';
  const ui = await js(p, () => ({
    updated:account().userInfo.name==='NewNick',
    errors:__t.all('i-bubble').filter(b=>b.type==='error').map(b=>b.text)
  }));
  await reload(p);
  const afterReload = await p.eval("account().userInfo.name==='NewNick'");
  return {pass:before.hasEmail && before.passwordVisible && serverSaved && ui.updated && !ui.errors.length && afterReload,
    evidence:{before,serverSaved,ui,afterReload}};
}
async function firstBackup({client,service}) {
  const {p,url} = await client(true,false);
  await add(p,'before-registration');
  await sleep(1500);
  assert.ok((await state(p)).titles.includes('before-registration'));
  await p.send('Page.navigate',{url:new URL('/user-register/index.html',url).href});
  await sleep(950);
  await p.waitFor('!!document.getElementById("register-form")',8000,'注册表单');
  await js(p, () => {
    document.getElementById('email').value='fresh-'+Date.now()+'@example.com';
    document.getElementById('password').value='Test1234';
    document.getElementById('confirm').value='Test1234';
    document.getElementById('register-form').requestSubmit();
    return true;
  });
  await sleep(2700);
  await boot(p);
  await p.waitFor('!!(account().isLogin && account().userInfo.uid)',15000,'自动登录');
  const count = async () => {
    const token = await p.eval('account().token');
    const json = await fetch(service.base+'/v2/sync/list',{headers:{Authorization:'Bearer '+token}}).then(r=>r.json());
    assert.equal(json.code,0);
    return json.meta.auto.length;
  };
  await sleep(10000);
  const afterRegister = await count();
  await reload(p);
  await sleep(9000);
  const afterReload = await count();
  const stillOnDevice = (await state(p)).titles.includes('before-registration');
  await add(p,'new-edit');
  await sleep(6200);
  const afterEdit = await count();
  return {pass:stillOnDevice && afterRegister>0 && afterReload>0 && afterEdit>0,
    evidence:{stillOnDevice,afterRegister,afterReload,afterEdit}};
}

async function sameBrowser({client,titles,ready,ids}) {
  const {p:a,open} = await client(useExt);
  await add(a,'baseline');
  await sleep(8800);
  await ready(a);
  const b = await open();
  await sleep(5200);
  assert.ok((await state(b)).titles.includes('baseline'));
  const registrations = await b.eval('navigator.serviceWorker?.getRegistrations().then(r=>r.length) ?? null');
  await a.front(); await add(a,'saved-in-A');
  await until(async () => (await titles()).includes('saved-in-A'),'第一个标签上传');
  await sleep(5600); await b.front(); await sleep(1600);
  const tabBeforeEdit = (await state(b)).titles;
  const diskBeforeEdit = (await disk(b)).titles;
  const cloudBeforeEdit = await titles();
  assert.ok(diskBeforeEdit.includes('saved-in-A') && cloudBeforeEdit.includes('saved-in-A'));
  await add(b,'saved-in-B');
  await until(async () => (await titles()).includes('saved-in-B'),'第二个标签上传');
  await sleep(4600);
  const diskAfterEdit = (await disk(b)).titles;
  await reload(a); await reload(b);
  await sleep(4300);
  const reopened = [(await state(a)).titles,(await state(b)).titles];
  const history = await Promise.all((await ids()).map(id=>titles(id)));
  const both = list => list.includes('saved-in-A') && list.includes('saved-in-B');
  return {pass:both(diskAfterEdit) && reopened.every(both) && both(history[0]),
    evidence:{serviceWorkerRegistrations:registrations,tabBeforeEdit,diskBeforeEdit,cloudBeforeEdit,diskAfterEdit,reopened,cloudTitlesNewestFirst:history}};
}

async function pickNote(p, title) {
  const pt = await js(p, title => {
    const item = __t.all('side-notes-item').find(el => el.data.title === title).shadowRoot.querySelector('.note-item');
    const r = item.getBoundingClientRect();
    return {x: r.x + 20, y: r.y + 20};
  }, title);
  await p.click(pt.x, pt.y);
  await until(async () => await p.eval('notes().checkedNote.title') === title, '切换到 ' + title, 4500);
}

async function selectionOnly(ctx) {
  const {a,b} = await pair(ctx, true);
  const {titles,ids,service,ready} = ctx;
  await panel(b);
  const initially = await b.eval('notes().checkedNote.title');
  assert.ok((await state(b)).titles.length >= 2);
  const other = (await state(b)).titles.find(t => t && t !== initially);
  assert.ok(other, '应存在另一条有标题的笔记');
  await add(a, 'new-on-A');
  await until(async () => (await titles()).includes('new-on-A'), '设备 A 新增');
  await ready(a); await sleep(950);
  const before = await titles(), bBefore = (await state(b)).titles;
  const content = () => b.eval('notes().list.map(n=>[n.title,n.content])');
  const localBefore = await content(), mark = service.requests().length;
  await pickNote(b, other);
  await sleep(6500);
  const localAfter = await content();
  const calls = service.requests().slice(mark).filter(l => l.includes('/sync/token?')).map(l => l.split('keys=').at(-1).split(' ')[0]);
  const history = await Promise.all((await ids()).map(id => titles(id)));
  await reload(a); await sleep(4500);
  const aAfter = (await state(a)).titles;
  const rolling = [];
  for (let pass = 1; pass <= 2; pass++) {
    await toggle(b, ctx); await sleep(650);
    rolling.push(await Promise.all((await ids()).map(id => titles(id))));
  }
  const autoHasNew = rolling.at(-1).some(batch => batch.includes('new-on-A'));
  const manualCount = (await ctx.api('sync/list')).meta.manual.length;
  return {
    pass: autoHasNew && history[0].includes('new-on-A') && aAfter.includes('new-on-A'),
    evidence: {initially, selected: other, cloudBefore: before, bBefore,
      oldTitlesAndBodiesUnchanged: localBefore.every(row => localAfter.some(n => n[0] === row[0] && n[1] === row[1])),
      calls, history, aAfter, rolling, autoHasNew, manualCount},
  };
}

async function onlineWithoutReload(ctx) {
  const {a,b} = await pair(ctx);
  const {titles,ready,ids} = ctx;
  await network(a, true);
  await add(a, 'offline-new');
  await sleep(6500);
  const local = await disk(a);
  assert.ok(local.pending.includes('note'));
  await add(b, 'other-device');
  await until(async () => (await titles()).includes('other-device'), '另一设备备份');
  await ready(b);
  await network(a, false);
  await sleep(12000);
  const justOnline = await state(a), firstCloud = await titles();
  await add(a, 'new-after-reconnect');
  await until(async () => (await titles()).includes('new-after-reconnect'), '重新联网后继续编辑');
  await sleep(1000);
  const history = await Promise.all((await ids()).map(id => titles(id)));
  await reload(b); await sleep(4000);
  const bAfter = (await state(b)).titles;
  const shouldKeep = ['offline-new', 'other-device', 'new-after-reconnect'];
  return {
    pass: shouldKeep.every(t => history[0].includes(t) && bAfter.includes(t)),
    evidence: {offline: local.titles, queued: local.pending, firstCloud, localOnReconnect: justOnline.titles, pendingOnReconnect: justOnline.pending, history, bAfter},
  };
}

async function loginTwo(ctx) {
  const {client,service,cloud,ids,email,password} = ctx;
  const {p:a,open} = await client(useExt, false);
  const b = await open();
  await sleep(2600); await a.front();
  const observe = async p => js(p, () => {
    const start = Date.now();
    window.loginState = () => {
      const s = __IPS._.sync().sync;
      return {login: !!account().isLogin, on: s.isOpenSync, ready: s.isRecovered, modal: !!__t.one('modal-first-sync')?.show,
        pending: [...s.autoBackupPipe.websocketKeys], busy: s.autoSyncing, notes: notes().list.map(n => n.title)};
    };
    window.logins = [];
    let prev = '';
    window.sampleTimer = setInterval(() => {
      const h = loginState();
      const val = JSON.stringify(h);
      if (val !== prev) { logins.push({ms: Date.now() - start, ...h}); prev = val; }
    }, 15);
    return true;
  });
  await observe(a);
  await observe(b);
  async function snapshot() {
    const readings = await Promise.all([a, b].map(p => p.eval('loginState()')));
    const count = (await ids()).length;
    return {tabs: readings, count, titles: count ? ((await cloud())?.list || []).map(x => x.title) : []};
  }
  const start = service.requests().length;
  await js(a, async (email, password) => { await account().login({type: 'email', account: email, password}); return true; }, email, password);
  await a.waitFor('!!(account().isLogin&&account().userInfo.uid)', 20000, '账号登录');
  await sleep(12500);
  const initial = await snapshot();
  await add(a, 'after-login'); await sleep(9200);
  const edited = await snapshot();
  const events = await Promise.all([a, b].map(p => p.eval('clearInterval(sampleTimer);logins.slice(0,12)')));
  const syncCalls = service.requests().slice(start).filter(u => u.includes('/sync/token') || u.includes('/sync/done')).map(u => u.split('?')[0]);
  await b.close();
  await sleep(4300);
  const afterClose = (await ids()).length;
  await reload(a); await sleep(11500);
  const count = (await ids()).length;
  const afterReload = {count, titles: count ? ((await cloud())?.list || []).map(x => x.title) : [], local: await state(a)};
  delete afterReload.local.base;
  return {
    pass: initial.count > 0 && edited.titles.includes('after-login'),
    evidence: {initial, edited, events, syncCalls, afterClose, afterReload},
  };
}

async function deleteWhileOffline(ctx) {
  const {a,b,open} = await pair(ctx);
  const {titles,ready,ids} = ctx;
  await network(a, true);
  await js(a, () => { const n = notes().list.find(n => n.title === 'baseline'); notes().delete(n.id); return true; });
  await sleep(6000);
  const local = await disk(a);
  assert.ok(!local.titles.includes('baseline') && local.pending.includes('note'));
  await a.close();
  await add(b, 'other-B');
  await until(async () => (await titles()).includes('other-B'), 'B 的新笔记');
  await ready(b);
  const otherCloud = await titles();
  const reopened = await open(); await sleep(8400);
  const after = await state(reopened);
  const history = await Promise.all((await ids()).map(id => titles(id)));
  await reload(b); await sleep(3500);
  const bAfter = (await state(b)).titles;
  return {
    pass: !after.titles.includes('baseline') && !history[0].includes('baseline') && history[0].includes('other-B'),
    evidence: {before: local.titles, pending: local.pending, otherCloud, after: after.titles, modal: after.modal, history, bAfter},
  };
}

async function onlineDelete(ctx) {
  const {a,b,open} = await pair(ctx);
  const {titles,ready,ids} = ctx;
  await network(a, true);
  await add(a, 'offline-new');
  await sleep(6100);
  const local = await disk(a);
  assert.ok(local.titles.includes('offline-new') && local.pending.includes('note'));
  await a.close();
  await js(b, () => { const n = notes().list.find(n => n.title === 'baseline'); notes().delete(n.id); return true; });
  await until(async () => (await titles()).length > 0 && !(await titles()).includes('baseline'), 'B 已备份删除');
  await ready(b);
  const otherCloud = await titles();
  const reopened = await open(); await sleep(8500);
  const after = await state(reopened);
  const history = await Promise.all((await ids()).map(id => titles(id)));
  await reload(b); await sleep(3500);
  const bAfter = (await state(b)).titles;
  return {
    pass: [after.titles, history[0], bAfter].every(list => !list.includes('baseline') && list.includes('offline-new')),
    evidence: {before: local.titles, pending: local.pending, otherCloud, after: after.titles, modal: after.modal, history, bAfter},
  };
}

async function mergeExtras(ctx) {
  const {a,b,open} = await pair(ctx);
  const {cloud,ready} = ctx;
  const cloudView = async () => {
    const n = (await cloud()).list;
    const todo = (await cloud('todo')).todoList;
    const first = n.find(x => x.title === 'baseline');
    return {notes: n.map(x => x.title), baselinePinned: !!first?.sticky, baseDate: first?.updatetime,
      todo: todo.map(x => x.text), done: todo.filter(x => x.done).map(x => x.text)};
  };
  const local = p => js(p, () => {
    const todo = __IPS._.sync().stores.find(s => s.backupFileKey === 'todo').todoList;
    return {notes: notes().list.map(x => x.title), baselinePinned: !!notes().list.find(x => x.title === 'baseline')?.sticky,
      todo: todo.map(x => x.text), done: todo.filter(x => x.done).map(x => x.text)};
  });
  await js(b, async () => {
    const todo = __IPS._.sync().stores.find(s => s.backupFileKey === 'todo');
    await todo.addTodo('old-task'); await todo.addTodo('finish-me'); return true;
  });
  await until(async () => (await cloudView()).todo.includes('finish-me'), '待办基准');
  await ready(b);
  await reload(a); await sleep(4200);
  assert.ok((await local(a)).todo.includes('old-task'));
  const before = await cloudView();
  await network(a, true);
  await add(a, 'offline-other-note');
  await js(a, async () => { await __IPS._.sync().stores.find(s => s.backupFileKey === 'todo').addTodo('local-task'); return true; });
  await sleep(6500);
  const pending = (await disk(a)).pending;
  assert.ok(pending.includes('note') && pending.includes('todo'));
  await a.close();
  await js(b, async () => {
    const todo = __IPS._.sync().stores.find(s => s.backupFileKey === 'todo');
    notes().setTop(notes().list.find(n => n.title === 'baseline').id);
    todo.deleteTodo(todo.todoList.find(n => n.text === 'old-task').todoId);
    await todo.toggleTodo(todo.todoList.find(n => n.text === 'finish-me').todoId);
    await todo.addTodo('online-task'); return true;
  });
  await until(async () => {
    const v = await cloudView();
    return v.baselinePinned && !v.todo.includes('old-task') && v.done.includes('finish-me') && v.todo.includes('online-task');
  }, 'B 的删除、完成和置顶');
  await ready(b);
  const committed = await cloudView();
  const sameBaseDate = before.baseDate === committed.baseDate;
  delete before.baseDate; delete committed.baseDate;
  const reopened = await open(); await sleep(10500);
  const merged = await cloudView(); delete merged.baseDate;
  const aAfter = await local(reopened);
  await reload(b); await sleep(4500);
  const bAfter = await local(b);
  return {
    pass: [merged, aAfter, bAfter].every(v => v.baselinePinned && !v.todo.includes('old-task') &&
      v.todo.includes('local-task') && v.todo.includes('online-task') && v.done.includes('finish-me') &&
      v.notes.includes('offline-other-note')),
    evidence: {before, pending, committed, sameBaseDate, merged, aAfter, bAfter},
  };
}

const selectAndPaste = p => js(p, async () => {
  const data = new DataTransfer();
  data.items.add(await __img.file('paste.png', 'red', 300, 100));
  box().focus();
  const t = box().querySelector('p').firstChild;
  const r = new Range(); r.setStart(t, 6); r.setEnd(t, 16);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const text = s.toString();
  t.parentNode.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true, composed: true}));
  return text;
});

function shapeHtml(content) {
  const html = String(content || '');
  return {
    text: html.replace(/<[^>]*>/g, ''),
    hasLocalLink: html.includes('blob:'),
    loading: html.includes('uploading'),
    pictures: (html.match(/note-img-wrapper/g) || []).length,
  };
}

async function interruptedPaste(ctx) {
  const {client,ready,cloud} = ctx;
  const {p,open} = await client(useExt);
  const name = 'alpha SAVED TEXT omega';
  await add(p, name); await sleep(800); await panel(p); await ready(p); await sleep(3300);
  const content = async () => (await cloud()).list.find(x => x.title === name).content;
  const original = shapeHtml(await content());
  assert.ok(original.text.includes('SAVED TEXT'));
  await network(p, false, 2000);
  assert.equal(await selectAndPaste(p), 'SAVED TEXT');
  await p.waitFor("!!box().querySelector('.uploading')", 4500, '图片开始上传');
  await p.insertText('ADDED');
  await sleep(640);
  const editing = shapeHtml(await p.eval('notes().checkedNote.content'));
  const pending = await p.eval("!!box().querySelector('.uploading')");
  assert.ok(editing.text.includes('ADDED') && pending, '打字必须发生在上传过程中');
  await p.close();
  await sleep(1500);
  const page = await open();
  await sleep(9500);
  const after = shapeHtml(await page.eval('notes().checkedNote.content'));
  const saved = shapeHtml(await content());
  await reload(page); await panel(page);
  const reopened = shapeHtml(await page.eval('box().innerHTML'));
  const images = await page.eval("Array.from(box().querySelectorAll('.main-img'),n=>n.naturalWidth)");
  const {p:second} = await client(false);
  await sleep(3300);
  await js(second, name => {
    const n = notes().list.find(n => n.title === name);
    if (!n) throw Error('第二台设备缺少新笔记');
    notes().updateId(n.id); return true;
  }, name);
  await panel(second); await sleep(1200);
  const onNewDevice = shapeHtml(await second.eval('box().innerHTML'));
  const independentWidths = await second.eval("Array.from(box().querySelectorAll('.main-img'),n=>n.naturalWidth)");
  return {
    pass: independentWidths.every(n => n > 0) &&
      [after, saved, reopened, onNewDevice].every(x => !x.hasLocalLink && !x.loading && x.text.includes('ADDED') && (x.text.includes('SAVED TEXT') || x.pictures > 0)),
    evidence: {original, editing, after, saved, reopened, images, onNewDevice, independentWidths},
  };
}

async function switchSelected(ctx) {
  const {client,ready,cloud} = ctx;
  const {p} = await client(useExt);
  const name = 'alpha SAVED TEXT omega';
  await add(p, 'B'); await add(p, name); await sleep(750); await panel(p); await ready(p);
  const content = async () => (await cloud()).list.find(n => n.title === name).content;
  const reduced = html => html.replace(/<span class="note-img-wrapper"[^>]*>.*?<\/span>/g, '[图片]').replace(/<[^>]*>/g, '');
  const before = reduced(await content());
  await network(p, false, 1300);
  assert.equal(await selectAndPaste(p), 'SAVED TEXT');
  await p.waitFor("!!box().querySelector('.uploading')", 4000, '图片上传开始');
  const whilePending = await p.eval('box().innerText');
  await pickNote(p, 'B');
  await sleep(6200); await network(p, false); await sleep(6200);
  const saved = reduced(await content());
  const other = reduced((await cloud()).list.find(n => n.title === 'B').content);
  await pickNote(p, name); await sleep(800);
  const reopened = reduced(await p.eval('box().innerHTML'));
  return {
    pass: saved === 'alpha [图片] omega' && reopened === saved && other === 'B',
    evidence: {before, whilePending, saved, other, reopened},
  };
}

async function cancelInFlight(ctx) {
  const {client,ready,cloud} = ctx;
  const {p} = await client(useExt);
  const name = 'alpha SAVED TEXT omega';
  await add(p, name); await sleep(750); await panel(p); await ready(p);
  const content = async () => shapeHtml((await cloud()).list.find(n => n.title === name).content);
  const original = await content();
  await network(p, false, 1400);
  assert.equal(await selectAndPaste(p), 'SAVED TEXT');
  await p.waitFor("!!box().querySelector('.uploading')", 5000, '图片开始上传');
  await js(p, () => {
    const sel = getSelection(), r = new Range();
    r.selectNodeContents(box()); sel.removeAllRanges(); sel.addRange(r); return true;
  });
  await p.insertText('ONLY TEXT'); await sleep(580);
  const replaced = shapeHtml(await p.eval('box().innerHTML'));
  assert.equal(replaced.pictures, 0); assert.ok(replaced.text.includes('ONLY TEXT'));
  await sleep(6400); await network(p, false); await sleep(5900);
  const saved = await content();
  await reload(p); await panel(p);
  const reopened = shapeHtml(await p.eval('box().innerHTML'));
  return {
    pass: [saved, reopened].every(v => v.text.includes('ONLY TEXT') && v.pictures === 0),
    evidence: {original, replaced, saved, reopened},
  };
}

let weatherProvider = null;
let weatherOutage = false;
async function ensureWeatherProvider() {
  if (weatherProvider) return weatherProvider.base;
  const sample = () => {
    const time = Array.from({length: 7}, (_, i) => new Date(Date.now() + i * 86400000).toISOString().slice(0, 10));
    return {
      time,
      weathercode: time.map(() => 2),
      temperature_2m_max: time.map(() => 19),
      temperature_2m_min: time.map(() => 12),
      windspeed_10m_max: time.map(() => 8),
      winddirection_10m_dominant: time.map(() => 15),
    };
  };
  const srv = http.createServer((req, res) => {
    if (weatherOutage) { res.writeHead(503); res.end(); return; }
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname !== '/v1/forecast') { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({timezone: 'Asia/Shanghai', daily: sample()}));
  });
  await new Promise((ok, fail) => srv.once('error', fail).listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + srv.address().port;
  weatherProvider = {srv, base};
  return base;
}

async function weatherChecks(ctx) {
  weatherOutage = false;
  try {
    const {a,b} = await pair(ctx);
    const {cloud,ready,ids,service} = ctx;
    const cities = async p => js(p, () => __IPS._.sync().stores.find(s => s.backupFileKey === 'weather').list.map(w => w && [w.name, w.cid]));
    const cloudNow = async () => ((await cloud('weather'))?.list || []).map(x => x && [x.name, x.cid]);
    const city = '101280601', cityName = '深圳';
    const before = await cities(a);
    await js(a, async (city, cityName) => {
      const w = __IPS._.sync().stores.find(s => s.backupFileKey === 'weather');
      await w.addCity(city, cityName); return true;
    }, city, cityName);
    await until(async () => (await cloudNow()).some(x => x?.[1] === city), '深圳备份');
    await ready(a);
    const cloudSaved = await cloudNow(), beforeB = await cities(b);
    const mark = service.requests().length;
    await reload(b); await sleep(6400);
    const afterB = await cities(b);
    const calls = service.requests().slice(mark).filter(t => t.includes('/weather/forecast') || t.includes('/sync/download_url')).map(t => t.replace(/[0-9]{11,}/g, '<id>'));
    const cloudAfterB = await cloudNow();
    const firstId = (await ids())[0];
    await js(b, () => { __IPS._.sync().stores.find(s => s.backupFileKey === 'weather').changeUnit(); return true; });
    await until(async () => (await ids())[0] !== firstId, '切换温度单位后备份');
    await sleep(2200);
    const afterUnitChange = await cloudNow();
    await reload(a); await sleep(4200);
    const aAfter = await cities(a);
    return {
      pass: [afterB, afterUnitChange, aAfter].every(list => list.some(x => x?.[1] === city)),
      evidence: {before, beforeB, cloudSaved, afterB, cloudAfterB, calls, afterUnitChange, aAfter},
    };
  } finally {
    weatherOutage = false;
  }
}

async function weatherAge(ctx) {
  weatherOutage = false;
  try {
    const {service,client} = ctx;
    const {p} = await client(useExt);
    const city = '101280601';
    const feed = () => fetch(service.base + '/weather/forecast?cid=' + city).then(r => r.json());
    const fresh = await feed();
    assert.ok(fresh.forecast.items.length === 7 && fresh.stale === false);
    const root = fs.realpathSync(service.data);
    const tmpBase = fs.realpathSync(localTemp);
    if (!root.startsWith(tmpBase + path.sep) || !/inf-e2e-[\w-]+$/.test(path.basename(root))) {
      throw Error('预期全新的本机临时目录: ' + root);
    }
    const {DatabaseSync} = await import('node:sqlite');
    const db = new DatabaseSync(path.join(root, 'backend.db'));
    const when = Date.now() - 2 * 3600 * 1000;
    try {
      const key = 'weather:forecast:v3:' + city;
      const row = JSON.parse(db.prepare('SELECT value FROM kv WHERE key=?').get(key).value);
      row.ts = when;
      db.prepare('UPDATE kv SET value=? WHERE key=?').run(JSON.stringify(row), key);
    } finally { db.close(); }
    weatherOutage = true;
    const stale = await feed();
    assert.equal(stale.updatedAt, when);
    assert.equal(stale.stale, true);
    await js(p, async city => {
      const w = __IPS._.sync().stores.find(s => s.backupFileKey === 'weather');
      await w.addCity(city, '深圳'); return true;
    }, city);
    const visible = await js(p, async () => {
      const icon = __d.byUrl('infinity://weather'); if (!icon) return 'no icon';
      const where = __IPS._.locate(__d.deps().siteStore.sites, icon.id);
      document.querySelector('newtab-main').toPage(where.indexs[0]);
      await new Promise(ok => setTimeout(ok, 700));
      __d.fire(__d.section(__d.iconEl(icon.id)), 'click');
      await new Promise(ok => setTimeout(ok, 1600));
      const side = __t.one('side-weather');
      return side?.shadowRoot?.querySelector('.last_time_update span')?.innerText || null;
    });
    const app = await js(p, () => {
      const w = __IPS._.sync().stores.find(s => s.backupFileKey === 'weather');
      const item = w.list.find(x => x.cid === '101280601');
      return {lastUpdated: w.lastUpdated, keys: Object.keys(item || {}), stale: item?.stale || false, updatedAt: item?.updatedAt || null};
    });
    const ageMinutes = Math.round((Date.now() - when) / 60000);
    const displayAgeMinutes = Math.round((Date.now() - app.lastUpdated) / 60000);
    return {
      pass: displayAgeMinutes >= 119 && app.stale === true && app.updatedAt === when,
      evidence: {serverStale: stale.stale, ageMinutes, displayAgeMinutes, keys: app.keys, clientStale: app.stale, clientHasSourceTime: !!app.updatedAt, visible},
    };
  } finally {
    weatherOutage = false;
  }
}

const cases = {
  'offline-2': {fn: ctx => offline(2, ctx)},
  'offline-3': {fn: ctx => offline(3, ctx)},
  'offline-merge': {fn: offlineMerge},
  'skipped': {fn: skipped},
  'tabs': {fn: sameBrowser},
  'paste': {fn: failedPaste, env: {UPLOAD_QUOTA_MB: '0.0001'}},
  'images': {fn: images},
  'profile': {fn: profile},
  ...(useExt ? {'first-backup': {fn: firstBackup}} : {}),
  'selection': {fn: selectionOnly},
  'reconnect': {fn: onlineWithoutReload},
  'login-tabs': {fn: loginTwo},
  'deletion': {fn: deleteWhileOffline},
  'online-delete': {fn: onlineDelete},
  'extras': {fn: mergeExtras},
  'interrupted': {fn: interruptedPaste},
  'replacement': {fn: switchSelected},
  'clear-pending': {fn: cancelInFlight},
  'weather': {fn: weatherChecks, needsWeather: true},
  'age': {fn: weatherAge, needsWeather: true},
};

async function main() {
  if (only?.some(k => !Object.hasOwn(cases, k))) {
    console.error('可用项目 ' + Object.keys(cases).join(','));
    process.exitCode = 2;
    return;
  }
  try {
    for (const [name, spec] of Object.entries(cases)) {
      if (only && !only.includes(name)) continue;
      console.error('检查 ' + name);
      try {
        const env = Object.assign({}, spec.env || {});
        if (spec.needsWeather) {
          env.WEATHER_UPSTREAM = 'on';
          env.WEATHER_UPSTREAM_BASE = await ensureWeatherProvider();
        }
        let result;
        await withServer(async ctx => { result = await spec.fn(ctx); }, env);
        results.push({name, status: result.pass ? 'PASS' : 'FAIL', evidence: result.evidence});
      } catch (e) {
        results.push({name, status: 'ERROR', reason: String(e.message).split('\n')[0].slice(0, 200)});
      }
      console.error(results.at(-1).status, results.at(-1).reason || '');
    }
    let commit = null;
    try { commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(); } catch {}
    console.log(JSON.stringify({version: fs.readFileSync(path.join(repo, 'VERSION'), 'utf8').trim(), commit, node: process.version, secondClient: useExt ? 'extension' : 'web', results}, null, 2));
    process.exitCode = results.some(r => r.status === 'ERROR') ? 2 : results.some(r => r.status === 'FAIL') ? 1 : 0;
  } finally {
    if (weatherProvider) {
      weatherProvider.srv.close();
      weatherProvider.srv.closeAllConnections();
      weatherProvider = null;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 2;
});
