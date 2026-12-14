import 'dotenv/config'
import { checkForNewDates } from './src/run.js'

console.log('🚀 District watcher run started')

try {
  await checkForNewDates()
  console.log('✅ Run completed')
  // Exit now instead of waiting for idle keep-alive sockets to close, so the process
  // (and the Termux task on Android) ends as soon as the check is done
  process.exit(0)
} catch (err) {
  console.error('❌ Run failed:', err)
  process.exit(1)
}
