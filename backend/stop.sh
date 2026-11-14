#!/bin/bash
# Stop the Infinity Pro Tab backend
cd "$(dirname "$0")"
if [ -f server.pid ]; then
  kill "$(cat server.pid)" 2>/dev/null && echo "backend stopped (pid $(cat server.pid))"
  rm -f server.pid
else
  echo "no server.pid; nothing to stop"
fi
