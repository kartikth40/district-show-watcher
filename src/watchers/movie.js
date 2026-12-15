// Movie watcher (type: "movie"): alerts when new show dates open for a movie across a city's cinemas.
// Each run makes one cheap request for the open dates (~30 KB). Only when a date is new does it fetch that
// date's full page (~300-450 KB) to show the day's totals, the pinned cinemas and the nearest few.
import { fetchMovieDates, fetchMovieDay } from '../district/movie.js'
import { sendTelegram, sendTelegramPhotos } from '../telegram.js'
import { formatDate } from '../format.js'
import { watcherIdOf } from '../config.js'
import { escHtml } from '../util.js'
import { summarizeDay } from '../movieSummary.js'
import { renderMovieDays } from '../movieCard.js'

const MAX_NEW_DATES = 6 // dates fetched and drawn per alert; more are listed by name only
const TG_TEXT_MAX = 3900

export const movieSubtitle = (page) => [page.language, page.city].filter(Boolean).join(' · ')

// Fetches and summarises the given dates (in order)
export async function loadDays(item, dates) {
  const days = []
  for (const date of dates) {
    const day = await fetchMovieDay(item.url, date, item.location)
    days.push(summarizeDay(date, day, item.pinnedCinemas || []))
  }
  return days
}

// Text version of the day summaries (used by /list and as the alert fallback); split under Telegram's limit
export function movieDaysText(item, title, subtitle, days, heading) {
  const lines = [heading, `🎬 <b>${escHtml(title)}</b>${subtitle ? ` · ${escHtml(subtitle)}` : ''}`]
  const cinemaLines = (c) => {
    const meta = [c.distance != null ? `${c.distance.toFixed(1)} km` : '', c.price].filter(Boolean).join(' · ')
    const times = c.shows.map((s) => `${s.status === 'R' ? '🔴' : s.status === 'Y' ? '🟡' : '🟢'}${s.time}`).join('  ')
    return [`<b>${escHtml(c.name)}</b>${meta ? ` · ${escHtml(meta)}` : ''}`, `      ${escHtml(times)}`]
  }
  for (const d of days) {
    lines.push('', `📅 <b>${escHtml(formatDate(d.date))}</b> · ${d.cinemaCount} cinemas · ${d.showCount} shows${d.price ? ` · ${escHtml(d.price)}` : ''}`)
    for (const p of d.pinned) lines.push(...(p.cinema ? cinemaLines(p.cinema).map((l, i) => (i ? l : `📌 ${l}`)) : [`📌 <b>${escHtml(p.pin)}</b> · no shows`]))
    for (const c of d.nearest) lines.push(...cinemaLines(c))
    if (d.moreCount) lines.push(`<i>+${d.moreCount} more cinemas</i>`)
  }
  lines.push('', `<a href="${escHtml(item.url)}">Book now 👀</a>`)

  const messages = []
  let cur = ''
  for (const line of lines) {
    if (cur && cur.length + line.length + 1 > TG_TEXT_MAX) {
      messages.push(cur.trimEnd())
      cur = ''
    }
    cur += `${line}\n`
  }
  if (cur.trim()) messages.push(cur.trimEnd())
  return messages
}

async function notifyNewDates(item, page, newDates, firstRun) {
  const shown = newDates.slice(0, MAX_NEW_DATES)
  const days = await loadDays(item, shown)
  const subtitle = movieSubtitle(page)
  const label = shown.map(formatDate).join(', ') + (newDates.length > shown.length ? ` +${newDates.length - shown.length} more` : '')
  const heading = firstRun ? `🎬 <b>Booking open</b> · ${escHtml(page.movieName)}` : `🗓️ <b>New dates open</b> · ${escHtml(page.movieName)}`
  console.log(`   🚨 NOTIFY - ${firstRun ? 'booking open' : 'new dates'}: ${newDates.join(', ')}`)

  if (item.timelineImage !== false) {
    try {
      const pngs = renderMovieDays(page.movieName, subtitle, days)
      const caption = `${heading}\n📅 ${escHtml(label)}\n<a href="${escHtml(item.url)}">Book now 👀</a> · <i>/list for text</i>`
      if (await sendTelegramPhotos(pngs, caption, { parse_mode: 'HTML' })) return
    } catch (err) {
      console.error(`   ⚠️ Movie image failed: ${err.message}`)
    }
  }
  for (const text of movieDaysText(item, page.movieName, subtitle, days, heading)) {
    await sendTelegram(text, { parse_mode: 'HTML', disable_web_page_preview: true })
  }
}

export async function checkMovieWatcher(item, state) {
  const watcherId = watcherIdOf(item)
  console.log(`🎬 Checking movie watcher: ${watcherId}`)

  const page = await fetchMovieDates(item.url, item.location)
  console.log(`   🎥 ${page.movieName} · ${movieSubtitle(page) || 'no city'} · dates: ${page.showDates.join(', ') || 'none'}`)

  const ws = (state[watcherId] ||= {})
  // State from the old one-time "booking open" mode: its saved dates count as already seen
  const known = ws.dates || ws.showDates || null
  const firstRun = known === null && !ws.bookingNotified

  const newDates = page.showDates.filter((d) => !(known || []).includes(d))
  const changed = JSON.stringify(ws.dates) !== JSON.stringify(page.showDates)

  if (page.showDates.length === 0) {
    console.log('   ⏸ Booking not open yet')
  } else if (newDates.length === 0) {
    console.log('   ⏸ No new dates')
  } else {
    await notifyNewDates(item, page, newDates, firstRun)
  }

  ws.dates = page.showDates
  delete ws.showDates
  delete ws.bookingNotified
  delete ws.notifiedAt
  delete ws.lastChecked
  return { changed: changed || newDates.length > 0, watcherId }
}
