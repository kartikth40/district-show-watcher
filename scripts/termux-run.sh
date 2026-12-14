#!/data/data/com.termux/files/usr/bin/bash
# Runs one watcher check on Android (Termux). MacroDroid starts this at its own interval through the
# Termux:Tasker plugin. Copy it to ~/.termux/tasker/ (see docs/android-setup.md).
# Each run first answers pending Telegram commands (/now, /status, ...), then checks for new shows.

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

touch "$STAMP" # read by /status
echo "===== $(date '+%Y-%m-%d %H:%M:%S')" >> "$LOG"

# Hard limit so a stuck run can never keep Termux alive (/update may run npm ci, so allow 8 min)
timeout -k 15 480 node app.js >> "$LOG" 2>&1
code=$?
[ "$code" -eq 124 ] && echo "⏱️ Run killed after 8 minutes" >> "$LOG"
[ "$code" -ne 0 ] && echo "exit code $code" >> "$LOG"

# Keep the log small
tail -n 400 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"

# Always exit 0 so Termux closes the task even after a failed run
exit 0
