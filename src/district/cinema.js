// Cinema page data (via __NEXT_DATA__ JSON embedded in the SSR page)
import { fetchWithRetry } from '../http.js'
import { sleep } from '../util.js'

async function fetchCinemaPage(baseUrl) {
  const res = await fetchWithRetry(baseUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    },
  })

  if (!res || !res.ok) {
    throw new Error(`HTTP ${res?.status || 'unknown'} fetching ${baseUrl}`)
  }

  const html = await res.text()

  // Extract __NEXT_DATA__ JSON from SSR page
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/)
  if (!match) {
    throw new Error('Could not find __NEXT_DATA__ in response')
  }

  const nextData = JSON.parse(match[1])
  const serverState = nextData.props?.pageProps?.data?.serverState

  if (!serverState) {
    throw new Error('No serverState found in __NEXT_DATA__')
  }

  // Key is the cinema ID, or cinema ID + date (e.g. "73292026-12-17") when ?fromdate= is used
  const cinemaId = Object.keys(serverState).find((k) => /^\d+/.test(k))
  if (!cinemaId) {
    throw new Error('No cinema ID found in serverState')
  }

  const cinemaData = serverState[cinemaId]

  return {
    sessionDates: cinemaData.data?.sessionDates || [],
    sessions: cinemaData.pageData?.sessions || [],
    movies: cinemaData.meta?.movies || [],
    cinema: cinemaData.meta?.cinema || {},
    cinemaId,
  }
}

// The SSR page only embeds sessions for one date (the default, or ?fromdate=).
// Fetch every available date and merge, so movies listed only on later dates are found.
export async function fetchCinemaData(baseUrl) {
  const first = await fetchCinemaPage(baseUrl)
  const movies = new Map()
  const sessions = new Map()
  const add = (page) => {
    for (const m of page.movies) movies.set(m.id, m)
    for (const s of page.sessions) sessions.set(s.sid ?? `${s.mid}-${s.showTime}-${s.scrnFmt}`, s)
  }
  add(first)

  // The default page already holds the first date's sessions, so start from the second date
  const sep = baseUrl.includes('?') ? '&' : '?'
  for (const date of first.sessionDates.slice(1)) {
    await sleep(500)
    try {
      add(await fetchCinemaPage(`${baseUrl}${sep}fromdate=${date}`))
    } catch (err) {
      console.warn(`   ⚠️ Could not fetch sessions for ${date}: ${err.message}`)
    }
  }

  return { ...first, movies: [...movies.values()], sessions: [...sessions.values()] }
}
