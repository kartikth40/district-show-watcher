// Movie page data (type: "movie" watchers)
import { fetchWithRetry } from '../http.js'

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

export async function fetchMoviePage(movieUrl, location) {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36',
  }

  // Add location cookie if provided - district.in uses this to scope cinemas to your area
  const locationCookie = buildLocationCookie(location)
  if (locationCookie) {
    headers['Cookie'] = locationCookie
  }

  const res = await fetchWithRetry(movieUrl, { headers })

  if (!res || !res.ok) {
    throw new Error(`HTTP ${res?.status || 'unknown'} fetching ${movieUrl}`)
  }

  const html = await res.text()

  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/)
  if (!match) {
    throw new Error('Could not find __NEXT_DATA__ in movie page response')
  }

  const nextData = JSON.parse(match[1])
  const pageType = nextData.props?.pageProps?.type
  const data = nextData.props?.pageProps?.data

  if (!data) {
    throw new Error('No data found in movie page __NEXT_DATA__')
  }

  const serverState = data.serverState
  if (!serverState?.movieData) {
    throw new Error('No serverState.movieData found')
  }

  // movieData is keyed by contentId (numeric string)
  const contentId = Object.keys(serverState.movieData)[0]
  if (!contentId) {
    throw new Error('No contentId found in movieData')
  }

  const movieEntry = serverState.movieData[contentId]
  const movieName = movieEntry.movie?.name || 'Unknown Movie'
  const showDates = movieEntry.showDates || []
  const cinemas = movieEntry.cinemas || []
  const isReleased = data.movieData?.meta?.isReleased ?? null

  return {
    pageType,
    contentId,
    movieName,
    showDates,
    cinemas,
    isReleased,
  }
}
