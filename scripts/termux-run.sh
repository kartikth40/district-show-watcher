#!/data/data/com.termux/files/usr/bin/bash
# Started by MacroDroid (Termux:Tasker plugin) every 5 minutes. Copy to ~/.termux/tasker/ (see docs/android-setup.md).
#
# Each trigger is cheap: one small curl asks Telegram "any commands?". Node only starts when
#   - a command is waiting (/now, /stop, ...)    -> node app.js --commands-only
#   - a scheduled check is due (every 30 min)     -> node app.js
# While paused (/stop) scheduled checks are skipped; commands still work, so /start can resume.

APP_DIR="$HOME/district-watcher"
LOG="$APP_DIR/logs/watcher.log"
STAMP="$APP_DIR/logs/.last-check"
LOCK="$PREFIX/tmp/district-watcher.lock"

cd "$APP_DIR" || exit 0
mkdir -p logs

# One run at a time; a lock older than 15 minutes means the previous run died
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +15 2>/dev/null)" ]; then
    rm -rf "$LOCK" && mkdir "$LOCK" || exit 0
  else
    exit 0
  fi
fi
trap 'rm -rf "$LOCK"' EXIT

# Minutes between scheduled checks: CHECK_EVERY_MIN in .env, default 30 (digits only)
CHECK_EVERY_MIN=$(grep -E '^CHECK_EVERY_MIN=[0-9]+' .env 2>/dev/null | head -n 1 | cut -d= -f2 | tr -cd '0-9')
CHECK_EVERY_MIN=${CHECK_EVERY_MIN:-30}
[ "$CHECK_EVERY_MIN" -lt 5 ] && CHECK_EVERY_MIN=5

# Any Telegram command waiting? (getUpdates without offset only reads, it doesn't consume)
pending=no
TOKEN=$(grep -E '^TELEGRAM_BOT_TOKEN=' .env 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '\r"'"'"' ')
if [ -n "$TOKEN" ]; then
  resp=$(curl -s -m 15 "https://api.telegram.org/bot${TOKEN}/getUpdates?limit=1&timeout=0")
  case "$resp" in *'"update_id"'*) pending=yes ;; esac
fi

# Scheduled check due? (2 min slack so a 30 min check isn't skipped by a slightly early trigger)
due=no
if [ ! -f "$STAMP" ] || [ -n "$(find "$STAMP" -mmin +$((CHECK_EVERY_MIN - 2)) 2>/dev/null)" ]; then due=yes; fi
[ -f .paused ] && due=no

# Nothing to do: exit without touching the log
[ "$due" = no ] && [ "$pending" = no ] && exit 0

args=""
if [ "$due" = yes ]; then
  touch "$STAMP"
  echo "===== $(date '+%Y-%m-%d %H:%M:%S') check" >> "$LOG"
else
  args="--commands-only"
  echo "===== $(date '+%Y-%m-%d %H:%M:%S') commands" >> "$LOG"
fi

# Hard limit so a stuck run can never keep Termux alive (/update may run npm ci, so allow 8 min)
timeout -k 15 480 node app.js $args >> "$LOG" 2>&1
code=$?
[ "$code" -eq 124 ] && echo "⏱️ Run killed after 8 minutes" >> "$LOG"
[ "$code" -ne 0 ] && echo "exit code $code" >> "$LOG"

# Keep the log small
tail -n 400 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"

# Always exit 0 so Termux closes the task even after a failed run
exit 0
