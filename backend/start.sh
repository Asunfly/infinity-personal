#!/bin/bash
# Start the Infinity Pro Tab backend (http://127.0.0.1:17841)
cd "$(dirname "$0")"
if [ -f server.pid ] && kill -0 "$(cat server.pid)" 2>/dev/null; then
  echo "backend already running (pid $(cat server.pid))"
  exit 0
fi
nohup node server.js > server.log 2>&1 &
echo $! > server.pid
sleep 1
curl -s http://127.0.0.1:17841/health && echo && echo "backend started (pid $(cat server.pid))"
