import { fetchWithRetry } from './http.js'

export async function triggerDisableWorkflow() {
  const url = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/disable-watcher.yml/dispatches`

  const response = await fetchWithRetry(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WORKFLOW_DISPATCH_TOKEN}`,
      Accept: 'application/vnd.github+json',
    },
    body: JSON.stringify({ ref: 'main' }),
  })

  if (!response || !response.ok) {
    const errorText = await response?.text()
    throw new Error(`GitHub API error: ${response?.status} - ${errorText}`)
  }

  console.log('🛑 Disable watcher workflow triggered successfully')
}
