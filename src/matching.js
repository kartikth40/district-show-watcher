import Fuse from 'fuse.js'

// Fuzzy match threshold (0 = perfect match, 1 = match anything)
// 0.4 is a good balance: tolerates typos and abbreviations but won't match unrelated strings
const FUZZY_THRESHOLD = 0.4

export function fuzzyMatchMovies(movies, movieFilter) {
  if (!movieFilter) return movies

  const fuse = new Fuse(movies, {
    keys: ['name', 'label'],
    threshold: FUZZY_THRESHOLD,
    ignoreLocation: true, // don't care where in the string the match is
    includeScore: true,
  })

  const results = fuse.search(movieFilter)

  if (results.length === 0) {
    console.log(`   ⚠️ No fuzzy match for "${movieFilter}" in [${movies.map((m) => m.name).join(', ')}]`)
    return []
  }

  console.log(
    `   🎯 Fuzzy matched "${movieFilter}" → ${results.map((r) => `"${r.item.name}" (score: ${r.score.toFixed(3)})`).join(', ')}`
  )

  return results.map((r) => r.item)
}

export function fuzzyMatchFormat(sessions, formatFilter) {
  if (!formatFilter) return sessions

  // Format matching is simpler - case-insensitive includes is sufficient
  // since formats are short strings like "IMAX 2D", "4DX", "2D"
  const filterLower = formatFilter.toLowerCase()
  const matched = sessions.filter((s) => {
    const fmt = (s.scrnFmt || '').toLowerCase()
    const premLabel = (s.premiumLabel || '').toLowerCase()
    return fmt.includes(filterLower) || premLabel.includes(filterLower)
  })

  if (matched.length === 0) {
    console.log(`   ⚠️ No format match for "${formatFilter}"`)
  }

  return matched
}
