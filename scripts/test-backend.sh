#!/usr/bin/env bash
# End-to-end backend smoke test: register -> login -> profile -> refresh ->
# sync list -> sync token -> OSS upload -> sync done -> list -> download_url -> file GET
# plus wallpaper, weather, captcha, notifications, SSRF guards, and icon/logo endpoints.
#
# Starts an isolated throwaway backend on an ephemeral loopback port with a
# temporary DATA_DIR (never talks to 127.0.0.1:17841 or mutates backend/data/).
# Set LIVE_NET=1 to additionally require live external-internet fetches
# (example.com title, github.com icon-cache, upstream wallpapers, Open-Meteo geocoding, Bing).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$REPO_ROOT/backend"
LIVE_NET="${LIVE_NET:-0}"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/inf-backend-e2e-XXXXXX")"
DATA_DIR="$TMP_DIR/data"
mkdir -p "$DATA_DIR"
SERVER_LOG="$TMP_DIR/server.log"
SERVER_PID=""

cleanup() {
  local rc=$?
  if [[ "$rc" -ne 0 && -n "${SERVER_LOG:-}" && -f "$SERVER_LOG" ]]; then
    echo "---- throwaway backend log (tail) ----" >&2
    tail -n 40 "$SERVER_LOG" >&2 || true
  fi
  if [[ -n "${SERVER_PID:-}" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [[ -n "${TMP_DIR:-}" && -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi
  exit "$rc"
}
trap cleanup EXIT

cd "$BACKEND_DIR"

PORT="$(node -e 'const net = require("node:net"); const s = net.createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });')"
B="http://127.0.0.1:${PORT}"

export DATA_DIR
export PUBLIC_BASE_URL="$B"
export B
export LIVE_NET

WALLPAPER_UPSTREAM_VAL="off"
if [[ "$LIVE_NET" == "1" ]]; then
  WALLPAPER_UPSTREAM_VAL=""
fi

PORT="$PORT" \
HOST="127.0.0.1" \
DATA_DIR="$DATA_DIR" \
PUBLIC_BASE_URL="$B" \
WALLPAPER_UPSTREAM="$WALLPAPER_UPSTREAM_VAL" \
ALLOW_REGISTER="" \
MOCK_OAUTH="" \
TRUST_PROXY="" \
JWT_SECRET="" \
ANON_UPLOAD="" \
ANON_UPLOAD_QUOTA_MB="" \
ANON_UPLOAD_MAX_KB="" \
EXTENSION_KEY="" \
WEB_DIR="$REPO_ROOT/web" \
REBUILD_DIR="$REPO_ROOT/rebuild" \
  node "$BACKEND_DIR/server.js" >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 80); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "throwaway backend exited unexpectedly" >&2
    exit 1
  fi
  if curl -sSf "$B/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.15
done
curl -sSf "$B/health" >/dev/null

echo "isolated backend: $B (DATA_DIR=$DATA_DIR, LIVE_NET=$LIVE_NET)"
PW="$(node -e 'console.log(require("node:crypto").createHash("md5").update("test1234").digest("hex"))')"
echo "password md5: $PW"

echo "== register =="
REG="$(curl -sSf -X POST "$B/v2/user/register" -H 'Content-Type: application/json' \
  -d "{\"email\":\"test@mock.local\",\"password\":\"$PW\",\"repeatPassword\":\"$PW\",\"code\":\"123456\"}")"
printf '%s' "$REG" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d; print('register OK:', d['data']['user']['uid'])"

echo "== login =="
LOGIN="$(curl -sSf -X POST "$B/v2/user/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"test@mock.local\",\"password\":\"$PW\"}")"
TOKEN="$(printf '%s' "$LOGIN" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d; print(d['data']['token'])")"
RT="$(printf '%s' "$LOGIN" | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['refreshToken'])")"
echo "token: ${TOKEN:0:40}... refresh: ${RT:0:30}..."

echo "== profile (auth) =="
curl -sSf "$B/v2/user/get_user_profile" -H "Authorization: Bearer $TOKEN" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and d['data'].get('name'), d; print('profile OK:', d['data']['name'])"

echo "== profile without token (expect 3010) =="
curl -sSf "$B/v2/user/get_user_profile" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 3010, d; print('profile unauth 3010 OK')"

echo "== refresh =="
REFRESH_OUT="$(curl -sSf -X POST "$B/v2/refresh_token" -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$RT\"}")"
printf '%s' "$REFRESH_OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and d['data'].get('token'), d; print('refresh OK')"

echo "== sync list (empty) =="
curl -sSf "$B/v2/sync/list" -H "Authorization: Bearer $TOKEN" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and d['meta']['auto'] == [], d; print('sync list empty OK')"

echo "== sync token (auto, note+setting) =="
STOK="$(curl -sSf "$B/v2/sync/token?type=auto&keys=note,setting" -H "Authorization: Bearer $TOKEN")"
echo "${STOK:0:600}"
HOST="$(printf '%s' "$STOK" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d; print(d['data'][0]['host'])")"
# The upload key is the token's `url` (the storage key); `key` is only the
# short name the client uses to pick the payload.
KEY1="$(printf '%s' "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['url'])")"
KEY2="$(printf '%s' "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][1]['url'])")"
TS="$(printf '%s' "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0].get('timestamp',''))")"
TOK1="$(printf '%s' "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['token'])")"
TOK2="$(printf '%s' "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][1]['token'])")"
echo "host=$HOST key1=$KEY1 key2=$KEY2 ts=$TS"
[[ "$HOST" == "$B/"* ]]

echo "== oss upload with a forged token (expect 403) =="
echo '{"list":[]}' > "$TMP_DIR/bad.json"
CODE_FORGED="$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$HOST" -F "token=forged.bad.token" -F "key=$KEY1" -F "file=@$TMP_DIR/bad.json;type=application/json")"
echo "HTTP $CODE_FORGED"
[[ "$CODE_FORGED" == "403" ]]

echo "== oss upload with a token for the wrong key (expect 403) =="
CODE_WRONG="$(curl -sS -o /dev/null -w "%{http_code}" -X POST "$HOST" -F "token=$TOK2" -F "key=$KEY1" -F "file=@$TMP_DIR/bad.json;type=application/json")"
echo "HTTP $CODE_WRONG"
[[ "$CODE_WRONG" == "403" ]]

echo "== oss upload note (real signed token) =="
echo '{"list":[{"title":"hello"}],"checkedId":null}' > "$TMP_DIR/note.json"
curl -sSf -X POST "$HOST" -F "token=$TOK1" -F "key=$KEY1" -F "file=@$TMP_DIR/note.json;type=application/json" \
  | python3 -c "import json,os,sys; d=json.load(sys.stdin); assert d.get('key') == sys.argv[1] and d.get('url','').startswith(os.environ['B'] + '/'), d; print('note upload OK:', d['key'])" "$KEY1"

echo "== oss upload setting (real signed token) =="
echo '{"setting":{"theme":"dark"}}' > "$TMP_DIR/setting.json"
curl -sSf -X POST "$HOST" -F "token=$TOK2" -F "key=$KEY2" -F "file=@$TMP_DIR/setting.json;type=application/json" \
  | python3 -c "import json,os,sys; d=json.load(sys.stdin); assert d.get('key') == sys.argv[1] and d.get('url','').startswith(os.environ['B'] + '/'), d; print('setting upload OK:', d['key'])" "$KEY2"

echo "== sync done =="
curl -sSf -X POST "$B/v2/sync/done" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" \
  -d "{\"type\":\"auto\",\"websocketkeys\":[\"note\",\"setting\"],\"keys\":[\"note\",\"setting\"],\"record_time\":$TS}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d; print('sync done OK')"

echo "== sync list (1 record) =="
curl -sSf "$B/v2/sync/list" -H "Authorization: Bearer $TOKEN" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and len(d['meta']['auto']) == 1, d; print('sync list 1 record OK')"

echo "== download_url latest =="
DL="$(curl -sSf "$B/v2/sync/download_url?id=latest&type=auto&keys=all" -H "Authorization: Bearer $TOKEN")"
echo "$DL"
URL1="$(printf '%s' "$DL" | python3 -c "import json,sys,os; d=json.load(sys.stdin); assert d['code'] == 0, d; u=d['data'][0]['url']; assert u.startswith(os.environ['B'] + '/'), u; print(u)")"

echo "== file GET (note backup) =="
curl -sSf "${URL1}&timestampid=$TS" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['list'][0]['title'] == 'hello', d; print('backup round-trip OK:', d)"

echo "== wallpaper list =="
WP_P1="$(curl -sSf "$B/v2/get_wallpaper_list?client=pc&page=1")"
echo "${WP_P1:0:300}"
printf '%s' "$WP_P1" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and isinstance(d['data']['list'], list), d"

echo "== wallpaper list shape (items carry a rawUrl; source-aware) =="
curl -sSf "$B/v2/get_wallpaper_list?client=pc&page=0" | python3 -c "import json,sys; d=json.load(sys.stdin); items=d['data']['list']; assert isinstance(items,list) and len(items)>0, d; assert all(i.get('rawUrl') for i in items), items[:1]; print('wallpaper list OK', len(items), 'count', d['data'].get('count'))"

echo "== wallpaper source is distinct (InfinityLandscape) =="
curl -sSf "$B/v2/get_wallpaper_list?client=pc&source=InfinityLandscape&page=0" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
assert d.get('code') == 0, d
items = d['data']['list']
assert isinstance(items, list), d
if os.environ.get('LIVE_NET') == '1':
    assert d['data'].get('count', 0) > 0, d
    assert all(i['source'] == 'InfinityLandscape' and '/wallpaper/img/' in i['rawUrl'] for i in items), items[:1]
    print('source list (live) OK', d['data']['count'], 'pages', d['data']['totalPages'])
else:
    assert d['data'].get('count') == 0 and items == [], d
    print('source list (offline distinct) OK')
"

echo "== random wallpaper =="
RAND_WP="$(curl -sSf "$B/random-wallpaper")"
echo "${RAND_WP:0:300}"
printf '%s' "$RAND_WP" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d.get('success') is True and len(d.get('data', [])) >= 1, d"

echo "== weather forecast (7 days live or honest 503 unavailable offline) =="
WF_RAW="$(curl -sS -w '\n%{http_code}' "$B/weather/forecast?lang=zh-CN&cid=101010100")"
printf '%s' "$WF_RAW" | python3 -c "
import json, os, sys, datetime
raw = sys.stdin.read()
body, code_str = raw.rsplit('\n', 1)
code = int(code_str)
d = json.loads(body)
if code == 200:
    assert d.get('source') in ('open-meteo', 'cache'), d
    assert isinstance(d.get('stale'), bool) and isinstance(d.get('updatedAt'), (int, float)), d
    f = d['forecast']['items']
    assert len(f) == 7, f
    today = datetime.date.today()
    allowed_dates = {
        (today - datetime.timedelta(days=1)).isoformat(),
        today.isoformat(),
        (today + datetime.timedelta(days=1)).isoformat(),
    }
    assert f[0]['time'] in allowed_dates, (f[0], allowed_dates)
    for day in f:
        for k in ('time','conditionCode','tmpMax','tmpMin','windScale','cond_txt_d','cond_code_d','wind_dir'):
            assert k in day and day[k] != '', (k, day)
        assert isinstance(day['tmpMax'], (int, float)) and isinstance(day['tmpMin'], (int, float)), day
    print('forecast live OK, source:', d.get('source'), 'today:', f[0])
else:
    assert os.environ.get('LIVE_NET') != '1', f'LIVE_NET=1 requires 200 forecast, got {code}: {d}'
    assert code == 503, (code, d)
    assert d.get('forecast') is None and d.get('unavailable') is True, d
    assert d.get('error') == 'weather_unavailable' and d.get('source') == 'none' and d.get('message'), d
    print('forecast offline honest 503 OK:', d)
"

echo "== weather city locate =="
curl -sSf "$B/weather/city/locate?lang=zh-CN" | python3 -c "
import json, sys
d = json.load(sys.stdin)['city']
assert d.get('cid') and d.get('city') and d.get('name') == d.get('city') and d.get('country'), d
print('city locate OK:', d)
"

echo "== weather city list (local built-in registry) =="
curl -sSf "$B/weather/city/list" | python3 -c "
import json, sys
d = json.load(sys.stdin)
assert d.get('status') == 200 and len(d['cities']) >= 8, d
assert any(c['city'] == '上海' and c['name'] == '上海' for c in d['cities']), d
print('city list local OK:', len(d['cities']), 'cities')
"

echo "== weather city search (geocoding) =="
curl -sSf "$B/weather/city/list?searchkey=%E4%B8%8A%E6%B5%B7" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
assert d.get('status') == 200 and isinstance(d.get('cities'), list), d
if os.environ.get('LIVE_NET') == '1' or len(d['cities']) > 0:
    assert len(d['cities']) > 0 and d['cities'][0]['city'] == '上海' and d['cities'][0]['name'] == '上海' and d['cities'][0]['cid'].startswith('geo:'), d
    print('city search OK:', d['cities'][0])
else:
    print('city search offline fallback OK (empty list)')
"

echo "== bing daily wallpaper (local URL) =="
BING_URL="$(curl -sSf "$B/v2/get_bing_wallpaper" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
u = d['data']['src']['rawSrc']
base = os.environ['B']
assert u.startswith(base + '/assets/') and u.endswith('.jpg'), u
if os.environ.get('LIVE_NET') == '1':
    assert '/assets/bing/bing-' in u, u
else:
    assert ('/assets/bing/bing-' in u) or ('/assets/wallpapers/' in u), u
print(u)
")"
curl -sSf -o /dev/null "$BING_URL"
echo "bing local URL OK: $BING_URL"

echo "== captcha token flow (real graphic captcha) =="
CAPT="$(curl -sSf -c "$TMP_DIR/cap.jar" "$B/v2/verify/get_token_img")"
echo "${CAPT:0:300}"
CTOK="$(printf '%s' "$CAPT" | python3 -c "import json,sys; d=json.load(sys.stdin); assert 'code' not in d['data'], 'code leaked'; print(d['data']['token'])")"
echo "token: ${CTOK:0:16}... (code not in response)"
curl -sSf -b "$TMP_DIR/cap.jar" -o "$TMP_DIR/cap-check.png" "$B/v2/verify/get_img?token=$CTOK"
file "$TMP_DIR/cap-check.png" | grep -q "PNG image data, 120 x 40"
echo "captcha PNG OK (120x40)"

echo "== captcha wrong code (expect 3021) =="
curl -sSf -X POST "$B/v2/get_register_code2" -H 'Content-Type: application/json' -d "{\"email\":\"cap@test.local\",\"code\":\"0000\",\"token\":\"$CTOK\"}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 3021, d; print('captcha wrong code 3021 OK')"

echo "== captcha right code (read from isolated DB, expect 0) =="
CCODE="$(node -e "const path=require('node:path'); const {DatabaseSync}=require('node:sqlite'); const d=new DatabaseSync(path.join(process.env.DATA_DIR,'backend.db'),{readOnly:true}); console.log(d.prepare('SELECT code FROM captchas WHERE token=?').get(process.argv[1]).code);" "$CTOK")"
curl -sSf -X POST "$B/v2/get_register_code2" -H 'Content-Type: application/json' -d "{\"email\":\"cap@test.local\",\"code\":\"$CCODE\",\"token\":\"$CTOK\"}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d; print('captcha right code OK')"

echo "== captcha reuse (expect 3021) =="
curl -sSf -X POST "$B/v2/get_register_code2" -H 'Content-Type: application/json' -d "{\"email\":\"cap@test.local\",\"code\":\"$CCODE\",\"token\":\"$CTOK\"}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 3021, d; print('captcha reuse 3021 OK')"

echo "== captcha cookie flow (no token param, expect 0) =="
curl -sSf -c "$TMP_DIR/cap2.jar" -o "$TMP_DIR/cap2-check.png" "$B/v2/verify/get_img?t=1"
CTOK2="$(python3 -c "import sys; print([l.split('\t')[-1].strip() for l in open(sys.argv[1]) if 'captcha_token' in l][0])" "$TMP_DIR/cap2.jar")"
CCODE2="$(node -e "const path=require('node:path'); const {DatabaseSync}=require('node:sqlite'); const d=new DatabaseSync(path.join(process.env.DATA_DIR,'backend.db'),{readOnly:true}); console.log(d.prepare('SELECT code FROM captchas WHERE token=?').get(process.argv[1]).code);" "$CTOK2")"
curl -sSf -b "$TMP_DIR/cap2.jar" -X POST "$B/v2/get_register_code2" -H 'Content-Type: application/json' -d "{\"email\":\"cap2@test.local\",\"code\":\"$CCODE2\"}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d; print('captcha cookie flow OK')"

echo "== area list =="
AREA_OUT="$(curl -sSf "$B/v2/phone/area_list")"
echo "${AREA_OUT:0:200}"
printf '%s' "$AREA_OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and isinstance(d['data'], list) and len(d['data']) > 0, d"

echo "== cdn real file (arrow svg) =="
read -r CODE SIZE < <(curl -sS -o /dev/null -w "%{http_code} %{size_download}\n" "$B/cdn/icon/assets/arrow_right.svg")
echo "$CODE $SIZE"
[[ "$CODE" == "200" && "$SIZE" -gt 0 ]]

echo "== cdn fallback (weather code icon) =="
read -r CODE SIZE < <(curl -sS -o /dev/null -w "%{http_code} %{size_download}\n" "$B/cdn/icon/assets/weather/code_100.png")
echo "$CODE $SIZE"
[[ "$CODE" == "200" && "$SIZE" -gt 0 ]]

echo "== wallpaper asset =="
read -r CODE SIZE < <(curl -sS -o /dev/null -w "%{http_code} %{size_download}\n" "$B/assets/wallpapers/wallpaper-1.jpg")
echo "$CODE $SIZE"
[[ "$CODE" == "200" && "$SIZE" -gt 0 ]]

echo "== unknown endpoint =="
curl -sSf "$B/v2/nope" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 404, d; print('unknown endpoint 404 OK')"

echo "== notification list shape (data.list must be an array) =="
curl -sSf "$B/v2/notification/list?platform=chrome&runtimePlatform=chrome&platformVersion=157.0.0.0" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'].get('list'), list), d; print('notification list shape OK')"

echo "== notification add + list (real row, client fields, isolated DATA_DIR) =="
NID="$(node scripts/add-notification.mjs --title "E2E test notice" --content "<p>hello from e2e</p>" | sed 's/.*id=//')"
curl -sSf "$B/v2/notification/list" | python3 -c "
import json, sys
d = json.load(sys.stdin)
rows = d['data']['list']
row = [r for r in rows if r['id'] == int(sys.argv[1])][0]
assert row['title'] == 'E2E test notice' and row['richtext'] == '<p>hello from e2e</p>' and row['expand'] is False, row
print('notification row OK:', row)
" "$NID"
node -e "require('./src/db').db.prepare('DELETE FROM notifications WHERE id=?').run(Number(process.argv[1]))" "$NID"

echo "== contact info (honest empty values) =="
curl -sSf "$B/v2/get_concat_info" | python3 -c "import json,sys; d=json.load(sys.stdin)['data']; assert d == {'email':'','qq':'','wechat':''}, d; print('contact OK:', d)"

echo "== collect removed (no telemetry storage) =="
node -e "require('./src/db').db.prepare(\"DELETE FROM error_reports WHERE type='e2e'\").run()"
curl -sSf -X POST "$B/v2/collect" -H 'Content-Type: application/json' -d '{"type":"e2e","user":{"uid":"u1"},"stack":"boom","info":{"a":1},"env":{"platform":"pc"}}' | python3 -c "
import json, sys
d = json.load(sys.stdin)
assert d.get('code') == 404 and 'not implemented' in d.get('message',''), d
print('collect removed OK')
"
node -e "const r=require('./src/db').db.prepare(\"SELECT type FROM error_reports WHERE type='e2e' ORDER BY id DESC LIMIT 1\").get(); if(r) throw new Error('error report still stored'); console.log('no error report stored OK')"

echo "== favicon proxy (local, not favicon.infinitynewtab.com) =="
read -r CODE SIZE < <(curl -sS -o "$TMP_DIR/infinity-favicon.bin" -w "%{http_code} %{size_download}\n" "$B/favicon/github.com.png")
echo "HTTP $CODE bytes $SIZE"
[[ "$CODE" == "200" && "$SIZE" -gt 0 ]]

echo "== icon/title SSRF guard (loopback falls back to hostname, no fetch) =="
curl -sSf "$B/v2/icon/title?url=http%3A%2F%2F127.0.0.1%3A${PORT}%2Fhealth" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and d['data']['title'] == '127.0.0.1', d; print('SSRF fallback OK:', d['data'])"

echo "== icon/title external domain (example.com) =="
curl -sSf "$B/v2/icon/title?url=https%3A%2F%2Fexample.com%2F" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
assert d['code'] == 0, d
title = d['data'].get('title')
if os.environ.get('LIVE_NET') == '1':
    assert title == 'Example Domain', d
    print('title (live) OK:', d['data'])
else:
    assert title in ('Example Domain', 'example.com'), d
    print('title OK:', d['data'])
"

echo "== icon urls SSRF guard (loopback refused) =="
curl -sSf "$B/v2/icon/get_icon_urls?host=127.0.0.1" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and d['data'] == [], d; print('icon urls SSRF OK')"

echo "== icon urls (github.com: live icon-cache or local catalog fallback) =="
curl -sSf "$B/v2/icon/get_icon_urls?host=github.com" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
assert d['code'] == 0 and isinstance(d['data'], list) and len(d['data']) >= 1, d
url = d['data'][0].get('url', '')
assert url.startswith(os.environ['B'] + '/'), d
if os.environ.get('LIVE_NET') == '1':
    assert '/icon-cache/' in url, d
    print('icon urls (live) OK:', d['data'][0])
else:
    assert '/icon-cache/' in url or '/cdn/' in url, d
    print('icon urls OK:', d['data'][0])
"

echo "== logo list SSRF guard (loopback refused) =="
curl -sSf "$B/v2/icon/get_logo_list?host=127.0.0.1&limit=2" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0 and d['data'] == [], d; print('logo list SSRF OK')"

echo "== logo list (github.com, limit 2: live icon-cache or local catalog fallback) =="
curl -sSf "$B/v2/icon/get_logo_list?host=github.com&limit=2" | python3 -c "
import json, os, sys
d = json.load(sys.stdin)
assert d['code'] == 0 and isinstance(d['data'], list) and 1 <= len(d['data']) <= 2, d
src = d['data'][0].get('src', '')
assert src.startswith(os.environ['B'] + '/'), d
if os.environ.get('LIVE_NET') == '1':
    assert '/icon-cache/' in src, d
    print('logo list (live) OK:', d['data'])
else:
    assert '/icon-cache/' in src or '/cdn/' in src, d
    print('logo list OK:', d['data'])
"

echo "== add search: local internal apps are searchable =="
curl -sSf "$B/get-icons?lang=zh-CN&page=0&type=search&keyword=%E5%8E%86%E5%8F%B2" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['success'] and d['icons'] and d['icons'][0]['url']=='infinity://history', d; print('internal history OK')"
curl -sSf "$B/get-icons?lang=zh-CN&page=0&type=app" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); urls={i['url'] for i in d['icons']}; need={'infinity://weather','infinity://todos','infinity://notes','infinity://settings','infinity://history','infinity://bookmarks','infinity://extension','infinity://wallpaper'}; assert need <= urls, (need-urls); print('internal apps OK count', d['count'])"

echo "== QR login honestly unsupported (no fake QR, code 4004) =="
curl -sSf "$B/v2/login_code/mobile_code" -H "Authorization: Bearer $TOKEN" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 4004 and 'not supported' in d['message'] and 'url' not in str(d.get('data') or ''), d; print('mobile_code unsupported OK:', d['message'][:60])"
curl -sSf -X POST "$B/v2/login_code/check" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d '{"code":"x","type":"login"}' \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 4004 and 'not supported' in d['message'], d; print('login_code check unsupported OK')"

echo "== wallpaper library items shape (data must be an array) =="
LIB="$(curl -sSf -X POST "$B/v2/create_wallpaper_library" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d "{\"libraryName\":\"test-lib\",\"libraryId\":\"lib-test\",\"wallpapers\":[{\"url\":\"$B/assets/wallpapers/wallpaper-1.jpg\",\"_id\":\"mock-wp-1\"}]}")"
echo "${LIB:0:200}"
printf '%s' "$LIB" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['code'] == 0, d"
curl -sSf "$B/v2/get_user_wallpaper_library_items?libraryId=lib-test" -H "Authorization: Bearer $TOKEN" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list), d; assert d['data'][0]['url'], d; print('library items shape OK')"
curl -sSf "$B/v2/get_user_wallpaper_library_items_by_id?libraryItemsId=mock-wp-1" -H "Authorization: Bearer $TOKEN" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list), d; print('library items by_id shape OK')"

echo "ALL DONE"

