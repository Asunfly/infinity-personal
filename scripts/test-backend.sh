#!/bin/bash
# End-to-end mock flow test: register -> login -> profile -> refresh ->
# sync list -> sync token -> OSS upload -> sync done -> list -> download_url -> file GET
B=http://127.0.0.1:17841
PW=$(echo -n "test1234" | md5sum | cut -d' ' -f1)
echo "password md5: $PW"

echo "== register =="
curl -s -X POST $B/v2/user/register -H 'Content-Type: application/json' \
  -d "{\"email\":\"test@mock.local\",\"password\":\"$PW\",\"repeatPassword\":\"$PW\",\"code\":\"123456\"}"
echo; echo "== login =="
LOGIN=$(curl -s -X POST $B/v2/user/login -H 'Content-Type: application/json' \
  -d "{\"email\":\"test@mock.local\",\"password\":\"$PW\"}")
echo "$LOGIN"
TOKEN=$(echo "$LOGIN" | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['token'])")
RT=$(echo "$LOGIN" | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['refreshToken'])")
echo "token: ${TOKEN:0:40}... refresh: ${RT:0:30}..."

echo "== profile (auth) =="
curl -s $B/v2/user/get_user_profile -H "Authorization: Bearer $TOKEN"
echo; echo "== profile without token (expect 3010) =="
curl -s $B/v2/user/get_user_profile
echo; echo "== refresh =="
curl -s -X POST $B/v2/refresh_token -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$RT\"}" | head -c 300
echo; echo "== sync list (empty) =="
curl -s "$B/v2/sync/list" -H "Authorization: Bearer $TOKEN"
echo; echo "== sync token (auto, note+setting) =="
STOK=$(curl -s "$B/v2/sync/token?type=auto&keys=note,setting" -H "Authorization: Bearer $TOKEN")
echo "$STOK" | head -c 600; echo
HOST=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['host'])")
# The upload key is the token's `url` (the storage key); `key` is only the
# short name the client uses to pick the payload.
KEY1=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['url'])")
KEY2=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][1]['url'])")
TS=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0].get('timestamp',''))")
TOK1=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['token'])")
TOK2=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][1]['token'])")
echo "host=$HOST key1=$KEY1 key2=$KEY2 ts=$TS"
echo "== oss upload with a forged token (expect 403) =="
echo '{"list":[]}' > /tmp/bad.json
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$HOST" -F "token=forged.bad.token" -F "key=$KEY1" -F "file=@/tmp/bad.json;type=application/json"
echo "== oss upload with a token for the wrong key (expect 403) =="
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$HOST" -F "token=$TOK2" -F "key=$KEY1" -F "file=@/tmp/bad.json;type=application/json"
echo "== oss upload note (real signed token) =="
echo '{"list":[{"title":"hello"}],"checkedId":null}' > /tmp/note.json
curl -s -X POST "$HOST" -F "token=$TOK1" -F "key=$KEY1" -F "file=@/tmp/note.json;type=application/json"
echo; echo "== oss upload setting (real signed token) =="
echo '{"setting":{"theme":"dark"}}' > /tmp/setting.json
curl -s -X POST "$HOST" -F "token=$TOK2" -F "key=$KEY2" -F "file=@/tmp/setting.json;type=application/json"
echo; echo "== sync done =="
curl -s -X POST $B/v2/sync/done -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
  -d "{\"type\":\"auto\",\"websocketkeys\":[\"note\",\"setting\"],\"keys\":[\"note\",\"setting\"],\"record_time\":$TS}"
echo; echo "== sync list (1 record) =="
curl -s "$B/v2/sync/list" -H "Authorization: Bearer $TOKEN"
echo; echo "== download_url latest =="
DL=$(curl -s "$B/v2/sync/download_url?id=latest&type=auto&keys=all" -H "Authorization: Bearer $TOKEN")
echo "$DL"
URL1=$(echo "$DL" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['url'])")
echo "== file GET (note backup) =="
curl -s "${URL1}&timestampid=$TS" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['list'][0]['title'] == 'hello', d; print('backup round-trip OK:', d)"
echo; echo "== wallpaper list =="
curl -s "$B/v2/get_wallpaper_list?client=pc&page=1" | head -c 300
echo; echo "== wallpaper list shape (items carry a rawUrl; source-aware) =="
curl -s "$B/v2/get_wallpaper_list?client=pc&page=0" | python3 -c "import json,sys; d=json.load(sys.stdin); items=d['data']['list']; assert isinstance(items,list) and len(items)>0, d; assert all(i.get('rawUrl') for i in items), items[:1]; print('wallpaper list OK', len(items), 'count', d['data'].get('count'))"
echo; echo "== wallpaper source is distinct (InfinityLandscape proxy) =="
curl -s "$B/v2/get_wallpaper_list?client=pc&source=InfinityLandscape&page=0" | python3 -c "import json,sys; d=json.load(sys.stdin); items=d['data']['list']; assert d['data'].get('count',0)>0, d; assert all(i['source']=='InfinityLandscape' and '/wallpaper/img/' in i['rawUrl'] for i in items), items[:1]; print('source list OK', d['data']['count'], 'pages', d['data']['totalPages'])"
echo; echo "== random wallpaper =="
curl -s "$B/random-wallpaper" | head -c 300
echo; echo "== weather forecast (real Open-Meteo, 7 days, today first) =="
curl -s "$B/weather/forecast?lang=zh-CN&cid=101010100" | python3 -c "
import json, sys, datetime
d = json.load(sys.stdin)
f = d['forecast']['items']
assert len(f) == 7, f
assert f[0]['time'] == datetime.date.today().isoformat(), f[0]
for day in f:
    for k in ('time','conditionCode','tmpMax','tmpMin','windScale','cond_txt_d','cond_code_d','wind_dir'):
        assert k in day and day[k] != '', (k, day)
    assert isinstance(day['tmpMax'], (int, float)) and isinstance(day['tmpMin'], (int, float)), day
print('forecast shape OK, today:', f[0])
"
echo "== weather city locate =="
curl -s "$B/weather/city/locate?lang=zh-CN" | python3 -c "
import json, sys
d = json.load(sys.stdin)['city']
assert d.get('cid') and d.get('city') and d.get('name') == d.get('city') and d.get('country'), d
print('city locate OK:', d)
"
echo "== weather city search (real geocoding) =="
curl -s "$B/weather/city/list?searchkey=%E4%B8%8A%E6%B5%B7" | python3 -c "
import json, sys
d = json.load(sys.stdin)
assert d.get('status') == 200 and len(d['cities']) > 0 and d['cities'][0]['city'] == '上海' and d['cities'][0]['name'] == '上海' and d['cities'][0]['cid'].startswith('geo:'), d
print('city search OK:', d['cities'][0])
"
echo "== bing daily wallpaper (real, local file) =="
curl -s "$B/v2/get_bing_wallpaper" | python3 -c "
import json, sys, urllib.request
d = json.load(sys.stdin)
u = d['data']['src']['rawSrc']
assert '/assets/bing/bing-' in u and u.endswith('.jpg'), u
print('bing local URL OK:', u)
"
echo; echo "== captcha token flow (real graphic captcha) =="
rm -f /tmp/cap.jar
CAPT=$(curl -s -c /tmp/cap.jar "$B/v2/verify/get_token_img")
echo "$CAPT" | head -c 300; echo
CTOK=$(echo "$CAPT" | python3 -c "import json,sys; d=json.load(sys.stdin); assert 'code' not in d['data'], 'code leaked'; print(d['data']['token'])")
echo "token: ${CTOK:0:16}... (code not in response)"
curl -s -b /tmp/cap.jar -o /tmp/cap-check.png "$B/v2/verify/get_img?token=$CTOK"
file /tmp/cap-check.png | grep -q "PNG image data, 120 x 40" && echo "captcha PNG OK (120x40)"
echo "== captcha wrong code (expect 3021) =="
curl -s -X POST $B/v2/get_register_code2 -H 'Content-Type: application/json' -d "{\"email\":\"cap@test.local\",\"code\":\"0000\",\"token\":\"$CTOK\"}"
echo; echo "== captcha right code (read from DB, expect 0 + fixed email code) =="
CCODE=$(node -e "const {DatabaseSync}=require('node:sqlite'); const d=new DatabaseSync('data/backend.db',{readOnly:true}); console.log(d.prepare('SELECT code FROM captchas WHERE token=?').get(process.argv[1]).code);" "$CTOK")
curl -s -X POST $B/v2/get_register_code2 -H 'Content-Type: application/json' -d "{\"email\":\"cap@test.local\",\"code\":\"$CCODE\",\"token\":\"$CTOK\"}"
echo; echo "== captcha reuse (expect 3021) =="
curl -s -X POST $B/v2/get_register_code2 -H 'Content-Type: application/json' -d "{\"email\":\"cap@test.local\",\"code\":\"$CCODE\",\"token\":\"$CTOK\"}"
echo; echo "== captcha cookie flow (no token param, expect 0) =="
rm -f /tmp/cap2.jar
curl -s -c /tmp/cap2.jar -o /tmp/cap2-check.png "$B/v2/verify/get_img?t=1"
CTOK2=$(python3 -c "print([l.split('\t')[-1].strip() for l in open('/tmp/cap2.jar') if 'captcha_token' in l][0])")
CCODE2=$(node -e "const {DatabaseSync}=require('node:sqlite'); const d=new DatabaseSync('data/backend.db',{readOnly:true}); console.log(d.prepare('SELECT code FROM captchas WHERE token=?').get(process.argv[1]).code);" "$CTOK2")
curl -s -b /tmp/cap2.jar -X POST $B/v2/get_register_code2 -H 'Content-Type: application/json' -d "{\"email\":\"cap2@test.local\",\"code\":\"$CCODE2\"}"
echo; echo "== area list =="
curl -s "$B/v2/phone/area_list" | head -c 200
echo; echo "== cdn real file (arrow svg) =="
curl -s -o /dev/null -w "%{http_code} %{size_download}\n" "$B/cdn/icon/assets/arrow_right.svg"
echo "== cdn fallback (weather code icon) =="
curl -s -o /dev/null -w "%{http_code} %{size_download}\n" "$B/cdn/icon/assets/weather/code_100.png"
echo "== wallpaper asset =="
curl -s -o /dev/null -w "%{http_code} %{size_download}\n" "$B/assets/wallpapers/wallpaper-1.jpg"
echo "== unknown endpoint =="
curl -s "$B/v2/nope"
echo; echo "ALL DONE"
echo "== notification list shape (data.list must be an array) =="
curl -s "$B/v2/notification/list?platform=chrome&runtimePlatform=chrome&platformVersion=157.0.0.0" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'].get('list'), list), d; print('notification list shape OK')"
echo "== notification add + list (real row, client fields) =="
NID=$(node scripts/add-notification.mjs --title "E2E test notice" --content "<p>hello from e2e</p>" | sed 's/.*id=//')
curl -s "$B/v2/notification/list" | python3 -c "
import json, sys
d = json.load(sys.stdin)
rows = d['data']['list']
row = [r for r in rows if r['id'] == $NID][0]
assert row['title'] == 'E2E test notice' and row['richtext'] == '<p>hello from e2e</p>' and row['expand'] is False, row
print('notification row OK:', row)
"
node -e "require('./src/db').db.prepare('DELETE FROM notifications WHERE id=?').run($NID)"
echo "== contact info (honest empty values) =="
curl -s "$B/v2/get_concat_info" | python3 -c "import json,sys; d=json.load(sys.stdin)['data']; assert d == {'email':'','qq':'','wechat':''}, d; print('contact OK:', d)"
echo "== collect removed (no telemetry storage) =="
node -e "require('./src/db').db.prepare(\"DELETE FROM error_reports WHERE type='e2e'\").run()"
curl -s -X POST $B/v2/collect -H 'Content-Type: application/json' -d '{"type":"e2e","user":{"uid":"u1"},"stack":"boom","info":{"a":1},"env":{"platform":"pc"}}' | python3 -c "
import json, sys
d = json.load(sys.stdin)
assert d.get('code') == 404 and 'not implemented' in d.get('message',''), d
print('collect removed OK')
"
node -e "const r=require('./src/db').db.prepare(\"SELECT type FROM error_reports WHERE type='e2e' ORDER BY id DESC LIMIT 1\").get(); if(r) throw new Error('error report still stored'); console.log('no error report stored OK')"
echo "== favicon proxy (local, not favicon.infinitynewtab.com) =="
curl -s -o /tmp/infinity-favicon.bin -w "HTTP %{http_code} bytes %{size_download}\n" "$B/favicon/github.com.png"
echo "== icon/title real fetch (example.com) =="
curl -s "$B/v2/icon/title?url=https%3A%2F%2Fexample.com%2F" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['data']['title'] == 'Example Domain', d; print('title OK:', d['data'])"
echo "== icon/title SSRF guard (loopback falls back to hostname, no fetch) =="
curl -s "$B/v2/icon/title?url=http%3A%2F%2F127.0.0.1%3A17841%2Fhealth" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['data']['title'] == '127.0.0.1', d; print('SSRF fallback OK:', d['data'])"
echo "== icon urls real fetch (github.com has real favicons) =="
curl -s "$B/v2/icon/get_icon_urls?host=github.com" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list) and len(d['data']) >= 1 and '/icon-cache/' in d['data'][0]['url'], d; print('icon urls OK:', d['data'][0])"
echo "== logo list real fetch (github.com, limit 2) =="
curl -s "$B/v2/icon/get_logo_list?host=github.com&limit=2" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list) and len(d['data']) <= 2 and '/icon-cache/' in d['data'][0]['src'], d; print('logo list OK:', d['data'])"
echo "== add search: local internal apps are searchable =="
curl -s "$B/get-icons?lang=zh-CN&page=0&type=search&keyword=%E5%8E%86%E5%8F%B2" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['success'] and d['icons'] and d['icons'][0]['url']=='infinity://history', d; print('internal history OK')"
curl -s "$B/get-icons?lang=zh-CN&page=0&type=app" | python3 -c "import json,sys; d=json.load(sys.stdin); urls={i['url'] for i in d['icons']}; need={'infinity://weather','infinity://todos','infinity://notes','infinity://settings','infinity://history','infinity://bookmarks','infinity://extension','infinity://wallpaper'}; assert need <= urls, (need-urls); print('internal apps OK count', d['count'])"
echo "== QR login honestly unsupported (no fake QR, code 4004) =="
curl -s "$B/v2/login_code/mobile_code" -H "Authorization: Bearer $TOKEN" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 4004 and 'not supported' in d['message'] and 'url' not in str(d.get('data') or ''), d; print('mobile_code unsupported OK:', d['message'][:60])"
curl -s -X POST "$B/v2/login_code/check" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d '{"code":"x","type":"login"}' | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 4004 and 'not supported' in d['message'], d; print('login_code check unsupported OK')"
echo "== wallpaper library items shape (data must be an array) =="
LIB=$(curl -s -X POST $B/v2/create_wallpaper_library -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d '{"libraryName":"test-lib","libraryId":"lib-test","wallpapers":[{"url":"http://127.0.0.1:17841/assets/wallpapers/wallpaper-1.jpg","_id":"mock-wp-1"}]}')
echo "$LIB" | head -c 200; echo
curl -s "$B/v2/get_user_wallpaper_library_items?libraryId=lib-test" -H "Authorization: Bearer $TOKEN" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list), d; assert d['data'][0]['url'], d; print('library items shape OK')"
curl -s "$B/v2/get_user_wallpaper_library_items_by_id?libraryItemsId=mock-wp-1" -H "Authorization: Bearer $TOKEN" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list), d; print('library items by_id shape OK')"
