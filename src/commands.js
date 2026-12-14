// Telegram bot commands. There is no server: each run reads pending updates with getUpdates and handles them.
// On Android, scripts/termux-run.sh checks for pending updates every few minutes and starts a run only when
// there is a command (or a scheduled check is due), so replies come within minutes.
//
// Only messages from TELEGRAM_CHAT_ID are accepted. No command passes user text to a shell.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execSync } from 'child_process'
import { telegramApi, sendTelegram, sendTelegramPhoto } from './telegram.js'
import { watcherIdOf, watcherKey } from './config.js'
import { escHtml, isExpired } from './util.js'
import { fetchCinemaData } from './district/cinema.js'
import { fetchMoviePage } from './district/movie.js'
import { filterShows } from './watchers/cinema.js'
import { renderTimeline } from './timeline.js'
import { formatDate } from './format.js'

const PAUSE_FILE = './.paused' // presence = all watching paused (read by scripts/termux-run.sh too)
const LOG_FILE = './logs/watcher.log'
const LAST_CHECK_FILE = './logs/.last-check' // touched by scripts/termux-run.sh before each scheduled check
const COMMANDS_VERSION = 1 // bump when COMMANDS changes so the Telegram "/" menu is refreshed

export const COMMANDS = [
  ['now', 'Live shows for every watcher (add a day, e.g. /now 18)'],
  ['check', 'Run a full check now'],
  ['status', 'Watchers, last check, code version'],
  ['stop', 'Pause all watching (/stop <id> for one watcher)'],
  ['start', 'Resume all watching (/start <id> for one watcher)'],
  ['log', 'Last lines of the run log (e.g. /log 50)'],
  ['update', 'Pull the latest code on the phone'],
  ['help', 'List commands'],
]

export const isPaused = () => fs.existsSync(PAUSE_FILE)

function setPaused(on) {
  if (on) fs.writeFileSync(PAUSE_FILE, `${new Date().toISOString()}\n`)
  else fs.rmSync(PAUSE_FILE, { force: true })
}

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
  await reply(`<b>Commands</b>\n${lines.join('\n')}`)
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
    `<b>District watcher</b> · ${isPaused() ? '⏸ paused' : '▶️ running'}\n` +
      `Host: ${escHtml(host())}\nLast scheduled check: ${last}\nCode: ${version}\n\n` +
      rows.join('\n')
  )
}

async function cmdStop({ watchlist, state, arg }) {
  if (arg) {
    const item = findWatcher(watchlist, arg)
    if (!item) return reply(`No watcher matches “${escHtml(arg)}”. See /status.`)
    const id = watcherIdOf(item)
    state[id] = { ...(state[id] || {}), stopped: true, stoppedAt: new Date().toISOString() }
    return reply(`🛑 Stopped <b>${escHtml(id)}</b>. /start ${escHtml(id)} to resume it.`)
  }
  setPaused(true)
  await reply('⏸ <b>Paused all watching.</b>\nScheduled checks now exit straight away. Commands still work. /start to resume.')
}

async function cmdStart({ watchlist, state, arg }) {
  if (arg) {
    const item = findWatcher(watchlist, arg)
    if (!item) return reply(`No watcher matches “${escHtml(arg)}”. See /status.`)
    const id = watcherIdOf(item)
    if (state[id]) {
      delete state[id].stopped
      delete state[id].stoppedAt
    }
    return reply(`▶️ Resumed <b>${escHtml(id)}</b>.${isPaused() ? ' Everything is still paused: /start to resume all.' : ''}`)
  }
  setPaused(false)
  const resumed = []
  for (const w of watchlist) {
    const ws = state[watcherIdOf(w)]
    if (ws?.stopped) {
      delete ws.stopped
      delete ws.stoppedAt
      resumed.push(watcherIdOf(w))
    }
  }
  await reply(`▶️ <b>Watching resumed.</b>${resumed.length ? `\nAlso resumed: ${resumed.map(escHtml).join(', ')}` : ''}\nNext scheduled check runs within the interval, or send /check.`)
}

async function cmdCheck(ctx) {
  ctx.result.forceCheck = true
  await reply('🔍 Checking now…')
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

// Live shows: fetches each active watcher right now and sends the full timeline (nothing tagged)
async function cmdNow({ watchlist, state, arg }) {
  const day = /^\d{1,2}$/.test(arg) ? Number(arg) : null
  let items = watchlist.filter((w) => w.enabled && !isExpired(w.expiresAt))
  if (arg && day === null) {
    const item = findWatcher(watchlist, arg)
    if (!item) return reply(`No watcher matches “${escHtml(arg)}”. Try /now, /now 18 or /now &lt;id&gt;.`)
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
    if (day !== null) sessions = sessions.filter((s) => Number(String(s.showDate).slice(8, 10)) === day)
    if (sessions.length === 0) {
      await reply(`📭 No shows${day !== null ? ` on the ${day}th` : ''} at <b>${escHtml(cinema)}</b>.`)
      continue
    }

    const dates = [...new Set(sessions.map((s) => s.showDate))].sort()
    const hidden = dates.length > 3 ? `\n+${dates.length - 3} more days: send /now &lt;day&gt;, e.g. /now ${Number(dates[3].slice(8, 10))}` : ''
    const caption = `📋 <b>Live shows</b> · ${escHtml(cinema)}\n${sessions.length} shows · ${escHtml(dates.map(formatDate).join(', '))}${hidden}\n<a href="${escHtml(item.url)}">Book</a>`
    const png = renderTimeline({ title: item.movieFilter || 'All movies', cinema, sessions, movies: data.movies.length ? data.movies : relevantMovies })
    if (png) await sendTelegramPhoto(png, caption, { parse_mode: 'HTML' })
    else await reply(caption)
  }
}

const HANDLERS = { help: cmdHelp, status: cmdStatus, stop: cmdStop, start: cmdStart, check: cmdCheck, log: cmdLog, update: cmdUpdate, now: cmdNow }

// Old alerts still carry a "Stop watching" button; keep honouring clicks on it
async function handleStopButton(cb, watchlist, state, chatId) {
  if (!cb.data?.startsWith('stop:') || String(cb.message?.chat?.id) !== chatId) return
  const item = watchlist.find((w) => watcherKey(watcherIdOf(w)) === cb.data.slice(5))
  if (!item) return telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text: 'Unknown watcher' })
  const id = watcherIdOf(item)
  state[id] = { ...(state[id] || {}), stopped: true, stoppedAt: new Date().toISOString() }
  await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text: `Stopped watching ${id}` })
  await telegramApi('editMessageReplyMarkup', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } })
  await reply(`🛑 Stopped <b>${escHtml(id)}</b>. /start ${escHtml(id)} to resume it.`)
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
      if (update.callback_query) await handleStopButton(update.callback_query, watchlist, state, chatId)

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

  // Confirm handled updates now, so the phone's quick "any commands?" check doesn't see them again
  await telegramApi('getUpdates', { offset: state._meta.telegramOffset, limit: 1, timeout: 0 })
  return result
}
