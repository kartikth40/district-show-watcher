// Cinema watcher: new dates, new shows of the watched movie, and seat-fill changes
import { fetchCinemaData } from '../district/cinema.js'
import { fuzzyMatchFormat, fuzzyMatchMovies } from '../matching.js'
import { notify, notifyMovieNotListed, notifyShows } from '../notifications.js'
import { watcherIdOf } from '../config.js'
import { escHtml, todayIST } from '../util.js'

const STATUS_RANK = { G: 0, Y: 1, R: 2 } // session fill status: green / yellow (filling fast) / red (almost full)

function statusRank(color) {
  return STATUS_RANK[color] ?? 0
}

// Tracks every known show in state[id].shows so we can alert on NEW shows and on fill-status changes.
// Returns true when state changed.
async function trackShows(ctx, ws, sessions, movies) {
  const known = ws.shows || {}
  const firstRun = !ws.shows
  const minRank = { yellow: 1, red: 2 }[ctx.seatAlerts] ?? Infinity // seatAlerts: "off" | "yellow" | "red"

  const current = {}
  const newSessions = []
  const filling = []

  for (const s of sessions) {
    const key = String(s.sid)
    const status = s.statusColor || 'G'
    const prev = known[key]
    if (!prev) newSessions.push(s)
    else if (statusRank(status) > statusRank(prev.status) && statusRank(status) >= minRank) filling.push(s)
    current[key] = { date: s.showDate, time: s.showTimeText, lang: s.lang, status }
  }

  // Keep known shows that vanished from the page only while still upcoming, so they don't re-alert if they reappear
  const today = todayIST()
  const kept = Object.fromEntries(Object.entries(known).filter(([, v]) => !v.date || v.date >= today))
  const merged = { ...kept, ...current }

  let alerted = false

  if (newSessions.length > 0) {
    if (firstRun && ws.movieNotified) {
      // State from before show tracking existed: record current shows without re-alerting
      console.log(`   📝 Recorded ${newSessions.length} existing shows (no alert)`)
    } else {
      const heading = firstRun
        ? `🎬 <b>${escHtml(ctx.movieFilter)}</b> is now listed!`
        : `🆕 <b>New shows</b> for ${escHtml(ctx.movieFilter)}`
      await notifyShows(ctx, newSessions, movies, heading, { allSessions: sessions, highlightLabel: 'NEW' })
      alerted = true
    }
    ws.movieNotified = true
  }

  if (filling.length > 0) {
    await notifyShows(ctx, filling, movies, `🔥 <b>Filling fast</b> - ${escHtml(ctx.movieFilter)}`, {
      allSessions: sessions,
      highlightLabel: 'FILLING',
    })
  }

  const changed = JSON.stringify(merged) !== JSON.stringify(known) || firstRun
  ws.shows = merged
  return { changed, alerted }
}

// Applies the watcher's movieFilter (fuzzy) and formatFilter to a cinema page's data.
// Shared by the cron check and the /now command.
export function filterShows(item, cinemaData) {
  let relevantMovies = cinemaData.movies
  let movieNotListed = false
  if (item.movieFilter) {
    relevantMovies = fuzzyMatchMovies(cinemaData.movies, item.movieFilter)
    if (relevantMovies.length === 0) {
      console.log(`   ⚠️ Movie "${item.movieFilter}" not found at this cinema`)
      movieNotListed = true
    }
  }

  let relevantSessions = cinemaData.sessions
  if (!movieNotListed && item.movieFilter) {
    const movieIds = new Set(relevantMovies.map((m) => m.id))
    relevantSessions = relevantSessions.filter((s) => movieIds.has(s.mid))
  }
  if (!movieNotListed && item.formatFilter) {
    relevantSessions = fuzzyMatchFormat(relevantSessions, item.formatFilter)
  }
  if (movieNotListed) relevantSessions = []

  return { relevantMovies, relevantSessions, movieNotListed }
}

export async function checkCinemaWatcher(item, state) {
  const watcherId = watcherIdOf(item)
  console.log(`🔍 Checking: ${watcherId}`)

  const cinemaData = await fetchCinemaData(item.url)
  const cinemaName = cinemaData.cinema.name || 'Unknown Cinema'
  console.log(`   📍 ${cinemaName}`)

  const ws = (state[watcherId] ||= {})
  const ctx = { ...item, id: watcherId, cinema: cinemaName }
  let changed = false

  const { relevantMovies, relevantSessions, movieNotListed } = filterShows(item, cinemaData)

  // Use all sessionDates for date tracking (even if movie not listed)
  const dates = cinemaData.sessionDates
  if (dates.length === 0) {
    console.warn('   ⚠️ No dates found, skipping.')
    return changed
  }
  console.log(`   📅 Dates: ${dates.join(', ')}`)

  // New-show and seat-fill alerts for the watched movie
  let showAlertSent = false
  if (item.movieFilter && !movieNotListed) {
    const result = await trackShows(ctx, ws, relevantSessions, relevantMovies)
    showAlertSent = result.alerted
    if (result.changed) changed = true
  }

  const maxDate = dates[dates.length - 1]
  const lastSeen = ws.lastMaxDate

  if (!lastSeen) {
    ws.lastMaxDate = maxDate
    ws.dates = dates
    console.log(`   📌 Initial state saved`)
    return true
  }

  if (maxDate > lastSeen) {
    const previousDates = ws.dates || []
    const newDates = dates.filter((d) => !previousDates.includes(d) && d > lastSeen)

    if (movieNotListed) {
      // Movie not listed yet but new dates appeared - notify with what IS playing
      await notifyMovieNotListed(ctx, newDates, cinemaData.movies)
    } else if (!showAlertSent) {
      // (when new shows were found, that alert already covers the new dates)
      await notify(ctx, maxDate, newDates, relevantSessions, relevantMovies)
    }

    ws.lastMaxDate = maxDate
    ws.dates = dates
    changed = true
  } else {
    console.log(`   ⏸ No new dates`)
  }

  return changed
}
