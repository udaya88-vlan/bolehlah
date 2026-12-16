// Shared user prices.  (Vercel function: /api/prices, stored in Supabase)
// GET    -> { entries: [...], photo: bool }
// POST   { shop, state, district, date, items: [{ code, name, price }] } -> { saved: [{ id, key }] }
//        (key lets that device delete its own entry)
// DELETE { id, key } -> deletes an entry with its key, or any entry with the x-admin-key header
// Limits: PRICE_LIMIT_PER_VISITOR prices per visitor per day (default 40), PRICE_LIMIT_PER_DAY for the site (default 1000).
import { randomBytes } from 'node:crypto'
import { json, fail, db, visitor, take, num, sha, isAdmin, myDay } from '../lib/shared.mjs'
import { photoReady } from './read-photo.mjs'

const MAX_LIST = 3000
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

async function guard(fn) {
  if (!db()) return fail("Shared prices aren't switched on yet.", 503)
  try { return await fn() } catch (e) {
    console.error(e)
    return fail('Something went wrong. Nothing was changed. Please try again.', 500)
  }
}

export function GET() {
  return guard(async () => json({ entries: await db().list(MAX_LIST), photo: photoReady() }))
}

export function POST(req) {
  return guard(async () => {
    let b
    try { b = await req.json() } catch { return fail('Send the prices as JSON.') }
    const shop = clean(b?.shop, 80), state = clean(b?.state, 40), district = clean(b?.district, 60), date = clean(b?.date, 10)
    if (!shop || !state || !district) return fail('Shop, state and district are needed.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > myDay()) return fail('The date must be today or earlier.')
    const items = (Array.isArray(b?.items) ? b.items : []).slice(0, 20)
      .map((x) => ({ code: clean(x?.code, 8), name: clean(x?.name, 80), price: Math.round(Number(x?.price) * 100) / 100 }))
      .filter((x) => /^\d{1,6}$/.test(x.code) && x.price > 0 && x.price < 10000)
    if (!items.length) return fail('No valid prices to save.')
    const who = visitor(req)
    if (!(await take('price', who, items.length, num(process.env.PRICE_LIMIT_PER_VISITOR, 40), num(process.env.PRICE_LIMIT_PER_DAY, 1000))))
      return fail("Today's limit for adding prices has been reached. Please try again tomorrow.", 429)
    const at = Date.now(), saved = [], rows = []
    for (const x of items) {
      const id = `${at}-${randomBytes(4).toString('hex')}`, key = randomBytes(12).toString('hex')
      rows.push({ id, code: Number(x.code), name: x.name || '', price: x.price, shop, state, district, date, at, key_hash: sha(key), who })
      saved.push({ id, key })
    }
    await db().add(rows)
    return json({ saved })
  })
}

export function DELETE(req) {
  return guard(async () => {
    let b
    try { b = await req.json() } catch { return fail('Send the id as JSON.') }
    const id = clean(b?.id, 40)
    if (!/^\d+-[0-9a-f]{8}$/.test(id)) return fail('Unknown price.')
    const e = await db().get(id)
    if (!e) return json({ deleted: false })
    if (!isAdmin(req) && !(b?.key && sha(String(b.key)) === e.key_hash)) return fail('You can only delete prices you added on this device.', 403)
    await db().del(id)
    return json({ deleted: true })
  })
}
