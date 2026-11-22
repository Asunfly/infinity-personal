#!/bin/sh
# Container entrypoint: the server never runs as root.
#
# The data volume of an existing deployment is owned by root (earlier images
# ran the server as root), so start as root only long enough to hand the
# volume to the unprivileged "node" user, then drop to it for good. The
# application tree under /app stays root-owned and is not writable by the
# server process.
set -e
DATA_DIR="${DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  # Only touch what is not already owned by node (cheap on later starts).
  find "$DATA_DIR" ! -user node -exec chown node:node {} + 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
