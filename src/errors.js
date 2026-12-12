import { sendTelegram } from './telegram.js'
import { escHtml } from './util.js'

const DEFAULT_ERROR_ALERT_AFTER = 3 // consecutive failed runs before an error alert is sent

export async function markError(state, watcherId, err, item) {
  const ws = (state[watcherId] ||= {})
  ws.consecutiveErrors = (ws.consecutiveErrors || 0) + 1
  ws.lastError = err.message

  const threshold = item.errorAlertAfter ?? DEFAULT_ERROR_ALERT_AFTER
  if (ws.consecutiveErrors >= threshold && !ws.errorNotified) {
    const blocked = /HTTP (403|429)/.test(err.message) ? '\nThe site is probably blocking requests.' : ''
    await sendTelegram(
      `⚠️ Watcher failing: <b>${escHtml(watcherId)}</b>\n` +
        `${ws.consecutiveErrors} failed runs in a row.\n` +
        `Last error: ${escHtml(err.message)}${blocked}`,
      { parse_mode: 'HTML' }
    )
    ws.errorNotified = true
  }
  return true
}

export async function markHealthy(state, watcherId, prev) {
  if (!prev.count) return false
  const ws = state[watcherId]
  if (ws) {
    delete ws.consecutiveErrors
    delete ws.errorNotified
    delete ws.lastError
  }
  if (prev.notified) {
    await sendTelegram(`✅ Watcher recovered: <b>${escHtml(watcherId)}</b>`, { parse_mode: 'HTML' })
  }
  return true
}
