// Renders the movie-mode alert image: one card per date with the day's totals, the pinned cinemas and the
// nearest few, each listing its show times as chips coloured by availability. Two dates per image; more dates
// produce more images (sent as one album). Same fonts and palette as the cinema calendar (src/timeline.js).
import { Resvg } from '@resvg/resvg-js'
import { escHtml } from './util.js'
import { BODY, C, DISPLAY, FONT_OPTS, OUT_MAX, STATUS, dateParts, statusOf, textW } from './timeline.js'

const DATES_PER_IMAGE = 2
const W = 440
const M = 16 // outer margin
const P = 14 // padding inside a day card
const INNER = W - M * 2 - P * 2
const CHIP_H = 20
const CHIP_GAP = 5

// Show-time chips laid out in rows that wrap at the card width
function layoutChips(shows) {
  const rows = [[]]
  let x = 0
  for (const s of shows) {
    const w = textW(s.time, 10.5, 500) + 20
    if (x > 0 && x + w > INNER) {
      rows.push([])
      x = 0
    }
    rows[rows.length - 1].push({ ...s, x, w })
    x += w + CHIP_GAP
  }
  return rows
}

function cinemaRowHeight(c) {
  if (!c) return 34
  return 34 + layoutChips(c.shows).length * (CHIP_H + CHIP_GAP)
}

// One cinema: name + distance, place, then the show chips. c === null means a pinned cinema with no shows.
function cinemaRow(out, x, y, c, pinLabel, pinned) {
  if (!c) {
    out.push(`<text x="${x}" y="${y + 14}" font-family="${DISPLAY}" font-size="12.5" font-weight="700" fill="${C.muted}">${escHtml(pinLabel)}</text>`)
    out.push(`<text x="${x}" y="${y + 28}" font-size="10" fill="${C.faint}">No shows this day</text>`)
    return 34
  }
  const right = x + INNER
  const meta = [c.distance != null ? `${c.distance.toFixed(1)} km` : '', c.price].filter(Boolean).join(' · ')
  if (pinned) out.push(`<circle cx="${x + 3}" cy="${y + 10}" r="3" fill="${C.accent}"/>`)
  const nx = pinned ? x + 10 : x
  const metaW = textW(meta, 10, 500) + 10
  out.push(`<text x="${nx}" y="${y + 14}" font-family="${DISPLAY}" font-size="12.5" font-weight="700" fill="${C.text}">${escHtml(fit(c.name, 12.5, 700, right - nx - metaW, DISPLAY))}</text>`)
  out.push(`<text x="${right}" y="${y + 14}" font-size="10" font-weight="500" text-anchor="end" fill="${C.muted}">${escHtml(meta)}</text>`)
  out.push(`<text x="${nx}" y="${y + 27}" font-size="9.5" fill="${C.faint}">${escHtml(fit(c.place, 9.5, 400, right - nx))}</text>`)

  let cy = y + 34
  for (const row of layoutChips(c.shows)) {
    for (const s of row) {
      const st = statusOf(s.status)
      out.push(`<rect x="${x + s.x}" y="${cy}" width="${s.w}" height="${CHIP_H}" rx="6" fill="${C.cardTop}" stroke="${C.cardLine}" stroke-width="1"/>`)
      out.push(`<circle cx="${x + s.x + 8}" cy="${cy + CHIP_H / 2}" r="3" fill="${st.color}"/>`)
      out.push(`<text x="${x + s.x + 15}" y="${cy + 13.5}" font-size="10.5" font-weight="500" fill="${C.text}">${escHtml(s.time)}</text>`)
    }
    cy += CHIP_H + CHIP_GAP
  }
  return cy - y
}

// Shortens text with "…" until it fits the width
function fit(text, size, weight, maxW, family = BODY) {
  let t = String(text || '')
  if (textW(t, size, weight, family) <= maxW) return t
  while (t.length > 1 && textW(`${t}…`, size, weight, family) > maxW) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

function dayCardHeight(d) {
  let h = P + 40 + 10 // header + gap
  if (d.pinned.length) h += 18 + d.pinned.reduce((s, p) => s + cinemaRowHeight(p.cinema) + 8, 0)
  if (d.nearest.length) h += 18 + d.nearest.reduce((s, c) => s + cinemaRowHeight(c) + 8, 0)
  if (d.moreCount) h += 18
  return h + P - 6
}

function sectionLabel(out, x, y, text) {
  out.push(`<text x="${x}" y="${y + 10}" font-size="8.5" font-weight="700" letter-spacing="1.2" fill="${C.faint}">${escHtml(text)}</text>`)
  out.push(`<line x1="${x + textW(text, 8.5, 700) + 14}" y1="${y + 7}" x2="${x + INNER}" y2="${y + 7}" stroke="${C.divider}" stroke-width="1"/>`)
  return 18
}

function renderPage({ title, subtitle, days, pageNo, pages }) {
  const out = []
  out.push(`<rect x="${M}" y="18" width="4" height="38" rx="2" fill="${C.accent}"/>`)
  out.push(`<text x="${M + 14}" y="37" font-family="${DISPLAY}" font-size="20" font-weight="700" fill="${C.text}">${escHtml(fit(title, 20, 700, W - M * 2 - 60, DISPLAY))}</text>`)
  out.push(`<text x="${M + 14}" y="53" font-size="11" fill="${C.muted}">${escHtml(subtitle)}</text>`)
  if (pages > 1) out.push(`<text x="${W - M}" y="37" font-size="11" font-weight="500" text-anchor="end" fill="${C.faint}">${pageNo} / ${pages}</text>`)

  let y = 72
  for (const d of days) {
    const h = dayCardHeight(d)
    const x = M + P
    out.push(`<rect x="${M}" y="${y}" width="${W - M * 2}" height="${h}" rx="14" fill="${C.panel}" stroke="${C.panelLine}" stroke-width="1"/>`)

    // Header: date chip, weekday, totals
    const dp = dateParts(d.date)
    const cy = y + P
    out.push(`<rect x="${x}" y="${cy}" width="38" height="38" rx="9" fill="${C.chip}" stroke="${C.cardLine}" stroke-width="1"/>`)
    out.push(`<text x="${x + 19}" y="${cy + 14}" font-size="8.5" font-weight="700" letter-spacing="1" text-anchor="middle" fill="${C.accent}">${escHtml(dp.month)}</text>`)
    out.push(`<text x="${x + 19}" y="${cy + 31}" font-family="${DISPLAY}" font-size="16" font-weight="700" text-anchor="middle" fill="${C.text}">${escHtml(dp.day)}</text>`)
    out.push(`<text x="${x + 48}" y="${cy + 16}" font-family="${DISPLAY}" font-size="15" font-weight="700" fill="${C.text}">${escHtml(dp.weekday)}</text>`)
    const totals = [`${d.cinemaCount} cinemas`, `${d.showCount} shows`, d.price].filter(Boolean).join(' · ')
    out.push(`<text x="${x + 48}" y="${cy + 32}" font-size="10.5" fill="${C.muted}">${escHtml(totals)}</text>`)

    let ry = cy + 40 + 10
    if (d.pinned.length) {
      ry += sectionLabel(out, x, ry, 'PINNED')
      for (const p of d.pinned) ry += cinemaRow(out, x, ry, p.cinema, p.pin, true) + 8
    }
    if (d.nearest.length) {
      ry += sectionLabel(out, x, ry, 'NEAREST')
      for (const c of d.nearest) ry += cinemaRow(out, x, ry, c, '', false) + 8
    }
    if (d.moreCount) out.push(`<text x="${x}" y="${ry + 10}" font-size="10.5" fill="${C.faint}">+${d.moreCount} more cinema${d.moreCount === 1 ? '' : 's'} · /list for all times</text>`)

    y += h + 12
  }

  // Legend
  let lx = M
  const ly = y + 8
  for (const key of ['G', 'Y', 'R']) {
    out.push(`<circle cx="${lx + 4}" cy="${ly - 3.5}" r="4" fill="${STATUS[key].color}"/>`)
    out.push(`<text x="${lx + 13}" y="${ly}" font-size="10.5" fill="${C.muted}">${STATUS[key].label}</text>`)
    lx += 13 + textW(STATUS[key].label, 10.5) + 14
  }
  const H = ly + 18

  const scale = OUT_MAX / Math.max(W, H)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * scale)}" height="${Math.round(H * scale)}" viewBox="0 0 ${W} ${H}" font-family="${BODY}">` +
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bgTop}"/><stop offset="1" stop-color="${C.bgBottom}"/></linearGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>` +
    out.join('') +
    `</svg>`
  return new Resvg(svg, { font: FONT_OPTS }).render().asPng()
}

/**
 * @param {string} title     movie name
 * @param {string} subtitle  e.g. "English · Gurgaon"
 * @param {object[]} days    summarizeDay() results, in date order
 * @returns {Buffer[]} PNGs, DATES_PER_IMAGE dates each
 */
export function renderMovieDays(title, subtitle, days) {
  const pages = []
  for (let i = 0; i < days.length; i += DATES_PER_IMAGE) pages.push(days.slice(i, i + DATES_PER_IMAGE))
  return pages.map((p, i) => renderPage({ title, subtitle, days: p, pageNo: i + 1, pages: pages.length }))
}
