import { sleep } from './util.js'

export async function fetchWithRetry(url, options = {}, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, options)
      if (res.ok) return res
      if (res.status >= 500) {
        console.warn(`⚠️ Server error ${res.status}, retry ${i + 1}/${retries}`)
        await sleep(1000 * (i + 1))
        continue
      }
      return res // 4xx - don't retry
    } catch (err) {
      if (i === retries - 1) throw err
      console.warn(`⚠️ Fetch failed, retry ${i + 1}/${retries}: ${err.message}`)
      await sleep(1000 * (i + 1))
    }
  }
}
