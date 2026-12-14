import { sendTelegram, sendTelegramPhotos } from './telegram.js'
import { renderTimelines } from './timeline.js'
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

const TG_TEXT_MAX = 3900 // Telegram allows 4096 characters per message; keep a margin for entities

// Text listing of shows, grouped by date -> movie/format -> language, one line per show plus one per seat type.
// Returns one or more HTML messages: lines are never split, and every line is valid HTML on its own.
export function showsText(item, sessions, movies, heading) {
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

  const lines = [heading, `📍 ${escHtml(item.cinema)}`]
  for (const [date, group] of byDate) {
    lines.push('', `📅 <b>${escHtml(formatDate(date))}</b>`)
    for (const [mid, list] of group) {
      const movie = movieById.get(mid)
      const fmt = list[0].premiumLabel || list[0].scrnFmt || ''
      const meta = [fmt, movie?.duration ? `${movie.duration} min` : '', movie?.censor || '']
      lines.push(`<i>${escHtml(meta.filter(Boolean).join(' · '))}</i>`)

      const byLang = new Map()
      for (const s of list) {
        const lang = s.lang || 'Other'
        if (!byLang.has(lang)) byLang.set(lang, [])
        byLang.get(lang).push(s)
      }
      for (const [lang, ss] of byLang) {
        lines.push('', `<b>${escHtml(lang)}</b>`)
        for (const s of ss) {
          const dot = s.statusColor === 'R' ? '🔴' : s.statusColor === 'Y' ? '🟡' : '🟢'
          const time = s.showTimeText || String(s.showTimeLocal || '').split('T')[1]?.slice(0, 5) || '?'
          const cats = seatCategories(s.areas)
          lines.push(`${dot} <b>${escHtml(time)}</b> · ${s.avail} left`)
          if (cats.length === 0) {
            const price = formatPriceRange(s.areas)
            if (price) lines.push(`      ${escHtml(price)}`)
          }
          for (const c of cats) {
            const parts = [c.name, c.price ? `₹${c.price}` : '', c.avail != null ? `${c.avail} left` : '']
            lines.push(`      ${escHtml(parts.filter(Boolean).join(' · '))}`)
          }
        }
      }
    }
  }
  lines.push('', `<a href="${escHtml(item.url)}">Book now 👀</a>`)

  const messages = []
  let current = ''
  for (const line of lines) {
    if (current && current.length + line.length + 1 > TG_TEXT_MAX) {
      messages.push(current.trimEnd())
      current = ''
    }
    current += `${line}\n`
  }
  if (current.trim()) messages.push(current.trimEnd())
  return messages
}

export async function sendShowsText(item, sessions, movies, heading) {
  for (const text of showsText(item, sessions, movies, heading)) {
    await sendTelegram(text, { parse_mode: 'HTML', disable_web_page_preview: true })
  }
}

// Show alerts ("now listed", "New shows", "Filling fast") are sent as calendar image(s) only, with a short
// caption (heading, cinema, booking link). /list sends the text version. Falls back to text when
// item.timelineImage === false or the image can't be made, so an alert is never lost.
// The images draw all of the movie's shows (opts.allSessions) and tag the ones this alert is about.
export async function notifyShows(item, sessions, movies, heading, opts = {}) {
  console.log(`   🚨 NOTIFY - ${heading.replace(/<[^>]+>/g, '')}`)

  if (item.timelineImage !== false) {
    const caption = `${heading}\n📍 ${escHtml(item.cinema)}\n<a href="${escHtml(item.url)}">Book now 👀</a> · <i>/list for text</i>`
    if (await sendTimelineImages(item, sessions, movies, caption, opts)) return
  }
  await sendShowsText(item, sessions, movies, heading)
}

async function sendTimelineImages(item, sessions, movies, caption, { allSessions, highlightLabel = 'NEW' } = {}) {
  try {
    const pngs = renderTimelines({
      title: item.movieFilter || movies[0]?.name || 'Shows',
      cinema: item.cinema,
      sessions: allSessions || sessions,
      movies,
      highlightIds: new Set(sessions.map((s) => String(s.sid))),
      highlightLabel,
    })
    return pngs.length > 0 && (await sendTelegramPhotos(pngs, caption, { parse_mode: 'HTML' }))
  } catch (err) {
    console.error(`   ⚠️ Timeline image failed: ${err.message}`)
    return false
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
