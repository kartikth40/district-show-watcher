import { sendTelegram, sendTelegramPhoto, stopKeyboard } from './telegram.js'
import { renderTimeline } from './timeline.js'
import { escHtml } from './util.js'
import { formatDate, formatDateRange, formatPriceRange, formatSessionDetails, seatCategories } from './format.js'

export async function notify(item, newMaxDate, newDates, sessions, movies) {
  console.log('   🚨 NOTIFY - new date detected:', newMaxDate)

  const newDatesFormatted = newDates.length > 0 ? formatDateRange(newDates) : formatDate(newMaxDate)

  let message =
    `🎬 New show dates available!\n\n` + `📍 ${item.cinema}\n` + `📅 New: ${newDatesFormatted}\n`

  if (item.movieFilter) {
    message += `🔎 Filter: "${item.movieFilter}"`
    if (item.formatFilter) message += ` (${item.formatFilter})`
    message += '\n'
  }

  // Add session details if available
  if (sessions.length > 0) {
    const sessionInfo = formatSessionDetails(sessions, movies)
    if (sessionInfo) {
      message += `\n📋 Shows today:${sessionInfo}`
    }
  }

  message += `\n🔗 ${item.url}\n\nBook fast 👀`

  await sendTelegram(message)
}

// Sends a compact, mobile-friendly alert grouped by date -> movie/format -> language.
// Every message carries a "Stop watching" button; clicking it stops this watcher (see processTelegramUpdates).
// After the text, a day-timeline image is sent (unless item.timelineImage === false). It draws all of the
// movie's shows (opts.allSessions) and outlines the ones this alert is about with opts.highlightLabel.
export async function notifyShows(item, sessions, movies, heading, opts = {}) {
  console.log(`   🚨 NOTIFY - ${heading.replace(/<[^>]+>/g, '')}`)

  const movieById = new Map(movies.map((m) => [m.id, m]))
  const sortKey = (s) => s.showTimeISO || s.showTimeLocal || s.showTime
  const sorted = [...sessions].sort((a, b) => String(sortKey(a)).localeCompare(String(sortKey(b))))

  // date -> movie id -> sessions
  const byDate = new Map()
  for (const s of sorted) {
    const date = s.showDate || String(s.showTimeLocal || s.showTime).split('T')[0]
    if (!byDate.has(date)) byDate.set(date, new Map())
    const group = byDate.get(date)
    if (!group.has(s.mid)) group.set(s.mid, [])
    group.get(s.mid).push(s)
  }

  let message = `${heading}\n📍 ${escHtml(item.cinema)}\n`

  for (const [date, group] of byDate) {
    message += `\n📅 <b>${escHtml(formatDate(date))}</b>\n`
    for (const [mid, list] of group) {
      const movie = movieById.get(mid)
      const fmt = list[0].premiumLabel || list[0].scrnFmt || ''
      const meta = [fmt, movie?.duration ? `${movie.duration} min` : '', movie?.censor || '']
      message += `<i>${escHtml(meta.filter(Boolean).join(' · '))}</i>\n`

      const byLang = new Map()
      for (const s of list) {
        const lang = s.lang || 'Other'
        if (!byLang.has(lang)) byLang.set(lang, [])
        byLang.get(lang).push(s)
      }
      for (const [lang, ss] of byLang) {
        message += `\n<b>${escHtml(lang)}</b>\n`
        for (const s of ss) {
          const dot = s.statusColor === 'R' ? '🔴' : s.statusColor === 'Y' ? '🟡' : '🟢'
          const time = s.showTimeText || String(s.showTimeLocal || '').split('T')[1]?.slice(0, 5) || '?'
          const cats = seatCategories(s.areas)
          message += `${dot} <b>${escHtml(time)}</b> · ${s.avail} left\n`
          if (cats.length === 0) {
            const price = formatPriceRange(s.areas)
            if (price) message += `      ${escHtml(price)}\n`
          }
          for (const c of cats) {
            const parts = [c.name, c.price ? `₹${c.price}` : '', c.avail != null ? `${c.avail} left` : '']
            message += `      ${escHtml(parts.filter(Boolean).join(' · '))}\n`
          }
        }
      }
    }
  }

  message += `\n<a href="${escHtml(item.url)}">Book now 👀</a>`

  await sendTelegram(message, {
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: stopKeyboard(item.id),
  })

  if (item.timelineImage !== false) await sendTimelineImage(item, sessions, movies, opts)
}

async function sendTimelineImage(item, sessions, movies, { allSessions, highlightLabel = 'NEW' } = {}) {
  try {
    const png = renderTimeline({
      title: item.movieFilter || movies[0]?.name || 'Shows',
      cinema: item.cinema,
      sessions: allSessions || sessions,
      movies,
      highlightIds: new Set(sessions.map((s) => String(s.sid))),
      highlightLabel,
    })
    if (png) await sendTelegramPhoto(png)
  } catch (err) {
    // The text alert already went out; never fail the run over the image
    console.error(`   ⚠️ Timeline image failed: ${err.message}`)
  }
}

export async function notifyMovieNotListed(item, newDates, allMovies) {
  console.log('   🚨 NOTIFY - new dates but movie not listed yet')

  const newDatesFormatted = newDates.length > 0 ? formatDateRange(newDates) : 'new dates'

  let message =
    `📅 New dates at cinema - "${item.movieFilter}" not yet listed\n\n` +
    `📍 ${item.cinema}\n` +
    `📅 New: ${newDatesFormatted}\n`

  if (item.formatFilter) {
    message += `🎞️ Wanted: ${item.formatFilter}\n`
  }

  // Show what movies ARE currently playing
  if (allMovies.length > 0) {
    message += `\n🎥 Currently showing:\n`
    for (const movie of allMovies) {
      const fmt = movie.scrnFmt ? ` (${movie.scrnFmt})` : ''
      message += `   • ${movie.name}${fmt}\n`
    }
  }

  message += `\n⏳ Keep watching - your movie may be added soon\n`
  message += `🔗 ${item.url}`

  await sendTelegram(message)
}

export async function notifyAllExpired() {
  const message =
    `🛑 District watcher stopped\n\n` +
    `All configured movies/cinemas have expired or been stopped.\n` +
    `Cron job has been disabled automatically.`

  await sendTelegram(message)
}

export async function sendHeartbeat(activeWatchersCount) {
  const message = `💓 District watcher heartbeat\n\nActive watchers: ${activeWatchersCount}\n`

  await sendTelegram(message)
  console.log('💓 Heartbeat sent')
}
