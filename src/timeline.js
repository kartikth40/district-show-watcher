// Renders a "day timeline" PNG: one row per language/format, one card per show (start -> start + duration).
// Each card lists seat categories (price + seats left) and an occupancy bar. Built as SVG and rasterised
// with resvg using the bundled Roboto fonts, so it looks the same locally and on GitHub Actions.
import { Resvg } from '@resvg/resvg-js'
import { fileURLToPath } from 'url'
import { escHtml } from './util.js'
import { seatCategories } from './format.js'

// fontFiles, not fontBuffers: with buffers resvg-js takes ~260 ms per instance (vs ~2 ms), which made measuring slow
const FONT_FILES = ['Roboto-Regular.ttf', 'Roboto-Bold.ttf'].map((f) =>
  fileURLToPath(new URL(`../assets/fonts/${f}`, import.meta.url))
)
const FONT_OPTS = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Roboto' }

// Layout
const W = 1000 // layout width
const OUT_W = 1600 // PNG width
const MARGIN = 20 // outer margin around day panels
const PAD_L = 160 // row label column (from the image's left edge)
const PAD_R = 40
const CHART_W = W - PAD_L - PAD_R
const LANE_GAP = 16 // room above each card for the NEW / FILLING pill
const MAX_CATS = 4 // seat-category lines per card
const CAT_LINE_H = 16
const MAX_DAYS = 3
const DEFAULT_DURATION = 150 // minutes, when the movie has no duration

// Palette: dark neutral base, one accent for highlights, soft status colours
const C = {
  bg: '#0d1015',
  panel: '#141920',
  panelLine: '#1f2630',
  grid: '#232b36',
  card: '#1b222c',
  cardLine: '#2a3340',
  track: '#2a3340',
  text: '#f2f5f9',
  muted: '#9aa5b5',
  faint: '#5f6b7b',
  accent: '#a78bfa',
}
const STATUS = {
  G: { color: '#34d399', label: 'Available' },
  Y: { color: '#fbbf24', label: 'Filling fast' },
  R: { color: '#f87171', label: 'Almost full' },
}

const statusOf = (code) => STATUS[code] || STATUS.G

function startMinutes(s) {
  const m = /T(\d{2}):(\d{2})/.exec(s.showTimeLocal || '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function hourLabel(minutes) {
  const h = Math.floor(minutes / 60) % 24
  return `${h % 12 === 0 ? 12 : h % 12} ${h >= 12 ? 'PM' : 'AM'}`
}

function dayLabel(dateStr) {
  return new Date(dateStr).toLocaleDateString('en-IN', {
    timeZone: 'UTC', // dateStr is a plain YYYY-MM-DD
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
}

// Real rendered text width (px) using the bundled font. Roboto digits all share one width, so every digit is
// measured as "0": "₹1180" and "₹2200" share one cache entry and only a few distinct strings get measured.
const widthCache = new Map()
function textW(text, size, bold = false) {
  const norm = String(text).replace(/[0-9]/g, '0')
  const key = `${size}|${bold ? 'b' : 'r'}|${norm}`
  if (!widthCache.has(key)) {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="80"><text x="0" y="50" font-family="Roboto" ` +
      `font-size="${size}"${bold ? ' font-weight="bold"' : ''}>${escHtml(norm)}</text></svg>`
    const box = norm.trim() ? new Resvg(svg, { font: FONT_OPTS }).getBBox() : null
    widthCache.set(key, box ? box.x + box.width : 0)
  }
  return widthCache.get(key)
}

// Card text sizes and spacing
const CAT_SIZE = 11.5
const TIME_SIZE = 16
const CARD_PAD_L = 14 // after the 4px status strip
const CARD_PAD_R = 10
const COL_GAP = 8 // seat name -> price
const SEATS_GAP = 12 // price -> seats left
const CARD_GAP = 6 // horizontal gap between cards in the same lane

// Greedy lane packing so overlapping shows in the same row stack instead of covering each other
function packLanes(blocks) {
  const laneEnds = []
  for (const b of [...blocks].sort((a, c) => a.bx - c.bx)) {
    let lane = laneEnds.findIndex((end) => end + CARD_GAP <= b.bx)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = b.bx + b.bw
    b.lane = lane
  }
  return laneEnds.length || 1
}

// Column widths for the seat lines of a set of cards, so name / price / seats never touch
function measureColumns(linesList) {
  const cols = { label: 0, price: 0, seats: 0 }
  for (const lines of linesList) {
    for (const l of lines) {
      cols.label = Math.max(cols.label, textW(l.label, CAT_SIZE))
      cols.price = Math.max(cols.price, textW(l.price, CAT_SIZE))
      cols.seats = Math.max(cols.seats, textW(l.seats, CAT_SIZE, true))
    }
  }
  return cols
}

// Narrowest card that fits the show time and all three columns
function minCardWidth(cols, times) {
  const seatsBlock = cols.label + (cols.price ? COL_GAP + cols.price : 0) + (cols.seats ? SEATS_GAP + cols.seats : 0)
  const timeW = Math.max(0, ...times.map((t) => textW(t, TIME_SIZE, true)))
  return Math.ceil(4 + CARD_PAD_L + Math.max(seatsBlock, timeW) + CARD_PAD_R)
}

// Seat lines for one card: [{ label, price, seats, status }]
function cardLines(s) {
  // seatCategories sorts by price, so look the status up by matching values instead of index
  let lines = seatCategories(s.areas).map((c) => {
    const area = (s.areas || []).find((a) => a.price === c.price && a.sAvail === c.avail)
    return {
      label: c.short,
      price: c.price ? `₹${c.price}` : '',
      seats: c.avail != null ? String(c.avail) : '',
      status: area?.statusColor || s.statusColor,
    }
  })
  if (lines.length > MAX_CATS) {
    const extra = lines.length - (MAX_CATS - 1)
    lines = [...lines.slice(0, MAX_CATS - 1), { label: `+${extra} more`, price: '', seats: '', status: null }]
  }
  if (lines.length === 0) lines = [{ label: 'Seats', price: '', seats: String(s.avail ?? ''), status: s.statusColor }]
  return lines
}

function renderCard({ s, bx, by, bw, bh, cols, flagged, badge, clipId }) {
  const st = statusOf(s.statusColor)
  const inner = bx + 4 + CARD_PAD_L
  const right = bx + bw - CARD_PAD_R
  const priceX = inner + cols.label + COL_GAP
  const out = []

  out.push(`<clipPath id="${clipId}"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="10"/></clipPath>`)
  out.push(
    `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="10" fill="${C.card}" ` +
      `stroke="${flagged ? C.accent : C.cardLine}" stroke-width="${flagged ? 2 : 1}"/>`
  )

  out.push(`<g clip-path="url(#${clipId})">`)
  // Status accent strip on the left edge
  out.push(`<rect x="${bx}" y="${by}" width="4" height="${bh}" fill="${st.color}"/>`)

  // Show time
  out.push(`<text x="${inner}" y="${by + 24}" font-size="${TIME_SIZE}" font-weight="bold" fill="${C.text}">${escHtml(s.showTimeText || '')}</text>`)

  // Seat categories in three aligned columns: name | price | seats left (right-aligned, coloured by that area's status)
  cardLines(s).forEach((l, i) => {
    const ly = by + 46 + i * CAT_LINE_H
    out.push(`<text x="${inner}" y="${ly}" font-size="${CAT_SIZE}" fill="${C.muted}">${escHtml(l.label)}</text>`)
    if (l.price) out.push(`<text x="${priceX}" y="${ly}" font-size="${CAT_SIZE}" fill="${C.text}">${escHtml(l.price)}</text>`)
    if (l.seats) {
      const color = l.status ? statusOf(l.status).color : C.muted
      out.push(`<text x="${right}" y="${ly}" font-size="${CAT_SIZE}" font-weight="bold" text-anchor="end" fill="${color}">${escHtml(l.seats)}</text>`)
    }
  })

  // Occupancy bar: how much of the hall is sold
  const total = Number(s.total) || 0
  const sold = total > 0 ? Math.min(1, Math.max(0, (total - Number(s.avail || 0)) / total)) : 0
  const barY = by + bh - 11
  const barW = right - inner
  out.push(`<rect x="${inner}" y="${barY}" width="${barW}" height="3" rx="1.5" fill="${C.track}"/>`)
  if (sold > 0) {
    out.push(`<rect x="${inner}" y="${barY}" width="${Math.max(3, barW * sold)}" height="3" rx="1.5" fill="${st.color}"/>`)
  }
  out.push(`</g>`)

  // Highlight pill above the card's top-right corner
  if (flagged) {
    const pw = textW(badge, 10, true) + 16
    const px = bx + bw - pw - 8
    out.push(`<rect x="${px}" y="${by - 9}" width="${pw}" height="18" rx="9" fill="${C.accent}"/>`)
    out.push(
      `<text x="${px + pw / 2}" y="${by + 4}" font-size="10" font-weight="bold" letter-spacing="0.6" ` +
        `text-anchor="middle" fill="${C.bg}">${escHtml(badge)}</text>`
    )
  }

  return out.join('')
}

/**
 * @param {object} opts
 * @param {string} opts.title           movie name
 * @param {string} opts.cinema          cinema name
 * @param {object[]} opts.sessions      sessions to draw (all relevant shows)
 * @param {object[]} opts.movies        movies (for duration)
 * @param {Set<string>} opts.highlightIds  session ids to mark with a badge
 * @param {string} opts.highlightLabel  badge text, e.g. "NEW"
 * @returns {Buffer|null} PNG, or null when there is nothing to draw
 */
export function renderTimeline({ title, cinema, sessions, movies, highlightIds = new Set(), highlightLabel = 'NEW' }) {
  const durationById = new Map(movies.map((m) => [m.id, Number(m.duration) || DEFAULT_DURATION]))

  const shows = sessions
    .map((s) => {
      const start = startMinutes(s)
      if (start === null) return null
      const dur = durationById.get(s.mid) || DEFAULT_DURATION
      return { s, start, end: start + dur, date: s.showDate || String(s.showTimeLocal).split('T')[0] }
    })
    .filter(Boolean)
  if (shows.length === 0) return null

  // Days to draw: the ones with highlighted shows (or all days if none), max MAX_DAYS, in date order
  const allDates = [...new Set(shows.map((d) => d.date))].sort()
  const flaggedDates = allDates.filter((d) => shows.some((x) => x.date === d && highlightIds.has(String(x.s.sid))))
  const pool = flaggedDates.length ? flaggedDates : allDates
  const dates = pool.slice(0, MAX_DAYS)
  const hiddenDays = pool.length - dates.length
  const drawn = shows.filter((d) => dates.includes(d.date))

  // Shared time axis across all drawn days, whole hours
  const axisStart = Math.floor(Math.min(...drawn.map((d) => d.start)) / 60) * 60
  let axisEnd = Math.ceil(Math.max(...drawn.map((d) => d.end)) / 60) * 60
  if (axisEnd - axisStart < 180) axisEnd = axisStart + 180

  // Same columns on every card, so cards line up and nothing overlaps
  for (const d of drawn) d.lines = cardLines(d.s)
  const cols = measureColumns(drawn.map((d) => d.lines))
  const minW = minCardWidth(cols, drawn.map((d) => d.s.showTimeText || ''))

  // A late show's card may need room past its end time: add hours until the widest card fits
  const latestStart = Math.max(...drawn.map((d) => d.start))
  while (PAD_L + ((latestStart - axisStart) / (axisEnd - axisStart)) * CHART_W + minW > PAD_L + CHART_W) axisEnd += 60
  const x = (m) => PAD_L + ((m - axisStart) / (axisEnd - axisStart)) * CHART_W

  // Label every N hours (1, 2, 3, 4 or 6) so labels never run into each other; gridlines stay hourly
  const hourPx = (60 / (axisEnd - axisStart)) * CHART_W
  const labelW = textW('12 PM', 10.5) + 10
  const labelStep = [1, 2, 3, 4, 6].find((n) => n * hourPx >= labelW) || 6
  for (const d of drawn) {
    d.bx = x(d.start)
    d.bw = Math.max(x(d.end) - d.bx - CARD_GAP, minW)
  }

  // Same card height everywhere: time + one line per seat category + occupancy bar
  const maxLines = Math.max(...drawn.map((d) => d.lines.length))
  const cardH = 36 + maxLines * CAT_LINE_H + 12

  const body = []
  let clip = 0

  // Header
  body.push(`<text x="${MARGIN + 8}" y="44" font-size="26" font-weight="bold" fill="${C.text}">${escHtml(title)}</text>`)
  body.push(`<text x="${MARGIN + 8}" y="70" font-size="14" fill="${C.muted}">${escHtml(cinema)}</text>`)
  body.push(
    `<text x="${W - MARGIN - 8}" y="70" font-size="12" text-anchor="end" fill="${C.faint}">` +
      `seat · price · <tspan font-weight="bold" fill="${C.muted}">seats left</tspan></text>`
  )
  let y = 92

  for (const date of dates) {
    const dayShows = drawn.filter((d) => d.date === date)

    // Rows: one per language + format
    const rows = new Map()
    for (const d of dayShows) {
      const fmt = d.s.premiumLabel || d.s.scrnFmt || ''
      const key = `${d.s.lang || 'Other'}|${fmt}`
      if (!rows.has(key)) rows.set(key, { lang: d.s.lang || 'Other', fmt, blocks: [] })
      rows.get(key).blocks.push(d)
    }
    const rowList = [...rows.values()].sort((a, b) => a.lang.localeCompare(b.lang))
    for (const row of rowList) row.lanes = packLanes(row.blocks)

    const headerH = 46
    const axisH = 22
    const rowsH = rowList.reduce((sum, r) => sum + r.lanes * (cardH + LANE_GAP) + 8, 0)
    const panelH = headerH + axisH + rowsH + 14
    const panelTop = y

    // Day panel
    body.push(
      `<rect x="${MARGIN}" y="${panelTop}" width="${W - MARGIN * 2}" height="${panelH}" rx="14" ` +
        `fill="${C.panel}" stroke="${C.panelLine}" stroke-width="1"/>`
    )
    body.push(`<text x="${MARGIN + 20}" y="${panelTop + 30}" font-size="17" font-weight="bold" fill="${C.text}">${escHtml(dayLabel(date))}</text>`)
    body.push(
      `<text x="${W - MARGIN - 20}" y="${panelTop + 30}" font-size="12" text-anchor="end" fill="${C.faint}">` +
        `${dayShows.length} show${dayShows.length === 1 ? '' : 's'}</text>`
    )

    // Hour axis + dashed grid
    const axisY = panelTop + headerH
    const gridTop = axisY + axisH - 4
    const gridBottom = panelTop + panelH - 12
    for (let m = axisStart; m <= axisEnd; m += 60) {
      const gx = x(m)
      if (((m - axisStart) / 60) % labelStep === 0) body.push(`<text x="${gx}" y="${axisY + 10}" font-size="10.5" text-anchor="middle" fill="${C.faint}">${hourLabel(m)}</text>`)
      body.push(`<line x1="${gx}" y1="${gridTop}" x2="${gx}" y2="${gridBottom}" stroke="${C.grid}" stroke-width="1" stroke-dasharray="2 5"/>`)
    }

    // Rows and cards
    let ry = axisY + axisH
    const cards = []
    for (const row of rowList) {
      body.push(`<text x="${MARGIN + 20}" y="${ry + LANE_GAP + 22}" font-size="15" font-weight="bold" fill="${C.text}">${escHtml(row.lang)}</text>`)
      if (row.fmt) body.push(`<text x="${MARGIN + 20}" y="${ry + LANE_GAP + 40}" font-size="10.5" letter-spacing="0.4" fill="${C.faint}">${escHtml(row.fmt)}</text>`)

      for (const b of row.blocks) {
        const by = ry + LANE_GAP + b.lane * (cardH + LANE_GAP)
        cards.push(
          renderCard({
            s: b.s,
            bx: b.bx,
            by,
            bw: b.bw,
            bh: cardH,
            cols,
            flagged: highlightIds.has(String(b.s.sid)),
            badge: highlightLabel,
            clipId: `c${clip++}`,
          })
        )
      }
      ry += row.lanes * (cardH + LANE_GAP) + 8
    }
    body.push(...cards)

    y = panelTop + panelH + 14
  }

  // Footer legend
  y += 6
  let lx = MARGIN + 8
  for (const key of ['G', 'Y', 'R']) {
    body.push(`<circle cx="${lx + 5}" cy="${y + 6}" r="5" fill="${STATUS[key].color}"/>`)
    body.push(`<text x="${lx + 16}" y="${y + 10}" font-size="12" fill="${C.muted}">${STATUS[key].label}</text>`)
    lx += 16 + textW(STATUS[key].label, 12) + 24
  }
  const pw = textW(highlightLabel, 10, true) + 16
  body.push(`<rect x="${lx}" y="${y - 3}" width="${pw}" height="18" rx="9" fill="${C.accent}"/>`)
  body.push(`<text x="${lx + pw / 2}" y="${y + 10}" font-size="10" font-weight="bold" letter-spacing="0.6" text-anchor="middle" fill="${C.bg}">${escHtml(highlightLabel)}</text>`)
  body.push(`<text x="${lx + pw + 8}" y="${y + 10}" font-size="12" fill="${C.muted}">in this alert</text>`)
  if (hiddenDays > 0) {
    body.push(`<text x="${W - MARGIN - 8}" y="${y + 10}" font-size="12" text-anchor="end" fill="${C.faint}">+${hiddenDays} more day${hiddenDays > 1 ? 's' : ''}</text>`)
  }
  const H = y + 30

  const svg =
    // Output is OUT_W px wide: the SVG size scales the W-wide layout 
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OUT_W}" height="${Math.round((H * OUT_W) / W)}" viewBox="0 0 ${W} ${H}" font-family="Roboto">` +
    `<rect width="${W}" height="${H}" fill="${C.bg}"/>` +
    body.join('') +
    `</svg>`

  const resvg = new Resvg(svg, {
    font: FONT_OPTS,
  })
  return resvg.render().asPng()
}
