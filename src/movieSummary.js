// Turns one date of a movie page into what the alert image and /list show:
// totals for the day, the pinned cinemas (always shown, even when far or not showing) and the nearest few.

export const NEAREST_COUNT = 5

const words = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

// "pvr priya" matches a cinema whose name contains every word of the pin
export function pinMatches(pin, cinemaName) {
  const have = new Set(words(cinemaName))
  return words(pin).every((w) => have.has(w))
}

// "Miraj Maximum : Metropollis Mall, Gurugram" -> { name: "Miraj Maximum", place: "Metropollis Mall, Gurugram" }
export function splitCinemaName(full) {
  const s = String(full).trim()
  const i = s.indexOf(':')
  if (i > 0) return { name: s.slice(0, i).trim(), place: s.slice(i + 1).trim() }
  const j = s.indexOf(',')
  if (j > 0) return { name: s.slice(0, j).trim(), place: s.slice(j + 1).trim() }
  return { name: s, place: '' }
}

function prices(sessions) {
  return sessions.flatMap((s) => (s.areas || []).map((a) => a.price).filter(Boolean))
}

export function priceRange(sessions) {
  const p = prices(sessions)
  if (!p.length) return ''
  const lo = Math.min(...p)
  const hi = Math.max(...p)
  return lo === hi ? `₹${lo}` : `₹${lo}–${hi}`
}

function cinemaSummary(c) {
  const sorted = [...c.sessions].sort((a, b) => String(a.showTimeLocal || a.showTime).localeCompare(String(b.showTimeLocal || b.showTime)))
  return {
    ...splitCinemaName(c.name),
    fullName: c.name,
    distance: Number.isFinite(c.distance) ? c.distance : null,
    price: priceRange(c.sessions),
    shows: sorted.map((s) => ({ time: s.showTimeText || String(s.showTimeLocal || '').slice(11, 16), status: s.statusColor || 'G', format: s.premiumLabel || s.scrnFmt || '' })),
  }
}

/**
 * @param {object} day     result of fetchMovieDay
 * @param {string[]} pins  pinnedCinemas from the watchlist
 */
export function summarizeDay(date, day, pins = []) {
  const all = [...day.cinemas].sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9))
  const used = new Set()
  const pinned = pins.map((pin) => {
    const c = all.find((x) => pinMatches(pin, x.name))
    if (c) used.add(c.id)
    return { pin, cinema: c ? cinemaSummary(c) : null }
  })
  const nearest = all.filter((c) => !used.has(c.id)).slice(0, NEAREST_COUNT).map(cinemaSummary)
  const sessions = all.flatMap((c) => c.sessions)
  return {
    date,
    cinemaCount: all.length,
    showCount: sessions.length,
    price: priceRange(sessions),
    pinned,
    nearest,
    moreCount: Math.max(0, all.length - used.size - nearest.length),
  }
}
