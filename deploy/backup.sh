#!/usr/bin/env bash
#
# Safe copy of the bot's data (database, diary photos, small state files) while
# the bot keeps running. Run from anywhere:   ./deploy/backup.sh
# Keeps the newest 7 copies in ~/backups (change with BACKUP_DIR / KEEP).
# Download a copy to your own computer from time to time:
#   scp you@server:~/backups/assistant-bot-YYYYMMDD-HHMMSS.tar.gz .
#
set -euo pipefail

cd "$(dirname "$0")/.."
DEST="${BACKUP_DIR:-$HOME/backups}"
KEEP="${KEEP:-7}"
COMPOSE="docker compose -f docker-compose.prod.yml"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$DEST/assistant-bot-$STAMP.tar.gz"

umask 077                      # backups hold private data: owner only
mkdir -p "$DEST"

# 1. A consistent snapshot of the SQLite database (safe while the bot writes to it).
$COMPOSE exec -T app python - <<'PY'
import sqlite3
src = sqlite3.connect("/data/lifeos.db")
dst = sqlite3.connect("/data/lifeos.snapshot.db")
src.backup(dst)
dst.close()
src.close()
PY

# 2. Pack the snapshot and whatever else exists.
$COMPOSE exec -T app sh -c 'cd /data && tar -cf - $(ls -d lifeos.snapshot.db diary_photos claude_runtime.json channel_state.json 2>/dev/null)' | gzip > "$OUT"
$COMPOSE exec -T app rm -f /data/lifeos.snapshot.db

if [ ! -s "$OUT" ]; then
  echo "❌ Zaxira nusxa bo'sh chiqdi, o'chirildi."
  rm -f "$OUT"
  exit 1
fi

# 3. Keep only the newest copies.
ls -1t "$DEST"/assistant-bot-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm --
echo "✅ $OUT ($(du -h "$OUT" | cut -f1))"
