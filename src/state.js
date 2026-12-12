import fs from 'fs'
import { execSync } from 'child_process'

const STATE_FILE = './state.json'

export function loadState() {
  if (!fs.existsSync(STATE_FILE)) return {}
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
}

export function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
}

export function commitStateIfChanged() {
  try {
    execSync('git config user.name "github-actions[bot]"')
    execSync('git config user.email "github-actions[bot]@users.noreply.github.com"')

    execSync('git add state.json')
    execSync('git diff --cached --quiet || git commit -m "chore: update watcher state"')
    execSync('git push')

    console.log('📦 state.json committed')
  } catch (err) {
    console.log('ℹ️ No state changes to commit')
  }
}
