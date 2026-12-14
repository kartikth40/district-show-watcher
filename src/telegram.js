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

// Sends one or more PNGs. Several go out as one album (sendMediaGroup, max 10 each); the caption sits on the
// first image. Returns true when everything was sent.
export async function sendTelegramPhotos(pngs, caption = '', extra = {}) {
  if (pngs.length === 0) return false
  if (pngs.length === 1) return sendTelegramPhoto(pngs[0], caption, extra)

  let ok = true
  for (let i = 0; i < pngs.length; i += 10) {
    const batch = pngs.slice(i, i + 10)
    const form = new FormData()
    form.append('chat_id', String(process.env.TELEGRAM_CHAT_ID))
    const media = batch.map((_, j) => ({
      type: 'photo',
      media: `attach://p${j}`,
      ...(i === 0 && j === 0 && caption ? { caption, ...extra } : {}),
    }))
    form.append('media', JSON.stringify(media))
    batch.forEach((png, j) => form.append(`p${j}`, new Blob([png], { type: 'image/png' }), `timeline-${i + j + 1}.png`))

    const res = await fetchWithRetry(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMediaGroup`, { method: 'POST', body: form })
    if (!res || !res.ok) {
      console.error('❌ Telegram album failed:', res?.status, await res?.text().catch(() => ''))
      ok = false
      continue
    }
    sentCount++
    console.log(`   🖼️ Telegram album sent (${batch.length} images)`)
  }
  return ok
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
