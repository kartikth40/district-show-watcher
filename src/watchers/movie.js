import { fetchMoviePage } from '../district/movie.js'
import { sendTelegram } from '../telegram.js'
import { formatDate } from '../format.js'
import { deriveIdFromUrl } from '../config.js'
import { todayISO } from '../util.js'

export async function checkMovieWatcher(item, state) {
  const watcherId = item.id || deriveIdFromUrl(item.url)
  console.log(`🎬 Checking movie watcher: ${watcherId}`)

  const data = await fetchMoviePage(item.url, item.location)
  console.log(`   🎥 ${data.movieName} - showDates: ${data.showDates.length}, cinemas: ${data.cinemas.length}, isReleased: ${data.isReleased}`)

  const watcherState = state[watcherId] || {}

  // Already notified - nothing to do
  if (watcherState.bookingNotified) {
    console.log(`   ✅ Already notified for this movie, skipping`)
    return { changed: false, watcherId }
  }

  // Check if booking has started (showDates is non-empty)
  if (data.showDates.length === 0) {
    console.log(`   ⏸ Booking not yet open`)
    // Save initial state so we track it
    if (!state[watcherId]) {
      state[watcherId] = { bookingNotified: false, lastChecked: todayISO() }
      return { changed: true, watcherId }
    }
    state[watcherId].lastChecked = todayISO()
    return { changed: true, watcherId }
  }

  // 🎉 Booking has started! Send one-time notification
  const datesStr = data.showDates.slice(0, 5).map(formatDate).join(', ')
  const moreStr = data.showDates.length > 5 ? ` (+${data.showDates.length - 5} more)` : ''

  let message = `🎬 Booking OPEN - ${data.movieName}!\n\n`
  message += `📅 Dates: ${datesStr}${moreStr}\n`

  if (item.formatFilter) {
    message += `🎞️ Wanted format: ${item.formatFilter}\n`
  }

  // Include nearby cinemas if returned
  if (data.cinemas.length > 0) {
    message += `\n🏟️ Cinemas near you:\n`
    for (const cinema of data.cinemas.slice(0, 8)) {
      const name = cinema.cinemaInfo?.name || cinema.cinemaInfo?.label || `Cinema ${cinema.id}`
      const dist = cinema.distanceFromUser ? ` (${cinema.distanceFromUser})` : ''
      message += `   • ${name}${dist}\n`
    }
    if (data.cinemas.length > 8) {
      message += `   ... and ${data.cinemas.length - 8} more\n`
    }
  }

  message += `\n🔗 ${item.url}\n\nBook fast 👀`

  await sendTelegram(message)
  console.log(`   🚨 Booking-started notification sent!`)

  // Mark as notified - won't notify again
  state[watcherId] = {
    bookingNotified: true,
    notifiedAt: todayISO(),
    showDates: data.showDates,
  }

  return { changed: true, watcherId }
}
