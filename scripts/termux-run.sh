#!/data/data/com.termux/files/usr/bin/bash
# Runs one watcher check on Android (Termux). MacroDroid starts this every 30 minutes
# through the Termux:Tasker plugin. Copy it to ~/.termux/tasker/ (see docs/android-setup.md).

APP_DIR="$HOME/district-watcher"
LOG="$APP_DIR/logs/watcher.log"
LOCK="$PREFIX/tmp/district-watcher.lock"

cd "$APP_DIR" || exit 1
mkdir -p logs

# Skip this run if the previous one is still going (e.g. slow network)
if ! mkdir "$LOCK" 2>/dev/null; then
  # Stale lock older than 10 minutes: previous run died, take over
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then
    rm -rf "$LOCK" && mkdir "$LOCK" || exit 0
  else
    exit 0
  fi
fi
trap 'rm -rf "$LOCK"' EXIT

echo "===== $(date '+%Y-%m-%d %H:%M:%S')" >> "$LOG"

# Hard limit so a stuck run (bad network) can never keep Termux alive: TERM after 4 min, KILL 15 s later
timeout -k 15 240 node app.js >> "$LOG" 2>&1
code=$?
[ "$code" -eq 124 ] && echo "⏱️ Run killed after 4 minutes" >> "$LOG"
[ "$code" -ne 0 ] && echo "exit code $code" >> "$LOG"

# Keep the log small
tail -n 400 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"

# Always exit 0 so Termux closes the task/session even after a failed run
# (failures are in the log and, after repeated errors, in Telegram)
exit 0
