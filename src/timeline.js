// Renders a "day timeline" PNG: one row per language/format, one card per show (start -> start + duration).
// Each card has three sections: header (time, end time, status), seat rows (name, price, capacity bar)
// and a footer (hall fill). Built as SVG and rasterised with resvg using the bundled fonts,
// so it looks the same locally, on GitHub Actions and on Android. Fonts: see assets/fonts/README.md.
import { Resvg } from '@resvg/resvg-js'
import { fileURLToPath } from 'url'
import { escHtml } from './util.js'
import { seatCategories } from './format.js'

// fontFiles, not fontBuffers: with buffers resvg-js takes ~260 ms per instance (vs ~2 ms), which made measuring slow
const DISPLAY = 'Plus Jakarta Sans' // title, weekday, date, show times
const BODY = 'Inter' // everything else
const FONT_FILES = ['PlusJakartaSans-Bold.ttf', 'Inter-Regular.ttf', 'Inter-Medium.ttf', 'Inter-Bold.ttf'].map((f) =>
  fileURLToPath(new URL(`../assets/fonts/${f}`, import.meta.url))
)
const FONT_OPTS = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: BODY }

// ---------- Layout ----------
const BASE_CHART_W = 790 // narrowest time axis (SVG units); widened so every card fits its exact runtime
const MAX_CHART_W = 3000 // safety cap for very short shows over a very long day
const OUT_MAX = 2560 // longest PNG side: Telegram resizes photos to at most 2560 px, so this is the most detail it keeps
const MARGIN = 20 // outer margin around day panels
const PAD_L = 170 // row label column
const PAD_R = 40
const MAX_DAYS = 3
const DEFAULT_DURATION = 150 // minutes, when the movie has no duration

// Card
const MAX_CATS = 4 // seat rows per card
const CARD_PAD = 12
const CARD_R = 12
const HEAD_H = 46 // time + end time
const CAT_ROW_H = 29 // name/price line + capacity bar
const CATS_PAD = 10 // space above and below the seat rows
const FOOT_H = 26
const BAR_H = 5
const LANE_GAP = 18 // vertical gap between lanes (room for the NEW tag)
const LOW_SEATS = 10 // show "N left" when a section has this few seats

// Text sizes
const TIME_SIZE = 16
const SUB_SIZE = 10.5
const CAT_SIZE = 11.5
const FOOT_SIZE = 10.5

// ---------- Palette ----------
const C = {
  bgTop: '#0c0f14',
  bgBottom: '#11151c',
  panel: '#131820',
  panelLine: '#1e2530',
  grid: '#1f2731',
  cardTop: '#1d242e',
  cardBottom: '#181e27',
  cardLine: '#2a3340',
  divider: '#262e3a',
  track: '#262f3b',
  text: '#f3f5f8',
  muted: '#9aa5b5',
  faint: '#5d6878',
  accent: '#a78bfa',
  chip: '#1c2230',
}
const STATUS = {
  G: { color: '#34d399', label: 'Available' },
  Y: { color: '#fbbf24', label: 'Filling fast' },
  R: { color: '#f87171', label: 'Almost full' },
}
const statusOf = (code) => STATUS[code] || STATUS.G

// ---------- Helpers ----------
function startMinutes(s) {
  const m = /T(\d{2}):(\d{2})/.exec(s.showTimeLocal || '')
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function clockLabel(minutes) {
  const t = ((minutes % 1440) + 1440) % 1440
  const h = Math.floor(t / 60)
  const m = t % 60
  return `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

function hourLabel(minutes) {
  const h = Math.floor(minutes / 60) % 24
  return `${h % 12 === 0 ? 12 : h % 12} ${h >= 12 ? 'PM' : 'AM'}`
}

function dateParts(dateStr) {
  const d = new Date(dateStr)
  const opt = (o) => d.toLocaleDateString('en-IN', { timeZone: 'UTC', ...o }) // dateStr is a plain YYYY-MM-DD
  return { day: opt({ day: 'numeric' }), month: opt({ month: 'short' }).toUpperCase(), weekday: opt({ weekday: 'long' }), full: opt({ day: 'numeric', month: 'long' }) }
}

// Real rendered text width (px) with the bundled fonts, cached per string. `weight` is true (700) or a number.
const widthCache = new Map()
function textW(text, size, weight = 400, family = BODY) {
  const norm = String(text)
  const wt = weight === true ? 700 : weight || 400
  const key = `${family}|${size}|${wt}|${norm}`
  if (!widthCache.has(key)) {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="80"><text x="0" y="50" font-family="${family}" ` +
      `font-size="${size}" font-weight="${wt}">${escHtml(norm)}</text></svg>`
    const box = norm.trim() ? new Resvg(svg, { font: FONT_OPTS }).getBBox() : null
    widthCache.set(key, box ? box.x + box.width : 0)
  }
  return widthCache.get(key)
}

const pct = (sold, total) => (total > 0 ? Math.min(1, Math.max(0, sold / total)) : 0)

// Greedy lane packing: shows that overlap in time go to separate lanes; back-to-back shows share one
function packLanes(blocks) {
  const laneEnds = []
  for (const b of [...blocks].sort((a, c) => a.bx - c.bx)) {
    let lane = laneEnds.findIndex((end) => end <= b.bx + 0.01)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = b.bx + b.bw
    b.lane = lane
  }
  return laneEnds.length || 1
}

// Seat rows for one card: [{ label, price, avail, total, status }]
function cardLines(s) {
  let lines = seatCategories(s.areas).map((c) => {
    // seatCategories sorts by price, so match the area by values to get its own status
    const area = (s.areas || []).find((a) => a.price === c.price && a.sAvail === c.avail)
    return { label: c.short, price: c.price ? `₹${c.price}` : '', avail: c.avail, total: c.total, status: area?.statusColor || s.statusColor }
  })
  if (lines.length > MAX_CATS) {
    const extra = lines.length - (MAX_CATS - 1)
    lines = [...lines.slice(0, MAX_CATS - 1), { label: `+${extra} more`, price: '', avail: null, total: null, status: null }]
  }
  if (lines.length === 0) lines = [{ label: 'Seats', price: '', avail: s.avail ?? null, total: s.total ?? null, status: s.statusColor }]
  return lines
}

const lowNote = (l) => (l.avail != null && (l.avail <= LOW_SEATS || l.status === 'R') ? `${l.avail} left` : '')

function footerText(s) {
  const total = Number(s.total) || 0
  return total > 0 ? `${Math.round(pct(total - Number(s.avail || 0), total) * 100)}% booked` : ''
}

// Narrowest card that fits every section's text
function minCardWidth(shows) {
  let w = 0
  for (const d of shows) {
    const head = textW(d.s.showTimeText || '', TIME_SIZE, 700, DISPLAY) + 22 // + status dot
    const sub = textW(`till ${clockLabel(d.end)}`, SUB_SIZE)
    const foot = textW(footerText(d.s), FOOT_SIZE) + 14 + textW(statusOf(d.s.statusColor).label, FOOT_SIZE, 500)
    let cats = 0
    for (const l of d.lines) {
      const note = lowNote(l)
      cats = Math.max(cats, textW(l.label, CAT_SIZE) + (note ? 6 + textW(note, FOOT_SIZE, true) : 0) + 14 + textW(l.price, CAT_SIZE, true))
    }
    w = Math.max(w, head, sub, foot, cats)
  }
  return Math.ceil(Math.max(w + CARD_PAD * 2, 150))
}

// ---------- Card ----------
function renderCard({ d, bx, by, bw, bh, flagged, badge }) {
  const s = d.s
  const st = statusOf(s.statusColor)
  const L = bx + CARD_PAD
  const R = bx + bw - CARD_PAD
  const out = []

  // Body with a soft vertical gradient and a hairline border
  out.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${CARD_R}" fill="url(#card)" stroke="${C.cardLine}" stroke-width="1"/>`)

  // Header: time, end time, status dot
  out.push(`<text x="${L}" y="${by + 24}" font-family="${DISPLAY}" font-size="${TIME_SIZE}" font-weight="700" fill="${C.text}">${escHtml(s.showTimeText || '')}</text>`)
  out.push(`<text x="${L}" y="${by + 38}" font-size="${SUB_SIZE}" fill="${C.faint}">${escHtml(`till ${clockLabel(d.end)}`)}</text>`)
  out.push(`<circle cx="${R - 4}" cy="${by + 19}" r="7" fill="${st.color}" opacity="0.18"/>`)
  out.push(`<circle cx="${R - 4}" cy="${by + 19}" r="3.5" fill="${st.color}"/>`)

  // Divider
  const catsTop = by + HEAD_H
  out.push(`<line x1="${bx + 1}" y1="${catsTop}" x2="${bx + bw - 1}" y2="${catsTop}" stroke="${C.divider}" stroke-width="1"/>`)

  // Seat rows: name (+ "N left" when scarce) and price, then a capacity bar (filled = booked)
  d.lines.forEach((l, i) => {
    const ty = catsTop + CATS_PAD + i * CAT_ROW_H + 11
    const color = l.status ? statusOf(l.status).color : C.faint
    out.push(`<text x="${L}" y="${ty}" font-size="${CAT_SIZE}" fill="${C.muted}">${escHtml(l.label)}</text>`)
    const note = lowNote(l)
    if (note) {
      out.push(`<text x="${L + textW(l.label, CAT_SIZE) + 6}" y="${ty}" font-size="${FOOT_SIZE}" font-weight="bold" fill="${color}">${escHtml(note)}</text>`)
    }
    if (l.price) out.push(`<text x="${R}" y="${ty}" font-size="${CAT_SIZE}" font-weight="bold" text-anchor="end" fill="${C.text}">${escHtml(l.price)}</text>`)
    if (l.total) {
      const barY = ty + 6
      const barW = R - L
      const fill = pct(l.total - (l.avail ?? l.total), l.total)
      out.push(`<rect x="${L}" y="${barY}" width="${barW}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${C.track}"/>`)
      if (fill > 0) out.push(`<rect x="${L}" y="${barY}" width="${Math.max(BAR_H, barW * fill)}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${color}"/>`)
    }
  })

  // Divider + footer: hall fill on the left, status on the right
  const footTop = by + bh - FOOT_H
  out.push(`<line x1="${bx + 1}" y1="${footTop}" x2="${bx + bw - 1}" y2="${footTop}" stroke="${C.divider}" stroke-width="1"/>`)
  out.push(`<text x="${L}" y="${footTop + 17}" font-size="${FOOT_SIZE}" fill="${C.faint}">${escHtml(footerText(s))}</text>`)
  out.push(`<text x="${R}" y="${footTop + 17}" font-size="${FOOT_SIZE}" font-weight="500" text-anchor="end" fill="${st.color}">${escHtml(st.label)}</text>`)

  // Tag only (no border change): small pill on the top edge
  if (flagged) {
    const pw = textW(badge, 9.5, true) + 18
    const px = bx + bw - pw - 12
    out.push(`<rect x="${px}" y="${by - 9}" width="${pw}" height="18" rx="9" fill="${C.accent}"/>`)
    out.push(`<text x="${px + pw / 2}" y="${by + 4}" font-size="9.5" font-weight="bold" letter-spacing="0.8" text-anchor="middle" fill="${C.bgTop}">${escHtml(badge)}</text>`)
  }

  return out.join('')
}

/**
 * @param {object} opts
 * @param {string} opts.title           movie name
 * @param {string} opts.cinema          cinema name
 * @param {object[]} opts.sessions      sessions to draw (all relevant shows)
 * @param {object[]} opts.movies        movies (for duration)
 * @param {Set<string>} opts.highlightIds  session ids to tag
 * @param {string} opts.highlightLabel  tag text, e.g. "NEW"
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

  // Days to draw: the ones with tagged shows (or all days if none), max MAX_DAYS, in date order
  const allDates = [...new Set(shows.map((d) => d.date))].sort()
  const flaggedDates = allDates.filter((dt) => shows.some((x) => x.date === dt && highlightIds.has(String(x.s.sid))))
  const pool = flaggedDates.length ? flaggedDates : allDates
  const dates = pool.slice(0, MAX_DAYS)
  const hiddenDays = pool.length - dates.length
  const drawn = shows.filter((d) => dates.includes(d.date))

  // Card content; width is shared by all cards, height is per row (that row's most seat types)
  for (const d of drawn) d.lines = cardLines(d.s)
  const cardHeight = (blocks) => HEAD_H + CATS_PAD * 2 + Math.max(...blocks.map((d) => d.lines.length)) * CAT_ROW_H - 6 + FOOT_H
  const minW = minCardWidth(drawn)

  // Shared time axis in whole hours. Each card spans exactly start -> start + runtime, so the axis is made wide
  // enough that the shortest show still fits its card content (the image gets wider, cards never stretch).
  const axisStart = Math.floor(Math.min(...drawn.map((d) => d.start)) / 60) * 60
  let axisEnd = Math.ceil(Math.max(...drawn.map((d) => d.end)) / 60) * 60
  if (axisEnd - axisStart < 180) axisEnd = axisStart + 180
  const span = axisEnd - axisStart
  const shortest = Math.min(...drawn.map((d) => d.end - d.start))
  const CHART_W = Math.min(MAX_CHART_W, Math.max(BASE_CHART_W, Math.ceil((minW * span) / shortest)))
  const W = PAD_L + CHART_W + PAD_R
  const x = (m) => PAD_L + ((m - axisStart) / span) * CHART_W
  for (const d of drawn) {
    d.bx = x(d.start)
    d.bw = x(d.end) - d.bx
  }

  // Hour labels every N hours so they never collide; gridlines stay hourly
  const hourPx = (60 / span) * CHART_W
  const labelStep = [1, 2, 3, 4, 6].find((n) => n * hourPx >= textW('12 PM', 10.5) + 12) || 6

  const body = []

  // ---------- Image header ----------
  body.push(`<rect x="${MARGIN + 8}" y="26" width="4" height="44" rx="2" fill="${C.accent}"/>`)
  body.push(`<text x="${MARGIN + 22}" y="48" font-family="${DISPLAY}" font-size="26" font-weight="700" fill="${C.text}">${escHtml(title)}</text>`)
  body.push(`<text x="${MARGIN + 22}" y="68" font-size="13" fill="${C.muted}">${escHtml(cinema)}</text>`)
  let y = 92

  for (const date of dates) {
    const dayShows = drawn.filter((d) => d.date === date)
    const dp = dateParts(date)

    // Rows: one per language + format
    const rows = new Map()
    for (const d of dayShows) {
      const fmt = d.s.premiumLabel || d.s.scrnFmt || ''
      const key = `${d.s.lang || 'Other'}|${fmt}`
      if (!rows.has(key)) rows.set(key, { lang: d.s.lang || 'Other', fmt, blocks: [] })
      rows.get(key).blocks.push(d)
    }
    const rowList = [...rows.values()].sort((a, b) => a.lang.localeCompare(b.lang))
    for (const row of rowList) {
      row.lanes = packLanes(row.blocks)
      row.cardH = cardHeight(row.blocks)
    }

    const headerH = 64
    const axisH = 20
    const rowGap = 14
    const rowsH = rowList.reduce((sum, r) => sum + r.lanes * (r.cardH + LANE_GAP) + rowGap, 0)
    const panelH = headerH + axisH + rowsH + 6
    const top = y

    // Day panel
    body.push(`<rect x="${MARGIN}" y="${top}" width="${W - MARGIN * 2}" height="${panelH}" rx="16" fill="${C.panel}" stroke="${C.panelLine}" stroke-width="1"/>`)

    // Date chip + weekday + summary
    const chipX = MARGIN + 18
    const chipY = top + 14
    body.push(`<rect x="${chipX}" y="${chipY}" width="42" height="40" rx="9" fill="${C.chip}" stroke="${C.cardLine}" stroke-width="1"/>`)
    body.push(`<text x="${chipX + 21}" y="${chipY + 15}" font-size="9" font-weight="bold" letter-spacing="1" text-anchor="middle" fill="${C.accent}">${escHtml(dp.month)}</text>`)
    body.push(`<text x="${chipX + 21}" y="${chipY + 33}" font-family="${DISPLAY}" font-size="17" font-weight="700" text-anchor="middle" fill="${C.text}">${escHtml(dp.day)}</text>`)
    body.push(`<text x="${chipX + 56}" y="${chipY + 18}" font-family="${DISPLAY}" font-size="16" font-weight="700" fill="${C.text}">${escHtml(dp.weekday)}</text>`)
    const langs = [...new Set(dayShows.map((d) => d.s.lang || 'Other'))].join(' · ')
    body.push(`<text x="${chipX + 56}" y="${chipY + 35}" font-size="11.5" fill="${C.faint}">${escHtml(`${dayShows.length} show${dayShows.length === 1 ? '' : 's'} · ${langs}`)}</text>`)

    // Hour axis: labels, small ticks and faint hourly gridlines
    const axisY = top + headerH
    const gridTop = axisY + axisH
    const gridBottom = top + panelH - 10
    body.push(`<line x1="${PAD_L}" y1="${gridTop - 4}" x2="${PAD_L + CHART_W}" y2="${gridTop - 4}" stroke="${C.divider}" stroke-width="1"/>`)
    for (let m = axisStart; m <= axisEnd; m += 60) {
      const gx = x(m)
      const labelled = ((m - axisStart) / 60) % labelStep === 0
      if (labelled) body.push(`<text x="${gx}" y="${axisY + 8}" font-size="10.5" text-anchor="middle" fill="${C.faint}">${hourLabel(m)}</text>`)
      body.push(`<line x1="${gx}" y1="${gridTop - (labelled ? 8 : 6)}" x2="${gx}" y2="${gridTop - 4}" stroke="${labelled ? C.faint : C.divider}" stroke-width="1"/>`)
      body.push(`<line x1="${gx}" y1="${gridTop}" x2="${gx}" y2="${gridBottom}" stroke="${C.grid}" stroke-width="1" stroke-dasharray="1 5"/>`)
      if (hourPx >= 60 && m < axisEnd) {
        const hx = x(m + 30)
        body.push(`<line x1="${hx}" y1="${gridTop - 6}" x2="${hx}" y2="${gridTop - 4}" stroke="${C.divider}" stroke-width="1"/>`)
      }
    }

    // Rows and cards
    let ry = gridTop
    const cards = []
    rowList.forEach((row, ri) => {
      const rowH = row.lanes * (row.cardH + LANE_GAP)
      if (ri > 0) body.push(`<line x1="${MARGIN + 18}" y1="${ry - rowGap / 2}" x2="${W - MARGIN - 18}" y2="${ry - rowGap / 2}" stroke="${C.panelLine}" stroke-width="1"/>`)
      body.push(`<text x="${MARGIN + 18}" y="${ry + LANE_GAP + 20}" font-size="15" font-weight="bold" fill="${C.text}">${escHtml(row.lang)}</text>`)
      if (row.fmt) {
        const fw = textW(row.fmt, 9, true) + 14
        body.push(`<rect x="${MARGIN + 18}" y="${ry + LANE_GAP + 30}" width="${fw}" height="17" rx="8.5" fill="none" stroke="${C.cardLine}" stroke-width="1"/>`)
        body.push(`<text x="${MARGIN + 18 + fw / 2}" y="${ry + LANE_GAP + 42}" font-size="9" font-weight="bold" letter-spacing="0.5" text-anchor="middle" fill="${C.muted}">${escHtml(row.fmt)}</text>`)
      }
      for (const b of row.blocks) {
        const by = ry + LANE_GAP + b.lane * (row.cardH + LANE_GAP)
        cards.push(renderCard({ d: b, bx: b.bx, by, bw: b.bw, bh: row.cardH, flagged: highlightIds.has(String(b.s.sid)), badge: highlightLabel }))
      }
      ry += rowH + rowGap
    })
    body.push(...cards)

    y = top + panelH + 14
  }

  // ---------- Legend ----------
  y += 4
  let lx = MARGIN + 10
  // Capacity bar sample
  body.push(`<rect x="${lx}" y="${y + 3}" width="34" height="${BAR_H}" rx="${BAR_H / 2}" fill="${C.track}"/>`)
  body.push(`<rect x="${lx}" y="${y + 3}" width="20" height="${BAR_H}" rx="${BAR_H / 2}" fill="${C.muted}"/>`)
  body.push(`<text x="${lx + 42}" y="${y + 10}" font-size="11.5" fill="${C.muted}">booked</text>`)
  lx += 42 + textW('booked', 11.5) + 22
  for (const key of ['G', 'Y', 'R']) {
    body.push(`<circle cx="${lx + 4}" cy="${y + 6}" r="4" fill="${STATUS[key].color}"/>`)
    body.push(`<text x="${lx + 14}" y="${y + 10}" font-size="11.5" fill="${C.muted}">${STATUS[key].label}</text>`)
    lx += 14 + textW(STATUS[key].label, 11.5) + 20
  }
  // Tag legend only when this image tags something (/now images tag nothing)
  if (highlightIds.size > 0) {
    const pw = textW(highlightLabel, 9.5, true) + 18
    body.push(`<rect x="${lx}" y="${y - 3}" width="${pw}" height="18" rx="9" fill="${C.accent}"/>`)
    body.push(`<text x="${lx + pw / 2}" y="${y + 10}" font-size="9.5" font-weight="bold" letter-spacing="0.8" text-anchor="middle" fill="${C.bgTop}">${escHtml(highlightLabel)}</text>`)
    body.push(`<text x="${lx + pw + 8}" y="${y + 10}" font-size="11.5" fill="${C.muted}">in this alert</text>`)
  }
  if (hiddenDays > 0) {
    body.push(`<text x="${W - MARGIN - 10}" y="${y + 10}" font-size="11.5" text-anchor="end" fill="${C.faint}">+${hiddenDays} more day${hiddenDays > 1 ? 's' : ''}</text>`)
  }
  const H = y + 30

  const svg =
    // Rendered so the longest side is OUT_MAX px (the SVG size scales the layout; viewBox keeps layout units)
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round((W * OUT_MAX) / Math.max(W, H))}" height="${Math.round((H * OUT_MAX) / Math.max(W, H))}" viewBox="0 0 ${W} ${H}" font-family="${BODY}">` +
    `<defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bgTop}"/><stop offset="1" stop-color="${C.bgBottom}"/></linearGradient>` +
    `<linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.cardTop}"/><stop offset="1" stop-color="${C.cardBottom}"/></linearGradient>` +
    `</defs>` +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>` +
    body.join('') +
    `</svg>`

  return new Resvg(svg, { font: FONT_OPTS }).render().asPng()
}
