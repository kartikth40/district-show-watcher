import { execFileSync } from 'child_process'
import { isActive, loadWatchlist, watcherIdOf } from './config.js'
import { loadState, saveState, commitStateIfChanged } from './state.js'
import { processTelegramUpdates } from './commands.js'
import { markError, markHealthy } from './errors.js'
import { notifyAllExpired, sendHeartbeat } from './notifications.js'
import { triggerDisableWorkflow } from './workflow.js'
import { checkCinemaWatcher } from './watchers/cinema.js'
import { checkMovieWatcher } from './watchers/movie.js'
import { isExpired, sleep, todayISO } from './util.js'

function shouldSendHeartbeat(state) {
  if (process.env.HEARTBEAT_ENABLED !== 'true') return false
  const last = state._meta?.lastHeartbeatDate
  return last !== todayISO()
}

export async function checkForNewDates() {
  const watchlist = loadWatchlist()
  const state = loadState()
  let stateChanged = false

  // Telegram commands first (answered once per run, before the check)
  let cmd = { changed: false }
  try {
    cmd = await processTelegramUpdates(watchlist, state)
    if (cmd.changed) stateChanged = true
  } catch (err) {
    console.error(`❌ Telegram update check failed: ${err.message}`)
  }


  // /update pulled new code: this process still runs the old code and watchlist, so save state and run the
  // check in a fresh process instead (it sees no pending commands, so it won't restart again)
  if (cmd.updated) {
    saveState(state)
    commitStateIfChanged()
    console.log('🔁 Code updated, restarting run with the new code')
    try {
      execFileSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', timeout: 420000 })
    } catch (err) {
      console.error(`❌ Restarted run failed: ${err.message}`)
    }
    return
  }

  const activeWatchers = watchlist.filter((item) => isActive(item, state))

  if (activeWatchers.length === 0) {
    console.log('🏁 All watchers expired or stopped')
    if (stateChanged) {
      saveState(state)
      commitStateIfChanged()
    }
    if (process.env.ALLOW_AUTO_DISABLE !== 'true') {
      console.log('⚠️ Auto-disable is not allowed. Exiting.')
      return
    }
    await notifyAllExpired()
    await triggerDisableWorkflow()
    console.log('ℹ️ Disable workflow triggered')
    process.exit(0)
  }

  if (shouldSendHeartbeat(state)) {
    await sendHeartbeat(activeWatchers.length)
    state._meta = {
      ...(state._meta || {}),
      lastHeartbeatDate: todayISO(),
    }
    stateChanged = true
  }

  for (const item of watchlist) {
    if (!item.enabled) continue

    const watcherId = watcherIdOf(item)

    if (state[watcherId]?.stopped) {
      console.log(`🛑 Skipping stopped watcher: ${watcherId}`)
      continue
    }

    if (isExpired(item.expiresAt)) {
      console.log(`⏹ Skipping expired watcher: ${watcherId}`)
      continue
    }

    const prev = { count: state[watcherId]?.consecutiveErrors || 0, notified: state[watcherId]?.errorNotified }

    try {
      const changed =
        item.type === 'movie' ? (await checkMovieWatcher(item, state)).changed : await checkCinemaWatcher(item, state)
      if (changed) stateChanged = true
      if (await markHealthy(state, watcherId, prev)) stateChanged = true
    } catch (err) {
      console.error(`   ❌ Error: ${err.message}`)
      if (await markError(state, watcherId, err, item)) stateChanged = true
    }

    await sleep(1500)
  }

  if (stateChanged) {
    saveState(state)
    commitStateIfChanged()
  }
}
