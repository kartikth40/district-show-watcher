// Renders calendar-style timeline PNGs (like Google Calendar's day view): one column per day + language/format,
// time running down the left, one card per show spanning exactly start -> start + runtime. Shows that overlap
// in time sit side by side within their column. Up to 5 columns per image: whole days are packed together while
// they fit, and a day with more columns is split. Card size and the time axis are shared by all images of one
// render, so an album keeps the same scale; each image is as wide as its columns need.
// Each card: header (time, end time), seat rows (name, price, capacity bar), footer (hall fill).
// Built as SVG and rasterised with resvg using the bundled fonts (see assets/fonts/README.md), so it looks the
// same locally, on GitHub Actions and on Android.
import { Resvg } from '@resvg/resvg-js'
import { fileURLToPath } from 'url'
import { escHtml } from './util.js'
import { seatCategories } from './format.js'

export const DISPLAY = 'Plus Jakarta Sans' // title, weekday, date, show times
export const BODY = 'Inter' // everything else
// fontFiles, not fontBuffers: with buffers resvg-js takes ~260 ms per instance (vs ~2 ms), which made measuring slow
const FONT_FILES = ['PlusJakartaSans-Bold.ttf', 'Inter-Regular.ttf', 'Inter-Medium.ttf', 'Inter-Bold.ttf'].map((f) =>
  fileURLToPath(new URL(`../assets/fonts/${f}`, import.meta.url))
)
export const FONT_OPTS = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: BODY }

// ---------- Layout (SVG units) ----------
export const OUT_MAX = 2560 // longest PNG side: Telegram resizes photos to at most 2560 px, so this is the most detail it keeps
const MARGIN = 16
const HEADER_H = 74 // title + cinema
const MAX_COLS = 5 // columns (day + language/format) per image
const DAY_HEAD_H = 50 // date chip + weekday
const COL_HEAD_H = 40 // language + format per column
const MIN_W = 300 // narrowest image, so the title and legend fit
const GUTTER = 50 // hour labels on the left
const COL_PAD = 5 // space inside a column around its cards
const LANE_GAP = 4 // between side-by-side cards
const BASE_PPM = 0.9 // minimum units per minute; raised so the shortest show still fits its card content
const DEFAULT_DURATION = 150 // minutes, when the movie has no duration

// Card
const MAX_CATS = 4
const PAD_X = 10
const STRIP = 3 // status colour strip on the left edge
const CARD_R = 8
const HEAD_H = 40
const CAT_ROW_H = 24
const FOOT_H = 22
const BAR_H = 4
const LOW_SEATS = 10 // show "N left" when a section has this few seats

// Text sizes
const TIME_SIZE = 14.5
const SUB_SIZE = 10
const CAT_SIZE = 11
const FOOT_SIZE = 10
const PILL_SIZE = 9

// ---------- Palette ----------
export const C = {
  bgTop: '#0c0f14',
  bgBottom: '#11151c',
  panel: '#131820',
  panelLine: '#1e2530',
  hour: '#222a35',
  half: '#1a212b',
  colLine: '#1e2530',
  cardTop: '#1e2530',
  cardBottom: '#192029',
  cardLine: '#2c3542',
  divider: '#29313d',
  track: '#28313d',
  text: '#f3f5f8',
  muted: '#9aa5b5',
  faint: '#5d6878',
  accent: '#a78bfa',
  chip: '#1c2230',
}
export const STATUS = {
  G: { color: '#34d399', label: 'Available' },
  Y: { color: '#fbbf24', label: 'Filling fast' },
  R: { color: '#f87171', label: 'Almost full' },
}
export const statusOf = (code) => STATUS[code] || STATUS.G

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

export function dateParts(dateStr) {
  const d = new Date(dateStr)
  const opt = (o) => d.toLocaleDateString('en-IN', { timeZone: 'UTC', ...o }) // dateStr is a plain YYYY-MM-DD
  return { day: opt({ day: 'numeric' }), month: opt({ month: 'short' }).toUpperCase(), weekday: opt({ weekday: 'long' }) }
}

// Real rendered text width (units) with the bundled fonts, cached per string. `weight` is true (700) or a number.
const widthCache = new Map()
export function textW(text, size, weight = 400, family = BODY) {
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

// Greedy lanes within one column: shows that overlap in time get separate lanes; back-to-back shows share one
function packLanes(shows) {
  const laneEnds = []
  for (const d of [...shows].sort((a, b) => a.start - b.start || a.end - b.end)) {
    let lane = laneEnds.findIndex((end) => end <= d.start)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = d.end
    d.lane = lane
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

const cardContentH = (lines) => HEAD_H + 6 + lines * CAT_ROW_H + 4 + FOOT_H

// Narrowest card that fits every line of text
function minCardWidth(shows, badge) {
  const pill = textW(badge, PILL_SIZE, 700) + 14
  let w = 0
  for (const d of shows) {
    const head = textW(d.s.showTimeText || '', TIME_SIZE, 700, DISPLAY) + 8 + pill
    const sub = textW(`till ${clockLabel(d.end)}`, SUB_SIZE)
    const foot = textW(footerText(d.s), FOOT_SIZE) + 10 + textW(statusOf(d.s.statusColor).label, FOOT_SIZE, 500)
    let cats = 0
    for (const l of d.lines) {
      const note = lowNote(l)
      cats = Math.max(cats, textW(l.label, CAT_SIZE) + (note ? 5 + textW(note, FOOT_SIZE, 700) : 0) + 12 + textW(l.price, CAT_SIZE, 700))
    }
    w = Math.max(w, head, sub, foot, cats)
  }
  return Math.ceil(Math.max(w + PAD_X * 2 + STRIP, 140))
}

// ---------- Card ----------
function renderCard({ d, x, y, w, h, flagged, badge }) {
  const s = d.s
  const st = statusOf(s.statusColor)
  const L = x + STRIP + PAD_X
  const R = x + w - PAD_X
  const out = []
  const clip = `k${d.idx}`

  out.push(`<clipPath id="${clip}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${CARD_R}"/></clipPath>`)
  out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${CARD_R}" fill="url(#card)" stroke="${C.cardLine}" stroke-width="1"/>`)
  out.push(`<g clip-path="url(#${clip})">`)
  out.push(`<rect x="${x}" y="${y}" width="${STRIP}" height="${h}" fill="${st.color}"/>`)

  // Header: time (+ tag pill) and end time
  out.push(`<text x="${L}" y="${y + 19}" font-family="${DISPLAY}" font-size="${TIME_SIZE}" font-weight="700" fill="${C.text}">${escHtml(s.showTimeText || '')}</text>`)
  if (flagged) {
    const pw = textW(badge, PILL_SIZE, 700) + 14
    out.push(`<rect x="${R - pw}" y="${y + 7}" width="${pw}" height="16" rx="8" fill="${C.accent}"/>`)
    out.push(`<text x="${R - pw / 2}" y="${y + 18.5}" font-size="${PILL_SIZE}" font-weight="700" letter-spacing="0.7" text-anchor="middle" fill="${C.bgTop}">${escHtml(badge)}</text>`)
  }
  out.push(`<text x="${L}" y="${y + 33}" font-size="${SUB_SIZE}" fill="${C.faint}">${escHtml(`till ${clockLabel(d.end)}`)}</text>`)
  out.push(`<line x1="${x + STRIP}" y1="${y + HEAD_H}" x2="${x + w}" y2="${y + HEAD_H}" stroke="${C.divider}" stroke-width="1"/>`)

  // Seat rows: name (+ "N left" when scarce) and price, then a capacity bar (filled = booked)
  d.lines.forEach((l, i) => {
    const ty = y + HEAD_H + 6 + i * CAT_ROW_H + 11
    const color = l.status ? statusOf(l.status).color : C.faint
    out.push(`<text x="${L}" y="${ty}" font-size="${CAT_SIZE}" fill="${C.muted}">${escHtml(l.label)}</text>`)
    const note = lowNote(l)
    if (note) out.push(`<text x="${L + textW(l.label, CAT_SIZE) + 5}" y="${ty}" font-size="${FOOT_SIZE}" font-weight="700" fill="${color}">${escHtml(note)}</text>`)
    if (l.price) out.push(`<text x="${R}" y="${ty}" font-size="${CAT_SIZE}" font-weight="700" text-anchor="end" fill="${C.text}">${escHtml(l.price)}</text>`)
    if (l.total) {
      const barY = ty + 5
      const barW = R - L
      const fill = pct(l.total - (l.avail ?? l.total), l.total)
      out.push(`<rect x="${L}" y="${barY}" width="${barW}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${C.track}"/>`)
      if (fill > 0) out.push(`<rect x="${L}" y="${barY}" width="${Math.max(BAR_H, barW * fill)}" height="${BAR_H}" rx="${BAR_H / 2}" fill="${color}"/>`)
    }
  })

  // Footer pinned to the bottom (longer shows just get more space above it)
  const fy = y + h - FOOT_H
  out.push(`<line x1="${x + STRIP}" y1="${fy}" x2="${x + w}" y2="${fy}" stroke="${C.divider}" stroke-width="1"/>`)
  out.push(`<text x="${L}" y="${fy + 15}" font-size="${FOOT_SIZE}" fill="${C.faint}">${escHtml(footerText(s))}</text>`)
  out.push(`<text x="${R}" y="${fy + 15}" font-size="${FOOT_SIZE}" font-weight="500" text-anchor="end" fill="${st.color}">${escHtml(st.label)}</text>`)
  out.push(`</g>`)
  return out.join('')
}

// ---------- Pages ----------
// Layout shared by every image of one render (card width, minutes -> units, time axis), so swiping between
// the days of an album keeps the same scale and height. Column widths are per image.
function sharedLayout(shows, badge) {
  const cardW = minCardWidth(shows, badge)
  // Minutes are scaled so the shortest show still fits the tallest card content
  const shortest = Math.min(...shows.map((d) => d.end - d.start))
  const ppm = Math.max(BASE_PPM, Math.max(...shows.map((d) => cardContentH(d.lines.length))) / shortest)
  const axisStart = Math.floor(Math.min(...shows.map((d) => d.start)) / 60) * 60
  const axisEnd = Math.ceil(Math.max(...shows.map((d) => d.end)) / 60) * 60
  return { cardW, ppm, axisStart, axisEnd }
}

// Legend items laid out left to right, wrapping to a new line when the image is narrow
function legend(x0, y0, maxX, showTag, badge) {
  const items = [{ w: 36 + textW('booked', 10.5), draw: (x, y) =>
    `<rect x="${x}" y="${y - 4}" width="30" height="${BAR_H}" rx="${BAR_H / 2}" fill="${C.track}"/>` +
    `<rect x="${x}" y="${y - 4}" width="18" height="${BAR_H}" rx="${BAR_H / 2}" fill="${C.muted}"/>` +
    `<text x="${x + 36}" y="${y}" font-size="10.5" fill="${C.muted}">booked</text>` }]
  for (const key of ['G', 'Y', 'R']) {
    items.push({ w: 13 + textW(STATUS[key].label, 10.5), draw: (x, y) =>
      `<circle cx="${x + 4}" cy="${y - 3.5}" r="4" fill="${STATUS[key].color}"/>` +
      `<text x="${x + 13}" y="${y}" font-size="10.5" fill="${C.muted}">${STATUS[key].label}</text>` })
  }
  if (showTag) {
    const pw = textW(badge, PILL_SIZE, 700) + 14
    items.push({ w: pw + 6 + textW('in this alert', 10.5), draw: (x, y) =>
      `<rect x="${x}" y="${y - 12}" width="${pw}" height="16" rx="8" fill="${C.accent}"/>` +
      `<text x="${x + pw / 2}" y="${y - 0.5}" font-size="${PILL_SIZE}" font-weight="700" letter-spacing="0.7" text-anchor="middle" fill="${C.bgTop}">${escHtml(badge)}</text>` +
      `<text x="${x + pw + 6}" y="${y}" font-size="10.5" fill="${C.muted}">in this alert</text>` })
  }
  const out = []
  let x = x0
  let y = y0
  for (const it of items) {
    if (x > x0 && x + it.w > maxX) {
      x = x0
      y += 20
    }
    out.push(it.draw(x, y))
    x += it.w + 16
  }
  return { svg: out.join(''), bottom: y }
}

// One image: a run of columns (each = one day + one language/format), grouped under their day headers
function renderPage({ title, subtitle, cols, dayCounts, flaggedIds, badge, pageNo, pages, layout }) {
  const { cardW, ppm, axisStart, axisEnd } = layout
  for (const col of cols) {
    col.lanes = packLanes(col.shows)
    col.w = COL_PAD * 2 + col.lanes * cardW + (col.lanes - 1) * LANE_GAP
  }

  // Day groups: consecutive columns of the same date; each must be wide enough for its date header
  const days = []
  for (const col of cols) {
    const last = days[days.length - 1]
    if (last && last.date === col.date) last.cols.push(col)
    else days.push({ date: col.date, cont: col.cont, cols: [col] })
  }
  for (const dy of days) {
    const dp = dateParts(dy.date)
    dy.dp = dp
    dy.sub = `${dayCounts.get(dy.date)} show${dayCounts.get(dy.date) === 1 ? '' : 's'}${dy.cont ? ' · cont.' : ''}`
    const need = 6 + 48 + Math.max(textW(dp.weekday, 15, 700, DISPLAY), textW(dy.sub, 10.5)) + 10
    const have = dy.cols.reduce((sum, c) => sum + c.w, 0)
    if (have < need) for (const c of dy.cols) c.w += (need - have) / dy.cols.length
  }

  // Image width: the columns, but never narrower than the title block; spare width widens the columns evenly
  const pageLabel = pages > 1 ? `${pageNo} / ${pages}` : ''
  const headNeed = Math.max(textW(title, 22, 700, DISPLAY), textW(subtitle, 11.5)) + 14 + (pageLabel ? textW(pageLabel, 11, 500) + 16 : 0)
  const colsW = cols.reduce((sum, c) => sum + c.w, 0)
  const W = Math.ceil(Math.max(MARGIN + GUTTER + colsW + MARGIN, MARGIN + headNeed + MARGIN, MIN_W))
  const extra = (W - (MARGIN + GUTTER + colsW + MARGIN)) / cols.length
  let cx = MARGIN + GUTTER
  for (const col of cols) {
    col.w += extra
    col.x = cx
    col.cardW = (col.w - COL_PAD * 2 - (col.lanes - 1) * LANE_GAP) / col.lanes
    cx += col.w
  }
  for (const dy of days) {
    dy.x = dy.cols[0].x
    dy.w = dy.cols.reduce((sum, c) => sum + c.w, 0)
  }

  const dayTop = HEADER_H
  const colTop = dayTop + DAY_HEAD_H
  const gridTop = colTop + COL_HEAD_H
  const gridBottom = gridTop + (axisEnd - axisStart) * ppm
  const yOf = (m) => gridTop + (m - axisStart) * ppm
  const body = []

  // Title
  body.push(`<rect x="${MARGIN}" y="20" width="4" height="40" rx="2" fill="${C.accent}"/>`)
  body.push(`<text x="${MARGIN + 14}" y="40" font-family="${DISPLAY}" font-size="22" font-weight="700" fill="${C.text}">${escHtml(title)}</text>`)
  body.push(`<text x="${MARGIN + 14}" y="58" font-size="11.5" fill="${C.muted}">${escHtml(subtitle)}</text>`)
  if (pageLabel) body.push(`<text x="${W - MARGIN}" y="40" font-size="11" font-weight="500" text-anchor="end" fill="${C.faint}">${pageLabel}</text>`)

  // Panel behind day headers, column headers and grid
  body.push(`<rect x="${MARGIN - 6}" y="${dayTop - 6}" width="${W - (MARGIN - 6) * 2}" height="${gridBottom - dayTop + 14}" rx="14" fill="${C.panel}" stroke="${C.panelLine}" stroke-width="1"/>`)
  body.push(`<line x1="${MARGIN}" y1="${colTop}" x2="${W - MARGIN}" y2="${colTop}" stroke="${C.colLine}" stroke-width="1"/>`)

  // Day headers (date chip, weekday, show count) with a strong line between days
  days.forEach((dy, i) => {
    const chipX = dy.x + 6
    const chipY = dayTop + 6
    body.push(`<rect x="${chipX}" y="${chipY}" width="38" height="38" rx="9" fill="${C.chip}" stroke="${C.cardLine}" stroke-width="1"/>`)
    body.push(`<text x="${chipX + 19}" y="${chipY + 14}" font-size="8.5" font-weight="700" letter-spacing="1" text-anchor="middle" fill="${C.accent}">${escHtml(dy.dp.month)}</text>`)
    body.push(`<text x="${chipX + 19}" y="${chipY + 31}" font-family="${DISPLAY}" font-size="16" font-weight="700" text-anchor="middle" fill="${C.text}">${escHtml(dy.dp.day)}</text>`)
    body.push(`<text x="${chipX + 48}" y="${chipY + 17}" font-family="${DISPLAY}" font-size="15" font-weight="700" fill="${C.text}">${escHtml(dy.dp.weekday)}</text>`)
    body.push(`<text x="${chipX + 48}" y="${chipY + 32}" font-size="10.5" fill="${C.faint}">${escHtml(dy.sub)}</text>`)
    if (i > 0) body.push(`<line x1="${dy.x}" y1="${dayTop - 6}" x2="${dy.x}" y2="${gridBottom}" stroke="${C.cardLine}" stroke-width="1.5"/>`)
  })

  // Column headers (language, format) and faint separators inside a day
  for (const dy of days) {
    dy.cols.forEach((col, i) => {
      const mid = col.x + col.w / 2
      body.push(`<text x="${mid}" y="${colTop + 18}" font-family="${DISPLAY}" font-size="13" font-weight="700" text-anchor="middle" fill="${C.text}">${escHtml(col.lang || 'Other')}</text>`)
      if (col.fmt) body.push(`<text x="${mid}" y="${colTop + 31}" font-size="8.5" font-weight="700" letter-spacing="0.5" text-anchor="middle" fill="${C.faint}">${escHtml(col.fmt)}</text>`)
      if (i > 0) body.push(`<line x1="${col.x}" y1="${colTop}" x2="${col.x}" y2="${gridBottom}" stroke="${C.colLine}" stroke-width="1"/>`)
    })
  }

  // Hour lines across all columns, half-hour lines fainter, labels in the gutter
  for (let m = axisStart; m <= axisEnd; m += 30) {
    const y = yOf(m)
    const full = m % 60 === 0
    body.push(`<line x1="${full ? MARGIN + GUTTER - 6 : MARGIN + GUTTER}" y1="${y}" x2="${W - MARGIN}" y2="${y}" stroke="${full ? C.hour : C.half}" stroke-width="1"${full ? '' : ' stroke-dasharray="2 4"'}/>`)
    if (full) body.push(`<text x="${MARGIN + GUTTER - 10}" y="${y + 3.5}" font-size="10" text-anchor="end" fill="${C.faint}">${hourLabel(m)}</text>`)
  }

  // Cards
  for (const col of cols) {
    for (const d of col.shows) {
      body.push(renderCard({ d, x: col.x + COL_PAD + d.lane * (col.cardW + LANE_GAP), y: yOf(d.start), w: col.cardW, h: (d.end - d.start) * ppm, flagged: flaggedIds.has(String(d.s.sid)), badge }))
    }
  }

  const pageShows = cols.flatMap((c) => c.shows)
  const lg = legend(MARGIN, gridBottom + 24, W - MARGIN, pageShows.some((d) => flaggedIds.has(String(d.s.sid))), badge)
  body.push(lg.svg)
  const H = lg.bottom + 22

  const scale = OUT_MAX / Math.max(W, H)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * scale)}" height="${Math.round(H * scale)}" viewBox="0 0 ${W} ${H}" font-family="${BODY}">` +
    `<defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bgTop}"/><stop offset="1" stop-color="${C.bgBottom}"/></linearGradient>` +
    `<linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.cardTop}"/><stop offset="1" stop-color="${C.cardBottom}"/></linearGradient>` +
    `</defs>` +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>` +
    body.join('') +
    `</svg>`

  return new Resvg(svg, { font: FONT_OPTS }).render().asPng()
}

// Splits columns into images of at most MAX_COLS: whole days are packed together while they fit; a day with
// more than MAX_COLS columns is cut into chunks of MAX_COLS (later chunks marked "cont.")
function paginate(dayCols) {
  const pages = []
  let page = []
  for (const cols of dayCols) {
    if (cols.length > MAX_COLS) {
      if (page.length) pages.push(page)
      page = []
      for (let i = 0; i < cols.length; i += MAX_COLS) {
        const chunk = cols.slice(i, i + MAX_COLS).map((c) => ({ ...c, cont: i > 0 }))
        if (chunk.length === MAX_COLS) pages.push(chunk)
        else page = chunk // a short last chunk can share its image with the next day
      }
      continue
    }
    if (page.length + cols.length > MAX_COLS) {
      pages.push(page)
      page = []
    }
    page.push(...cols)
  }
  if (page.length) pages.push(page)
  return pages
}

/**
 * Renders calendar images: one column per day + language/format, at most MAX_COLS columns per image.
 * @param {object} opts
 * @param {string} opts.title           movie name
 * @param {string} opts.cinema          cinema name
 * @param {object[]} opts.sessions      sessions to draw
 * @param {object[]} opts.movies        movies (for runtime)
 * @param {Set<string>} opts.highlightIds  session ids to tag; when set, only days with tagged shows are drawn
 * @param {string} opts.highlightLabel  tag text, e.g. "NEW"
 * @returns {Buffer[]} PNGs in date order (empty when there is nothing to draw)
 */
export function renderTimelines({ title, cinema, sessions, movies, highlightIds = new Set(), highlightLabel = 'NEW' }) {
  const durationById = new Map(movies.map((m) => [m.id, Number(m.duration) || DEFAULT_DURATION]))

  const shows = sessions
    .map((s, idx) => {
      const start = startMinutes(s)
      if (start === null) return null
      const lang = s.lang || 'Other'
      const fmt = s.premiumLabel || s.scrnFmt || ''
      return {
        s,
        idx,
        start,
        end: start + (durationById.get(s.mid) || DEFAULT_DURATION),
        lang,
        fmt,
        kind: `${lang}|${fmt}`,
        lines: cardLines(s),
        date: s.showDate || String(s.showTimeLocal).split('T')[0],
      }
    })
    .filter(Boolean)
  if (shows.length === 0) return []

  // Days: the ones with tagged shows (alerts), or every day
  const allDates = [...new Set(shows.map((d) => d.date))].sort()
  const flagged = allDates.filter((dt) => shows.some((x) => x.date === dt && highlightIds.has(String(x.s.sid))))
  const dates = flagged.length ? flagged : allDates
  const drawn = shows.filter((d) => dates.includes(d.date))

  // Columns per day, ordered by language then format
  const dayCounts = new Map()
  const dayCols = dates.map((date) => {
    const dayShows = drawn.filter((d) => d.date === date)
    dayCounts.set(date, dayShows.length)
    const kinds = new Map()
    for (const d of dayShows) {
      if (!kinds.has(d.kind)) kinds.set(d.kind, { date, lang: d.lang, fmt: d.fmt, shows: [] })
      kinds.get(d.kind).shows.push(d)
    }
    return [...kinds.values()].sort((a, b) => a.lang.localeCompare(b.lang) || a.fmt.localeCompare(b.fmt))
  })

  const layout = sharedLayout(drawn, highlightLabel)
  const pages = paginate(dayCols)
  return pages.map((cols, i) =>
    renderPage({ title, subtitle: cinema, cols, dayCounts, flaggedIds: highlightIds, badge: highlightLabel, pageNo: i + 1, pages: pages.length, layout })
  )
}
