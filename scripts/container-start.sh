#!/bin/sh
set -eu
if [ "$#" -gt 0 ]; then
  exec "$@"
fi
if [ "$ECOM_APP" = web ]; then
  cd /app/apps/web
  exec node node_modules/next/dist/bin/next start -p 3000 -H "$HOST"
fi
cd "/app/apps/$ECOM_APP"
exec node dist/main.js
