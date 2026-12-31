#!/bin/sh
# Runs inside the Sprite. Safe to run again after a change.
set -e
APP="$HOME/hearsay"
mkdir -p "$APP"
tar -xzf /tmp/hearsay.tar.gz -C "$APP"
missing=""
command -v pdftotext >/dev/null || missing="$missing poppler-utils"
command -v node >/dev/null || missing="$missing nodejs"
if [ -n "$missing" ]; then sudo apt-get update -qq && sudo apt-get install -y -qq $missing; fi
node -e 'if (+process.versions.node.split(".")[0] < 20) { console.error("Hearsay needs Node 20 or newer, found " + process.version); process.exit(1) }'
# A new Sprite already has an empty "http" service, so always register ours over it.
NODE="$(node -p process.execPath)"
sprite-env service register http --port 8080 --protocol http -- "$NODE" "$APP/server.js"
sprite-env service restart http || true
up=""
for i in $(seq 1 20); do
  sleep 1
  if curl -sf -m 3 http://localhost:8080/api/status >/dev/null; then up=1; [ "$i" -ge 4 ] && break; else up=""; fi
done
if [ -z "$up" ]; then
  echo "Hearsay did not start. Its log:"; tail -n 30 /.sprite/logs/services/http.log 2>/dev/null || echo "(no log)"
  exit 1
fi
echo; echo "Connectors this Sprite can see:"
curl -s http://localhost:8080/api/status; echo
rm -f "$APP/data/owner-code.txt" # from the version before accounts
