FROM node:24-bookworm-slim

# The backend is zero-dependency (node:sqlite, zlib, crypto, http), so there
# is no npm install step. Node 24 is required for node:sqlite.
ENV NODE_ENV=production \
    PORT=17841 \
    HOST=0.0.0.0 \
    DATA_DIR=/data

WORKDIR /app
COPY backend ./backend
COPY web ./web
COPY rebuild ./rebuild

# /app is owned by root and read-only for the server; only /data is writable.
RUN mkdir -p /data && chown node:node /data \
    && chmod 0755 /app/backend/docker-entrypoint.sh
WORKDIR /app/backend

VOLUME ["/data"]
EXPOSE 17841

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:17841/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Starts as root to fix the ownership of an existing data volume, then drops
# to the unprivileged "node" user before the server starts (see the script).
ENTRYPOINT ["/app/backend/docker-entrypoint.sh"]
CMD ["node", "server.js"]
