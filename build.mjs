// bolehlah data builder
// Downloads KPDN PriceCatcher open data (data.gov.my), keeps the latest price
// for every item at every shop, flags suspicious prices, and writes the files
// the bolehlah page loads (site/items.json, site/shops.json, site/prices.csv, site/meta.json).
// Run: node build.mjs
import { parquetReadObjects } from 'hyparquet'
import zlib from 'node:zlib'
import fs from 'node:fs'

const BASE = 'https://storage.data.gov.my/pricecatcher/'
const OUT = new URL('./site/', import.meta.url)
const compressors = { BROTLI: (i) => new Uint8Array(zlib.brotliDecompressSync(i)) }
const DAYS = 21 // keep prices seen in the last 21 days of data

async function get(name) {
  const r = await fetch(BASE + name)
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`)
  return r
}
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(f); f = '' }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = '' }
    else if (c !== '\r') f += c
  }
  if (f || row.length) { row.push(f); rows.push(row) }
  return rows
}
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
const ym = (d) => d.toISOString().slice(0, 7)

// 1. Price files: this month and last month (so early-month runs still have data)
const now = new Date()
const months = [ym(now), ym(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)))]
let rows = []
for (const m of months) {
  try {
    const buf = await (await get(`pricecatcher_${m}.parquet`)).arrayBuffer()
    const r = await parquetReadObjects({ file: buf, compressors })
    console.log(`pricecatcher_${m}: ${r.length} rows`)
    rows = rows.concat(r)
  } catch (e) { console.log(`skip ${m}: ${e.message}`) }
}
if (!rows.length) throw new Error('No price data downloaded. Nothing changed.')

const day = (d) => Math.round(new Date(d).getTime() / 86400000)
const latestDay = rows.reduce((m, r) => Math.max(m, day(r.date)), 0)
const cutoff = latestDay - DAYS + 1

// 2. Latest price per item+shop, skipping broken rows
const latest = new Map(); let skipped = 0
for (const r of rows) {
  const it = Number(r.item_code), pr = Number(r.premise_code), p = Number(r.price), d = day(r.date)
  if (!(it > 0) || !(pr > 0) || !(p > 0) || !Number.isFinite(p) || d < cutoff) { skipped++; continue }
  const k = it * 1e6 + pr, o = latest.get(k)
  if (!o || d > o.d) latest.set(k, { it, pr, p, d })
}

// 3. Lookups
const itemRows = parseCsv(await (await get('lookup_item.csv')).text()).slice(1)
const shopRows = parseCsv(await (await get('lookup_premise.csv')).text()).slice(1)
const items = new Map(itemRows.filter((r) => Number(r[0]) > 0 && clean(r[1])).map((r) => [Number(r[0]), r.map(clean)]))
const shops = new Map(shopRows.filter((r) => Number(r[0]) > 0 && clean(r[4])).map((r) => [Number(r[0]), r.map(clean)]))

// 4. Flag suspicious prices: far below or above the national median for that item.
//    They are kept and shown, but marked and never ranked as "cheapest".
const byItem = new Map()
for (const v of latest.values()) {
  if (!items.has(v.it) || !shops.has(v.pr)) continue
  if (!byItem.has(v.it)) byItem.set(v.it, [])
  byItem.get(v.it).push(v)
}
const out = ['item,shop,price,daysAgo,flag']; let flagged = 0
for (const [, list] of byItem) {
  const s = list.map((v) => v.p).sort((a, b) => a - b), med = s[Math.floor(s.length / 2)]
  for (const v of list) {
    const flag = list.length >= 5 && (v.p < med * 0.4 || v.p > med * 3) ? 1 : 0
    flagged += flag
    out.push(`${v.it},${v.pr},${v.p},${latestDay - v.d},${flag}`)
  }
}
const usedShops = new Set(), usedItems = new Set(byItem.keys())
for (const l of byItem.values()) for (const v of l) usedShops.add(v.pr)

fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(new URL('prices.csv', OUT), out.join('\n'))
fs.writeFileSync(new URL('items.json', OUT), JSON.stringify([...usedItems].map((c) => items.get(c).slice(0, 5))))
fs.writeFileSync(new URL('shops.json', OUT), JSON.stringify([...usedShops].map((c) => shops.get(c).slice(0, 6))))
const latestDate = new Date(latestDay * 86400000).toISOString().slice(0, 10)
const meta = { latestDate, built: new Date().toISOString(), prices: out.length - 1, items: usedItems.size, shops: usedShops.size, skipped, flagged, windowDays: DAYS }
fs.writeFileSync(new URL('meta.json', OUT), JSON.stringify(meta))
console.log(meta)
