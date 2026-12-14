// Telegram bot commands. There is no server: each run reads pending updates with getUpdates and handles them
// before the check, so a command is answered at the next scheduled run (the MacroDroid interval on Android).
//
// Only messages from TELEGRAM_CHAT_ID are accepted. No command passes user text to a shell.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execSync } from 'child_process'
import { telegramApi, sendTelegram, sendTelegramPhotos } from './telegram.js'
import { watcherIdOf } from './config.js'
import { escHtml, isExpired } from './util.js'
import { fetchCinemaData } from './district/cinema.js'
import { fetchMoviePage } from './district/movie.js'
import { filterShows } from './watchers/cinema.js'
import { renderTimelines } from './timeline.js'
import { formatDate } from './format.js'
import { STATE_FILE } from './state.js'
import { sendShowsText } from './notifications.js'

const LOG_FILE = './logs/watcher.log'
const LAST_CHECK_FILE = './logs/.last-check' // touched by scripts/termux-run.sh before each run
const COMMANDS_VERSION = 4 // bump when COMMANDS changes so the Telegram "/" menu is refreshed

export const COMMANDS = [
  ['now', 'Live shows as images (add a day, e.g. /now 18)'],
  ['list', 'Live shows as text (add a day, e.g. /list 18)'],
  ['check', 'Report this run\'s check result, even when nothing is new'],
  ['status', 'Watchers, last check, code version'],
  ['log', 'Last lines of the run log (e.g. /log 50)'],
  ['update', 'Pull the latest code on the phone'],
  ['reset', 'Clear saved state for a fresh start (/reset confirm)'],
  ['help', 'List commands'],
]

const reply = (text) => sendTelegram(text, { parse_mode: 'HTML', disable_web_page_preview: true })

// Runs a fixed command (never user input) and returns trimmed stdout
const sh = (cmd, timeout = 120000) => execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout }).trim()

function host() {
  if (process.env.GITHUB_ACTIONS === 'true') return 'GitHub Actions'
  if ((process.env.PREFIX || '').includes('com.termux')) return 'Android (Termux)'
  return `${os.platform()} (${os.hostname()})`
}

function ago(date) {
  const min = Math.round((Date.now() - date.getTime()) / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h} h ${min % 60} min ago` : `${Math.floor(h / 24)} d ago`
}

// Exact id, or a unique partial match
function findWatcher(watchlist, arg) {
  const a = arg.toLowerCase()
  const exact = watchlist.find((w) => watcherIdOf(w).toLowerCase() === a)
  if (exact) return exact
  const partial = watchlist.filter((w) => watcherIdOf(w).toLowerCase().includes(a))
  return partial.length === 1 ? partial[0] : null
}

function watcherState(item, state) {
  if (!item.enabled) return '⚪ disabled'
  if (isExpired(item.expiresAt)) return '⏹ expired'
  if (state[watcherIdOf(item)]?.stopped) return '🛑 stopped'
  return '🟢 active'
}

// ---------- Commands ----------

async function cmdHelp() {
  const lines = COMMANDS.map(([c, d]) => `/${c} · ${escHtml(d)}`)
  await reply(`<b>Commands</b>\n${lines.join('\n')}\n\n<i>Answered at the next scheduled run. Pause or resume with the MacroDroid macro.</i>`)
}

async function cmdStatus({ watchlist, state }) {
  let version = 'unknown'
  try {
    version = escHtml(sh('git log -1 --format="%h · %cr · %s"'))
  } catch {}
  const last = fs.existsSync(LAST_CHECK_FILE) ? ago(fs.statSync(LAST_CHECK_FILE).mtime) : 'unknown'

  const rows = watchlist.map((w) => {
    const id = watcherIdOf(w)
    const ws = state[id] || {}
    const shows = Object.keys(ws.shows || {}).length
    const extra = [w.movieFilter ? `“${escHtml(w.movieFilter)}”` : '', shows ? `${shows} shows tracked` : '', ws.consecutiveErrors ? `⚠️ ${ws.consecutiveErrors} failed runs` : '']
    return `${watcherState(w, state)} <b>${escHtml(id)}</b>\n      ${extra.filter(Boolean).join(' · ') || 'no data yet'}`
  })

  await reply(
    `<b>District watcher</b>\n` +
      `Host: ${escHtml(host())}\nLast run: ${last}\nCode: ${version}\n\n` +
      rows.join('\n')
  )
}

// Clears every watcher's saved state (known shows, dates, error counters, stopped flags) so the next check starts
// fresh and alerts on all current shows again. Keeps _meta (Telegram offset, menu version) so old commands
// don't run twice, and _reference.
async function cmdReset({ state, arg }) {
  const ids = Object.keys(state).filter((k) => !k.startsWith('_'))
  if (arg.toLowerCase() !== 'confirm') {
    return reply(
      `🧹 <b>/reset</b> clears saved state in <code>${escHtml(STATE_FILE)}</code> for ${ids.length} watcher(s).\n` +
        'This run then alerts on every current show again, as on a first run.\n' +
        'Send <code>/reset confirm</code> to do it.'
    )
  }
  for (const id of ids) delete state[id]
  if (state._meta) delete state._meta.lastHeartbeatDate
  await reply(`🧹 State cleared for ${ids.length} watcher(s).\nFresh alerts follow after this run's check.`)
}

async function cmdCheck(ctx) {
  ctx.result.forceCheck = true // run.js replies "nothing new" after the check if no alert went out
}

async function cmdLog({ arg }) {
  if (!fs.existsSync(LOG_FILE)) return reply('No log file here (logs are written by scripts/termux-run.sh on the phone).')
  const n = Math.min(Math.max(Number(arg) || 25, 5), 120)
  let text = fs.readFileSync(LOG_FILE, 'utf8').trimEnd().split('\n').slice(-n).join('\n')
  if (text.length > 3500) text = `…${text.slice(-3500)}`
  await reply(`<b>Last ${n} log lines</b>\n<pre>${escHtml(text)}</pre>`)
}

async function cmdUpdate() {
  if (process.env.GITHUB_ACTIONS === 'true') return reply('GitHub Actions always runs the latest code; nothing to update.')

  const before = sh('git rev-parse --short HEAD')
  await reply(`⬇️ Updating from <code>${escHtml(before)}</code>…`)
  sh('git pull --ff-only', 180000)
  const after = sh('git rev-parse --short HEAD')
  if (!/^[0-9a-f]+$/.test(before) || !/^[0-9a-f]+$/.test(after)) throw new Error('unexpected git output')
  if (before === after) return reply(`✅ Already up to date (<code>${after}</code>).`)

  const files = sh(`git diff --name-only ${before} ${after}`).split('\n').filter(Boolean)
  const log = sh(`git log --format="• %s" ${before}..${after}`).split('\n').slice(0, 10)
  const steps = []

  if (files.some((f) => f === 'package.json' || f === 'package-lock.json')) {
    sh('npm ci --no-audit --no-fund', 480000)
    steps.push('dependencies reinstalled')
  }
  const tasker = path.join(os.homedir(), '.termux', 'tasker')
  if (files.includes('scripts/termux-run.sh') && fs.existsSync(tasker)) {
    const target = path.join(tasker, 'district-watcher.sh')
    fs.copyFileSync('scripts/termux-run.sh', target)
    fs.chmodSync(target, 0o700)
    steps.push('run script reinstalled')
  }

  await reply(
    `✅ Updated <code>${before}</code> → <code>${after}</code>\n${log.map(escHtml).join('\n')}` +
      (steps.length ? `\n\n${steps.join(', ')}` : '') +
      '\nNew code is used from the next run.'
  )
}

// Fetches each active watcher (or the one named in arg) right now and calls show() with its live shows.
// arg: "" = all watchers, "18" = only that day, "<id>" = one watcher. Handles movie-type watchers and
// "not listed yet" itself, so show() only gets cinemas with shows.
async function forEachLive({ watchlist, arg, cmd }, show) {
  const day = /^\d{1,2}$/.test(arg) ? Number(arg) : null
  let items = watchlist.filter((w) => w.enabled && !isExpired(w.expiresAt))
  if (arg && day === null) {
    const item = findWatcher(watchlist, arg)
    if (!item) return reply(`No watcher matches “${escHtml(arg)}”. Try /${cmd}, /${cmd} 18 or /${cmd} &lt;id&gt;.`)
    items = [item]
  }
  if (items.length === 0) return reply('No active watchers. See /status.')

  for (const item of items) {
    const id = watcherIdOf(item)

    if (item.type === 'movie') {
      const m = await fetchMoviePage(item.url, item.location)
      const dates = m.showDates.slice(0, 6).map(formatDate).join(', ')
      await reply(m.showDates.length ? `🎬 <b>${escHtml(m.movieName)}</b>: booking open\n📅 ${escHtml(dates)}\n<a href="${escHtml(item.url)}">Open</a>` : `🎬 <b>${escHtml(m.movieName)}</b>: booking not open yet`)
      continue
    }

    const data = await fetchCinemaData(item.url)
    const cinema = data.cinema.name || id
    const { relevantMovies, relevantSessions, movieNotListed } = filterShows(item, data)
    if (movieNotListed) {
      await reply(`🎬 “${escHtml(item.movieFilter)}” isn't listed at <b>${escHtml(cinema)}</b> yet.\n📅 Open dates: ${escHtml(data.sessionDates.map(formatDate).join(', ') || 'none')}`)
      continue
    }

    let sessions = relevantSessions
    if (day !== null) sessions = sessions.filter((x) => Number(String(x.showDate).slice(8, 10)) === day)
    if (sessions.length === 0) {
      await reply(`📭 No shows${day !== null ? ` on the ${day}th` : ''} at <b>${escHtml(cinema)}</b>.`)
      continue
    }
    await show({ item, cinema, sessions, movies: data.movies.length ? data.movies : relevantMovies })
  }
}

// /now: live shows as calendar image(s), nothing tagged
async function cmdNow(ctx) {
  await forEachLive({ ...ctx, cmd: 'now' }, async ({ item, cinema, sessions, movies }) => {
    const dates = [...new Set(sessions.map((x) => x.showDate))].sort()
    const caption = `📋 <b>Live shows</b> · ${escHtml(cinema)}\n${sessions.length} shows · ${escHtml(dates.map(formatDate).join(', '))}\n<a href="${escHtml(item.url)}">Book</a> · <i>/list for text</i>`
    const pngs = renderTimelines({ title: item.movieFilter || 'All movies', cinema, sessions, movies })
    if (!(await sendTelegramPhotos(pngs, caption, { parse_mode: 'HTML' }))) await reply(caption)
  })
}

// /list: the same live shows as a text listing (split into several messages when long)
async function cmdList(ctx) {
  await forEachLive({ ...ctx, cmd: 'list' }, async ({ item, cinema, sessions, movies }) => {
    await sendShowsText({ ...item, cinema }, sessions, movies, `📋 <b>${escHtml(item.movieFilter || 'Live shows')}</b> · ${sessions.length} shows`)
  })
}

const HANDLERS = { help: cmdHelp, status: cmdStatus, check: cmdCheck, log: cmdLog, update: cmdUpdate, now: cmdNow, list: cmdList, reset: cmdReset }

// Old alerts still carry a "Stop watching" button: answer the click (so the spinner ends) and remove the button
async function retireStopButton(cb, chatId) {
  if (String(cb.message?.chat?.id) !== chatId) return
  await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text: 'This button is retired. Pause with the MacroDroid macro.', show_alert: true })
  await telegramApi('editMessageReplyMarkup', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } })
}

// Keeps the Telegram "/" command menu in sync with COMMANDS
async function registerCommands(state) {
  if (state._meta?.commandsVersion === COMMANDS_VERSION) return false
  const ok = await telegramApi('setMyCommands', { commands: COMMANDS.map(([command, description]) => ({ command, description })) })
  if (!ok) return false
  state._meta = { ...(state._meta || {}), commandsVersion: COMMANDS_VERSION }
  return true
}

/**
 * Reads and handles pending Telegram updates.
 * @returns {{ changed: boolean, forceCheck: boolean }} changed = state needs saving; forceCheck = /check was sent
 */
export async function processTelegramUpdates(watchlist, state) {
  const result = { changed: false, forceCheck: false }
  if (!process.env.TELEGRAM_BOT_TOKEN) return result
  if (await registerCommands(state)) result.changed = true

  const json = await telegramApi('getUpdates', {
    offset: state._meta?.telegramOffset,
    timeout: 0,
    allowed_updates: ['message', 'callback_query'],
  })
  const updates = json?.result || []
  if (updates.length === 0) return result

  const chatId = String(process.env.TELEGRAM_CHAT_ID)
  for (const update of updates) {
    state._meta = { ...(state._meta || {}), telegramOffset: update.update_id + 1 }
    result.changed = true

    try {
      if (update.callback_query) await retireStopButton(update.callback_query, chatId)

      const msg = update.message
      if (!msg?.text || String(msg.chat?.id) !== chatId) continue
      const m = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(msg.text.trim())
      if (!m) continue
      const handler = HANDLERS[m[1].toLowerCase()]
      console.log(`💬 Command: ${msg.text.trim()}`)
      if (!handler) await reply(`Unknown command /${escHtml(m[1])}. Send /help.`)
      else await handler({ watchlist, state, result, arg: (m[2] || '').trim() })
    } catch (err) {
      console.error(`   ❌ Command failed: ${err.message}`)
      const detail = err.stderr ? `\n<pre>${escHtml(String(err.stderr).slice(-1500))}</pre>` : ''
      await reply(`❌ ${escHtml(err.message.split('\n')[0])}${detail}`)
    }
  }

  // Confirm handled updates now, so a crash later in this run can't make them run twice
  await telegramApi('getUpdates', { offset: state._meta.telegramOffset, limit: 1, timeout: 0 })
  return result
}
