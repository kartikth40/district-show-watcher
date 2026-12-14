# Run the watcher on Android (Termux + MacroDroid)

GitHub's servers get HTTP 403 from district.in, so the watcher runs on your phone instead.
MacroDroid starts one run at its own interval (e.g. every 30 minutes). Each run first answers any Telegram commands
sent since the last run, then checks for new shows, so a command is answered at the next run.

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

1. **Add macro → Trigger → Date/Time → Regular interval → 30 minutes** (Use reference start time: 00:00, Use alarm: on).
   This interval is also how quickly Telegram commands get answered.
2. **Action → Plugins (Tasker/Locale) → Termux:Tasker**, then tap the config/edit button:
   - **Executable:** `district-watcher.sh`
   - Leave **"Execute in a terminal session"** off, so it runs in the background.
3. Optional **Constraint → Date/Time → Time of day**, e.g. 07:00 to 01:00, to skip night runs (~25% fewer runs).
4. Name it "District watcher" and save.

## 8. Turn off the GitHub cron

Run **Actions → Disable District Watcher** on GitHub once. Otherwise GitHub keeps failing with 403, and both
places compete for the same Telegram commands.

---

## Day to day

| Task | How |
|---|---|
| See what happened | `tail -n 40 ~/district-watcher/logs/watcher.log` |
| Change what's watched | Edit `watchlist.json` on GitHub, then send **/update** |
| Get code updates | Send **/update** (runs `git pull`, reinstalls dependencies and the run script when they changed) |
| Pause / resume | Turn the macro off / on in MacroDroid |

## Telegram commands

The commands appear in the bot's "/" menu. Only messages from `TELEGRAM_CHAT_ID` are accepted.
They are answered at the next run, so the reply can take up to one MacroDroid interval. For a quick reply, run the
macro by hand right after sending the command (in MacroDroid: open the macro → ⋮ → **Test actions**).

| Command | What it does |
|---|---|
| `/now` | Fetches live shows right now and sends the calendar image(s): all shows, 3 days per image |
| `/now 18` | Same, for the 18th only |
| `/list`, `/list 18` | The same live shows as a text listing (split into several messages when long) |
| `/check` | Makes the next run reply "nothing new" when its check finds nothing (normally it stays silent) |
| `/status` | Watchers, last run, code version |
| `/log`, `/log 50` | Last lines of `logs/watcher.log` |
| `/reset` | Explains what it clears. `/reset confirm` clears saved state for all watchers; this run then alerts on every current show again, like a first run |
| `/update` | `git pull` on the phone; reinstalls dependencies and the run script if they changed |
| `/help` | List commands |

## Termux closing after each run

Each run ends on its own: the app exits as soon as the check is done, the script always exits with code 0,
and a stuck run is killed after 8 minutes. Termux then has nothing left to run and closes.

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
