// Shared helpers for the bolehlah server functions (Vercel).
// Storage is Redis from the Vercel Marketplace (Upstash). Connecting it to the
// project adds its address and token as environment variables; both common names are accepted.
import { Redis } from '@upstash/redis'
import { ipAddress } from '@vercel/functions'
import { createHash } from 'node:crypto'

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export const fail = (error, status = 400) => json({ error }, status)

let redis = null
export function db() {
  if (redis) return redis
  if (process.env.BOLEHLAH_MEMORY === '1') return (redis = memoryStore()) // local testing only
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return null
  return (redis = new Redis({ url, token }))
}

// Malaysia date (UTC+8), used for daily limits
export const myDay = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

// Visitors are counted by a one-way hash of their IP address, never the raw address
export const visitor = (req) =>
  createHash('sha256').update('bolehlah:' + (ipAddress(req) || 'unknown')).digest('hex').slice(0, 20)

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex')

// Counts n uses against a daily limit. Returns false (and undoes the count) when the limit is passed.
export async function take(kind, who, n, perVisitor, perDay) {
  const r = db(), day = myDay()
  const kv = `lim:${kind}:${day}:${who}`, kall = `lim:${kind}:${day}:all`
  const [v, a] = await Promise.all([r.incrby(kv, n), r.incrby(kall, n)])
  await Promise.all([r.expire(kv, 172800), r.expire(kall, 172800)])
  if (v > perVisitor || a > perDay) { await Promise.all([r.decrby(kv, n), r.decrby(kall, n)]); return false }
  return true
}

export const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)

export const isAdmin = (req) => {
  const k = process.env.ADMIN_KEY
  return !!k && k.length >= 8 && req.headers.get('x-admin-key') === k
}

// Tiny in-memory stand-in with the few Redis commands used, for local tests
function memoryStore() {
  const m = new Map()
  return {
    async incrby(k, n) { const v = (m.get(k) || 0) + n; m.set(k, v); return v },
    async decrby(k, n) { const v = (m.get(k) || 0) - n; m.set(k, v); return v },
    async expire() { return 1 },
    async hset(k, obj) { const h = m.get(k) || new Map(); for (const [f, v] of Object.entries(obj)) h.set(f, v); m.set(k, h); return 1 },
    async hget(k, f) { return m.get(k)?.get(f) ?? null },
    async hdel(k, f) { return m.get(k)?.delete(f) ? 1 : 0 },
    async hgetall(k) { const h = m.get(k); return h && h.size ? Object.fromEntries(h) : null },
  }
}
