import { fetchWithRetry } from './http.js'
import { escHtml } from './util.js'
import { watcherIdOf, watcherKey } from './config.js'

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

  console.log('   🖼️ Telegram timeline image sent')
  return true
}

async function telegramApi(method, body) {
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

export async function processTelegramUpdates(watchlist, state) {
  if (!process.env.TELEGRAM_BOT_TOKEN) return false

  const json = await telegramApi('getUpdates', {
    offset: state._meta?.telegramOffset,
    timeout: 0,
    allowed_updates: ['callback_query'],
  })
  const updates = json?.result || []
  if (updates.length === 0) return false

  for (const update of updates) {
    state._meta = { ...(state._meta || {}), telegramOffset: update.update_id + 1 }

    const cb = update.callback_query
    if (!cb?.data?.startsWith('stop:')) continue

    // Only accept clicks coming from the configured chat
    if (String(cb.message?.chat?.id) !== String(process.env.TELEGRAM_CHAT_ID)) continue

    const key = cb.data.slice('stop:'.length)
    const item = watchlist.find((w) => watcherKey(watcherIdOf(w)) === key)
    if (!item) {
      await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text: 'Unknown watcher' })
      continue
    }

    const id = watcherIdOf(item)
    state[id] = { ...(state[id] || {}), stopped: true, stoppedAt: new Date().toISOString() }
    console.log(`🛑 Stop clicked for ${id}`)

    await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text: `Stopped watching ${id}` })
    await telegramApi('editMessageReplyMarkup', {
      chat_id: cb.message.chat.id,
      message_id: cb.message.message_id,
      reply_markup: { inline_keyboard: [] },
    })
    await sendTelegram(
      `🛑 Stopped watching <b>${escHtml(id)}</b>.\nTo resume, remove "stopped" from its entry in state.json.`,
      { parse_mode: 'HTML' }
    )
  }

  return true
}

export function stopKeyboard(watcherId) {
  return { inline_keyboard: [[{ text: '🛑 Stop watching', callback_data: `stop:${watcherKey(watcherId)}` }]] }
}
