// Movie page data (type: "movie" watchers), e.g.
// https://www.district.in/movies/avengers-doomsday-movie-tickets-in-gurgaon-MV176735?frmtid=Mm5dpqTqJz
// The city comes from the URL ("-in-gurgaon-"); frmtid picks one language/format group.
// The page embeds (in __NEXT_DATA__) the open dates and, for one date, every nearby cinema with its shows.
import { fetchWithRetry } from '../http.js'

const UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36'

// A date far enough ahead that it has no shows: the page for it is ~30 KB instead of ~400 KB
// but still lists every open date, which is all a routine check needs.
const PROBE_DAYS_AHEAD = 120

function buildLocationCookie(loc) {
  if (!loc) return null
  // Build the location JSON that district.in expects in the cookie
  const locationObj = {
    lat: loc.lat,
    long: loc.lon,
    title: loc.title || 'Location',
    subtitle: loc.subtitle || '',
    cityId: loc.cityId || 1,
    cityName: loc.cityName || 'Delhi NCR',
    pCityKey: loc.pCityKey || '',
    pCityName: loc.pCityName || '',
    countryId: '1',
    countryKey: 'india',
  }
  return `location=${encodeURIComponent(JSON.stringify(locationObj))}`
}

function withParam(url, key, value) {
  const u = new URL(url)
  u.searchParams.set(key, value)
  return u.toString()
}

async function fetchPage(url, location) {
  const headers = { 'User-Agent': UA }
  const cookie = buildLocationCookie(location)
  if (cookie) headers.Cookie = cookie

  const res = await fetchWithRetry(url, { headers })
  if (!res || !res.ok) throw new Error(`HTTP ${res?.status || 'unknown'} fetching ${url}`)

  const html = await res.text()
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/)
  if (!match) throw new Error('Could not find __NEXT_DATA__ in movie page response')

  const data = JSON.parse(match[1]).props?.pageProps?.data
  const ss = data?.serverState
  if (!ss) throw new Error('No serverState in movie page')

  const contentId = String(data.contentId || Object.keys(ss.movieContents || ss.mdpV2MovieData || {})[0] || '')
  const content = ss.movieContents?.[contentId] || {}
  const sessionsEntry = ss.movieSessions ? Object.values(ss.movieSessions)[0] : null
  const v2 = ss.mdpV2MovieData?.[contentId]

  const showDates = sessionsEntry?.data?.sessionDates || sessionsEntry?.meta?.showDates || v2?.showDates || []
  const frmtid = new URL(url).searchParams.get('frmtid')
  const group = (content.languageFormatGroups || []).find((g) => g.fmtGrpId === frmtid || g.format === frmtid)

  const cinemas = (sessionsEntry?.arrangedSessions || []).map((c) => ({
    id: c.entityCode,
    name: c.entityName || c.data?.name || `Cinema ${c.entityCode}`,
    distance: Number(c.data?.distanceFromUser ?? NaN),
    sessions: c.sessions || [],
  }))

  return {
    contentId,
    movieName: content.name || sessionsEntry?.meta?.movie?.name || v2?.movie?.name || 'Unknown movie',
    duration: Number(content.duration) || null,
    language: group?.language || group?.lang || '',
    city: String(data.cityLabel || data.cityName || '').replace(/\b[a-z]/g, (ch) => ch.toUpperCase()),
    isReleased: content.isReleased ?? sessionsEntry?.meta?.isReleased ?? null,
    showDates: [...showDates].sort(),
    cinemas,
  }
}

// Open dates only (cheap): asks for a date with no shows
export async function fetchMovieDates(movieUrl, location) {
  const probe = new Date(Date.now() + PROBE_DAYS_AHEAD * 86400000).toISOString().slice(0, 10)
  const page = await fetchPage(withParam(movieUrl, 'fromdate', probe), location)
  return { ...page, cinemas: [] }
}

// One date with every cinema and show
export async function fetchMovieDay(movieUrl, date, location) {
  const page = await fetchPage(withParam(movieUrl, 'fromdate', date), location)
  // Keep only that date's shows (the page should already be scoped to it)
  for (const c of page.cinemas) c.sessions = c.sessions.filter((s) => !s.showDate || s.showDate === date)
  page.cinemas = page.cinemas.filter((c) => c.sessions.length > 0)
  return page
}

// Backwards-compatible shape for older callers
export async function fetchMoviePage(movieUrl, location) {
  return fetchMovieDates(movieUrl, location)
}
