import fs from 'fs'
import { isExpired } from './util.js'

const WATCHLIST_FILE = './watchlist.json'

export function loadWatchlist() {
  return JSON.parse(fs.readFileSync(WATCHLIST_FILE, 'utf8'))
}

export function deriveIdFromUrl(url) {
  // Extract slug from URL: "pvr-imax-with-laser-priya-vasant-vihar-new-delhi-in-gurgaon-CD1022246"
  const match = url.match(/\/movies\/([^?]+)$/)
  return match ? match[1] : url
}

export function watcherIdOf(item) {
  return item.id || deriveIdFromUrl(item.url)
}

export function isActive(item, state) {
  return item.enabled && !isExpired(item.expiresAt) && !state[watcherIdOf(item)]?.stopped
}
