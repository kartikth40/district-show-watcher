// Text formatting helpers shared by notifications

const FORMAT_PREFIX = /^(?:\d+D|IMAX|4DX|MX4D|SCREENX|ICE|DOLBY)\s+/i

function titleCase(text) {
  return text.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}

// Seat categories of a show, cheapest first.
// "3D PREMIO (RECLINER)" -> name "Premio (Recliner)", short "Recl" (short is for the narrow timeline blocks)
export function seatCategories(areas) {
  return (areas || [])
    .filter((a) => a.price || a.sAvail != null)
    .map((a) => {
      let label = String(a.label || 'Seats').trim()
      while (FORMAT_PREFIX.test(label)) label = label.replace(FORMAT_PREFIX, '')
      const inner = /\(([^)]+)\)/.exec(label)?.[1]
      const word = (inner || label).split(/\s+/)[0]
      return {
        name: titleCase(label),
        short: titleCase(word.length > 7 ? word.slice(0, 4) : word),
        price: a.price || null,
        avail: a.sAvail ?? null,
        total: a.sTotal ?? null,
      }
    })
    .sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))
}

function formatSeatCategories(areas) {
  if (!areas || !areas.length) return ''

  // Show compact per-category availability
  const parts = areas
    .filter((a) => a.sAvail !== null && a.sAvail !== undefined)
    .map((a) => `${a.label}: ${a.sAvail}/${a.sTotal}`)

  if (parts.length === 0) return ''
  return parts.join(' | ')
}

export function formatPriceRange(areas) {
  if (!areas || !areas.length) return ''

  const prices = areas.map((a) => a.price).filter(Boolean).sort((a, b) => a - b)
  if (prices.length === 0) return ''

  const min = prices[0]
  const max = prices[prices.length - 1]

  if (min === max) return `₹${min}`
  return `₹${min}–₹${max}`
}

export function formatSessionDetails(sessions, movies) {
  if (!sessions.length) return ''

  // Group sessions by movie
  const movieMap = new Map()
  for (const movie of movies) {
    movieMap.set(movie.id, movie)
  }

  const sessionsByMovie = new Map()
  for (const session of sessions) {
    const movieId = session.mid
    if (!sessionsByMovie.has(movieId)) {
      sessionsByMovie.set(movieId, [])
    }
    sessionsByMovie.get(movieId).push(session)
  }

  let details = ''
  for (const [movieId, movieSessions] of sessionsByMovie) {
    const movie = movieMap.get(movieId)
    const movieName = movie?.name || movieId
    const format = movieSessions[0]?.scrnFmt || ''
    const premiumLabel = movieSessions[0]?.premiumLabel || ''

    // Movie header with format
    details += `\n🎥 ${movieName}`
    if (premiumLabel) details += ` (${premiumLabel})`
    else if (format) details += ` (${format})`
    details += '\n'

    // Movie metadata: duration, censor, genres
    if (movie) {
      const meta = []
      if (movie.duration) meta.push(`${movie.duration} min`)
      if (movie.censor) meta.push(movie.censor)
      if (movie.grn?.length) meta.push(movie.grn.join(', '))
      if (meta.length) details += `   ℹ️ ${meta.join(' • ')}\n`
    }

    for (const session of movieSessions) {
      const time = session.showTimeText || '?'
      const avail = session.avail
      const total = session.total
      const fillPct = total > 0 ? Math.round(((total - avail) / total) * 100) : 0
      const lang = session.lang || ''

      let fillIndicator = '🟢'
      if (session.statusColor === 'Y') fillIndicator = '🟡'
      else if (session.statusColor === 'R') fillIndicator = '🔴'

      // Price range from areas
      const priceStr = formatPriceRange(session.areas)

      // Per-category seat availability
      const seatsStr = formatSeatCategories(session.areas)

      details += `   ${fillIndicator} ${time}`
      if (lang) details += ` [${lang}]`
      details += ` - ${avail}/${total} seats`
      if (fillPct > 50) details += ` (${fillPct}%)`
      if (priceStr) details += ` • ${priceStr}`
      details += '\n'

      // Show per-category breakdown
      if (seatsStr) details += `      ${seatsStr}\n`
    }
  }

  return details
}

export function formatDateRange(dates) {
  if (!dates.length) return 'none'
  if (dates.length === 1) return formatDate(dates[0])

  const sorted = [...dates].sort()
  const first = formatDate(sorted[0])
  const last = formatDate(sorted[sorted.length - 1])
  return `${first} → ${last} (${sorted.length} days)`
}

export function formatDate(dateStr) {
  return new Date(dateStr).toLocaleDateString('en-IN', {
    timeZone: 'UTC', // dateStr is a plain YYYY-MM-DD
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}
