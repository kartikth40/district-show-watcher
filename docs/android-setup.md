# Run the watcher on Android (Termux + MacroDroid)

GitHub's servers get HTTP 403 from district.in, so the watcher runs on your phone instead.
MacroDroid starts one check every 30 minutes; the check runs inside Termux with the same code.

Per run: about 6 page downloads of ~26 KB each (~160 KB), a few seconds of CPU.
Per day at 48 runs: ~8 MB of data. Fewer if you limit the hours (step 7).

---

## 1. Install the apps

| App | Where to get it |
|---|---|
| **Termux** | [F-Droid](https://f-droid.org/packages/com.termux/) (the Play Store version is outdated) |
| **Termux:Tasker** | [F-Droid](https://f-droid.org/packages/com.termux.tasker/). Must come from the same place as Termux |
| **MacroDroid** | Play Store |

Open Termux once and wait for it to finish setting up.

## 2. Install Node and the project (in Termux)

```bash
pkg update -y && pkg upgrade -y
pkg install -y nodejs-lts git nano
git clone https://github.com/kartikth40/district-show-watcher.git district-watcher
cd district-watcher
npm ci
```

The folder must be `~/district-watcher`; the run script expects that path.

## 3. Create `.env` (in Termux)

```bash
nano .env
```

Paste this, fill in your Telegram values, then save with `Ctrl+O`, `Enter`, `Ctrl+X`:

```dotenv
TELEGRAM_BOT_TOKEN=your-bot-token
TELEGRAM_CHAT_ID=your-chat-id
HEARTBEAT_ENABLED=false
STATE_FILE=./state.local.json
COMMIT_STATE=false
```

- `STATE_FILE=./state.local.json` keeps the phone's state in its own file, outside git.
- `COMMIT_STATE=false` stops the app from committing or pushing anything, so no GitHub token is needed on the phone.

Optional: start from the repo's current state so you don't get a repeat "now listed" alert:

```bash
cp state.json state.local.json
```

## 4. Test one run

```bash
node app.js
```

You should see `✅ Run completed` and get a Telegram message if there's something new.

## 5. Install the run script for Termux:Tasker

```bash
mkdir -p ~/.termux/tasker
cp scripts/termux-run.sh ~/.termux/tasker/district-watcher.sh
chmod +x ~/.termux/tasker/district-watcher.sh
```

Test it: `~/.termux/tasker/district-watcher.sh && tail -n 20 logs/watcher.log`

## 6. Android permissions and battery

1. **Settings → Apps → MacroDroid → Permissions → Additional permissions → "Run commands in Termux environment" → Allow.**
2. **Battery → Unrestricted** (or "Don't optimise") for **Termux**, **Termux:Tasker** and **MacroDroid**.
   Without this, Android delays or skips runs when the screen is off.

## 7. Create the MacroDroid macro

1. **Add macro → Trigger → Date/Time → Regular interval → 30 minutes.**
2. **Action → Plugins (Tasker/Locale) → Termux:Tasker**, then tap the config/edit button:
   - **Executable:** `district-watcher.sh`
   - Leave **"Execute in a terminal session"** off, so it runs in the background.
3. Optional **Constraint → Date/Time → Time of day**, e.g. 07:00 to 01:00, to skip night runs (~25% fewer runs).
4. Name it "District watcher" and save.

## 8. Turn off the GitHub cron

Run **Actions → Disable District Watcher** on GitHub once. Otherwise GitHub keeps failing with 403, and both
places compete for the Telegram "Stop watching" button clicks.

---

## Day to day

| Task | How |
|---|---|
| See what happened | `tail -n 40 ~/district-watcher/logs/watcher.log` |
| Change what's watched | Edit `watchlist.json` on GitHub, then in Termux: `cd ~/district-watcher && git pull` |
| Get code updates | `cd ~/district-watcher && git pull && npm ci && cp scripts/termux-run.sh ~/.termux/tasker/district-watcher.sh` |
| Pause | Turn the macro off in MacroDroid, or press "Stop watching" in Telegram |

## Termux closing after each run

Each run ends on its own: the app exits as soon as the check is done, the script always exits with code 0,
and a stuck run is killed after 4 minutes. Termux then has nothing left to run and closes.

If Termux (or its notification) still stays open:

- **"Execute in a terminal session" must be off** in the Termux:Tasker action. Background runs open no window.
- **Close the session you opened yourself** during setup: type `exit` in it, or expand the Termux notification and tap **Exit**.
  Termux stays alive while any session is open, even an idle one.
- **Don't tap "Acquire wakelock"** in the Termux notification. A held wakelock keeps Termux running.

## If runs don't happen

- **Nothing in the log:** check step 6 (permission and battery), then run the script by hand (step 5 test).
- **MacroDroid says the plugin can't run commands:** in Termux run
  `mkdir -p ~/.termux && echo "allow-external-apps = true" >> ~/.termux/termux.properties && termux-reload-settings`.
- **`node: not found` in the log:** re-run `pkg install -y nodejs-lts`.
- **Runs come late at night:** that's Android's idle mode; it's normal and catches up when the phone wakes.
