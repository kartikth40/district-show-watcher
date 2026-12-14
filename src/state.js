import fs from 'fs'
import { execSync } from 'child_process'

// STATE_FILE lets a device keep its own state outside git, e.g. STATE_FILE=./state.local.json on the phone.
export const STATE_FILE = process.env.STATE_FILE || './state.json'

export function loadState() {
  if (!fs.existsSync(STATE_FILE)) return {}
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
}

export function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
}

// Commits and pushes state.json so GitHub Actions runs remember it between runs.
// Set COMMIT_STATE=false to keep state on this device only (no git, no token needed).
export function commitStateIfChanged() {
  if (process.env.COMMIT_STATE === 'false') return

  try {
    // Use the bot identity only on GitHub Actions, without touching the repo's git config
    const identity =
      process.env.GITHUB_ACTIONS === 'true'
        ? '-c user.name="github-actions[bot]" -c user.email="github-actions[bot]@users.noreply.github.com" '
        : ''

    execSync(`git add ${JSON.stringify(STATE_FILE)}`)
    execSync(`git diff --cached --quiet || git ${identity}commit -m "chore: update watcher state"`)
    execSync('git push')

    console.log('📦 state.json committed')
  } catch (err) {
    console.log('ℹ️ No state changes to commit')
  }
}
