// Shared user prices.
// GET    /api/prices                      -> { entries: [...], photo: bool }
// POST   /api/prices  { shop, state, district, date, items: [{ code, name, price }] }
//                                         -> { saved: [{ id, key }] }  (key lets that device delete its own entry)
// DELETE /api/prices  { id, key }          -> deletes an entry with its key, or any entry with the x-admin-key header
// Limits: PRICE_LIMIT_PER_VISITOR prices per visitor per day (default 40), PRICE_LIMIT_PER_DAY for the site (default 1000).
import { randomBytes } from 'node:crypto'
import { json, fail, store, visitor, take, num, sha, isAdmin, myDay } from '../lib/shared.mjs'

const MAX_LIST = 3000
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)

async function list() {
  const s = store('prices')
  const { blobs } = await s.list({ prefix: 'p/' })
  const keys = blobs.map((b) => b.key).sort().reverse().slice(0, MAX_LIST)
  const out = []
  for (let i = 0; i < keys.length; i += 50) {
    const part = await Promise.all(keys.slice(i, i + 50).map((k) => s.get(k, { type: 'json' })))
    for (const e of part) if (e) { const { keyHash, who, ...pub } = e; out.push(pub) }
  }
  return out
}

export default async (req, context) => {
  try {
    if (req.method === 'GET') return json({ entries: await list(), photo: !!process.env.ANTHROPIC_API_KEY })

    if (req.method === 'POST') {
      let b
      try { b = await req.json() } catch { return fail('Send the prices as JSON.') }
      const shop = clean(b?.shop, 80), state = clean(b?.state, 40), district = clean(b?.district, 60), date = clean(b?.date, 10)
      if (!shop || !state || !district) return fail('Shop, state and district are needed.')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > myDay()) return fail('The date must be today or earlier.')
      const items = (Array.isArray(b?.items) ? b.items : []).slice(0, 20)
        .map((x) => ({ code: Number(clean(x?.code, 8)) || clean(x?.code, 8), name: clean(x?.name, 80), price: Math.round(Number(x?.price) * 100) / 100 }))
        .filter((x) => /^\d{1,6}$/.test(String(x.code)) && x.price > 0 && x.price < 10000)
      if (!items.length) return fail('No valid prices to save.')
      const who = visitor(context)
      for (let i = 0; i < items.length; i++) {
        if (!(await take('price', who, num(process.env.PRICE_LIMIT_PER_VISITOR, 40), num(process.env.PRICE_LIMIT_PER_DAY, 1000))))
          return fail("Today's limit for adding prices has been reached. Please try again tomorrow.", 429)
      }
      const s = store('prices'), saved = [], at = Date.now()
      for (const x of items) {
        const id = `${at}-${randomBytes(4).toString('hex')}`, key = randomBytes(12).toString('hex')
        await s.setJSON('p/' + id, { id, ...x, shop, state, district, date, at, keyHash: sha(key), who })
        saved.push({ id, key })
      }
      return json({ saved })
    }

    if (req.method === 'DELETE') {
      let b
      try { b = await req.json() } catch { return fail('Send the id as JSON.') }
      const id = clean(b?.id, 40)
      if (!/^\d+-[0-9a-f]{8}$/.test(id)) return fail('Unknown price.')
      const s = store('prices'), e = await s.get('p/' + id, { type: 'json' })
      if (!e) return json({ deleted: false })
      if (!isAdmin(req) && !(b?.key && sha(String(b.key)) === e.keyHash)) return fail('You can only delete prices you added on this device.', 403)
      await s.delete('p/' + id)
      return json({ deleted: true })
    }

    return fail('Not allowed.', 405)
  } catch (e) {
    console.error(e)
    return fail('Something went wrong. Nothing was changed. Please try again.', 500)
  }
}

export const config = { path: '/api/prices' }
