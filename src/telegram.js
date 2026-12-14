import { fetchWithRetry } from './http.js'

// Messages and photos sent in this run (lets /check report "nothing new" when no alert went out)
export let sentCount = 0

export async function sendTelegram(message, extra = {}) {
  const url = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`

  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: process.env.TELEGRAM_CHAT_ID,
      text: message,
      ...extra,
    }),
  })

  if (!res || !res.ok) {
    console.error('❌ Telegram notification failed:', res?.status)
    return
  }

  sentCount++
  console.log('   📨 Telegram notification sent')
}

// Uploads a PNG as a photo (multipart). Returns true on success.
export async function sendTelegramPhoto(png, caption = '', extra = {}) {
  const url = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendPhoto`

  const form = new FormData()
  form.append('chat_id', String(process.env.TELEGRAM_CHAT_ID))
  form.append('photo', new Blob([png], { type: 'image/png' }), 'timeline.png')
  if (caption) form.append('caption', caption)
  for (const [k, v] of Object.entries(extra)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v))

  const res = await fetchWithRetry(url, { method: 'POST', body: form })

  if (!res || !res.ok) {
    console.error('❌ Telegram photo failed:', res?.status, await res?.text().catch(() => ''))
    return false
  }

  sentCount++
  console.log('   🖼️ Telegram timeline image sent')
  return true
}

// Calls any Bot API method. Returns the parsed response, or null on failure.
export async function telegramApi(method, body) {
  const url = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res) return null
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.ok) {
    console.error(`❌ Telegram ${method} failed: ${res.status} ${json?.description || ''}`)
    return null
  }
  return json
}
