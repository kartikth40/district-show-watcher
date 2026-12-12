import 'dotenv/config'
import { checkForNewDates } from './src/run.js'

console.log('🚀 District watcher run started')

try {
  await checkForNewDates()
  console.log('✅ Run completed')
} catch (err) {
  console.error('❌ Run failed:', err)
  process.exit(1)
}
