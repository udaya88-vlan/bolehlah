// Shared user prices.  (Vercel function: /api/prices)
// GET    -> { entries: [...], photo: bool }
// POST   { shop, state, district, date, items: [{ code, name, price }] } -> { saved: [{ id, key }] }
//        (key lets that device delete its own entry)
// DELETE { id, key } -> deletes an entry with its key, or any entry with the x-admin-key header
// Limits: PRICE_LIMIT_PER_VISITOR prices per visitor per day (default 40), PRICE_LIMIT_PER_DAY for the site (default 1000).
import { randomBytes } from 'node:crypto'
import { json, fail, db, visitor, take, num, sha, isAdmin, myDay } from '../lib/shared.mjs'

const HASH = 'prices'
const MAX_LIST = 3000
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v)
const noStore = () => fail("Shared prices aren't switched on yet.", 503)

async function guard(fn) {
  try { return db() ? await fn() : noStore() } catch (e) {
    console.error(e)
    return fail('Something went wrong. Nothing was changed. Please try again.', 500)
  }
}

export function GET() {
  return guard(async () => {
    const all = (await db().hgetall(HASH)) || {}
    const entries = Object.values(all).map(parse).filter(Boolean)
      .sort((a, b) => b.at - a.at).slice(0, MAX_LIST)
      .map(({ keyHash, who, ...pub }) => pub)
    return json({ entries, photo: !!process.env.ANTHROPIC_API_KEY })
  })
}

export function POST(req) {
  return guard(async () => {
    let b
    try { b = await req.json() } catch { return fail('Send the prices as JSON.') }
    const shop = clean(b?.shop, 80), state = clean(b?.state, 40), district = clean(b?.district, 60), date = clean(b?.date, 10)
    if (!shop || !state || !district) return fail('Shop, state and district are needed.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > myDay()) return fail('The date must be today or earlier.')
    const items = (Array.isArray(b?.items) ? b.items : []).slice(0, 20)
      .map((x) => ({ code: Number(clean(x?.code, 8)) || clean(x?.code, 8), name: clean(x?.name, 80), price: Math.round(Number(x?.price) * 100) / 100 }))
      .filter((x) => /^\d{1,6}$/.test(String(x.code)) && x.price > 0 && x.price < 10000)
    if (!items.length) return fail('No valid prices to save.')
    const who = visitor(req)
    if (!(await take('price', who, items.length, num(process.env.PRICE_LIMIT_PER_VISITOR, 40), num(process.env.PRICE_LIMIT_PER_DAY, 1000))))
      return fail("Today's limit for adding prices has been reached. Please try again tomorrow.", 429)
    const at = Date.now(), saved = [], rows = {}
    for (const x of items) {
      const id = `${at}-${randomBytes(4).toString('hex')}`, key = randomBytes(12).toString('hex')
      rows[id] = JSON.stringify({ id, ...x, shop, state, district, date, at, keyHash: sha(key), who })
      saved.push({ id, key })
    }
    await db().hset(HASH, rows)
    return json({ saved })
  })
}

export function DELETE(req) {
  return guard(async () => {
    let b
    try { b = await req.json() } catch { return fail('Send the id as JSON.') }
    const id = clean(b?.id, 40)
    if (!/^\d+-[0-9a-f]{8}$/.test(id)) return fail('Unknown price.')
    const raw = await db().hget(HASH, id)
    if (!raw) return json({ deleted: false })
    const e = parse(raw)
    if (!isAdmin(req) && !(b?.key && sha(String(b.key)) === e.keyHash)) return fail('You can only delete prices you added on this device.', 403)
    await db().hdel(HASH, id)
    return json({ deleted: true })
  })
}
