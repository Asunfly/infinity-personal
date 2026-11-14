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
KEY1=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0]['key'])")
KEY2=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][1]['key'])")
TS=$(echo "$STOK" | python3 -c "import json,sys; print(json.load(sys.stdin)['data'][0].get('timestamp',''))")
echo "host=$HOST key1=$KEY1 key2=$KEY2 ts=$TS"
echo "== oss upload note =="
echo '{"list":[{"title":"hello"}],"checkedId":null}' > /tmp/note.json
curl -s -X POST "$HOST" -F "token=mock-oss-token" -F "key=$KEY1" -F "file=@/tmp/note.json;type=application/json"
echo; echo "== oss upload setting =="
echo '{"setting":{"theme":"dark"}}' > /tmp/setting.json
curl -s -X POST "$HOST" -F "token=mock-oss-token" -F "key=$KEY2" -F "file=@/tmp/setting.json;type=application/json"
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
curl -s "${URL1}&timestampid=$TS"
echo; echo "== wallpaper list =="
curl -s "$B/v2/get_wallpaper_list?client=pc&page=1" | head -c 300
echo; echo "== random wallpaper =="
curl -s "$B/random-wallpaper" | head -c 300
echo; echo "== weather forecast =="
curl -s "$B/weather/forecast?lang=zh-CN&cid=101010100" | head -c 300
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
echo "== wallpaper library items shape (data must be an array) =="
LIB=$(curl -s -X POST $B/v2/create_wallpaper_library -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d '{"libraryName":"test-lib","libraryId":"lib-test","wallpapers":[{"url":"http://127.0.0.1:17841/assets/wallpapers/wallpaper-1.jpg","_id":"mock-wp-1"}]}')
echo "$LIB" | head -c 200; echo
curl -s "$B/v2/get_user_wallpaper_library_items?libraryId=lib-test" -H "Authorization: Bearer $TOKEN" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list), d; assert d['data'][0]['url'], d; print('library items shape OK')"
curl -s "$B/v2/get_user_wallpaper_library_items_by_id?libraryItemsId=mock-wp-1" -H "Authorization: Bearer $TOKEN" | python3 -c "import json,sys; d=json.load(sys.stdin); assert isinstance(d['data'], list), d; print('library items by_id shape OK')"
