// Shared helpers for the bolehlah Netlify functions.
import { getStore } from '@netlify/blobs'
import { createHash } from 'node:crypto'

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export const fail = (error, status = 400) => json({ error }, status)

export const store = (name) => getStore({ name, consistency: 'strong' })

// Malaysia date (UTC+8), used for daily limits
export const myDay = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

// Visitors are counted by a one-way hash of their IP address, never the raw address
export const visitor = (context) =>
  createHash('sha256').update('bolehlah:' + (context.ip || 'unknown')).digest('hex').slice(0, 20)

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex')

// Counts one use against a daily limit. Returns false (and counts nothing) when the limit is reached.
export async function take(kind, who, perVisitor, perDay) {
  const s = store('limits')
  const day = myDay()
  const kv = `${kind}/${day}/${who}`, kall = `${kind}/${day}/all`
  const [v, a] = await Promise.all([s.get(kv, { type: 'json' }), s.get(kall, { type: 'json' })])
  const nv = (v?.n || 0) + 1, na = (a?.n || 0) + 1
  if (nv > perVisitor || na > perDay) return false
  await Promise.all([s.setJSON(kv, { n: nv }), s.setJSON(kall, { n: na })])
  return true
}

export const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)

export const isAdmin = (req) => {
  const k = process.env.ADMIN_KEY
  return !!k && k.length >= 8 && req.headers.get('x-admin-key') === k
}
