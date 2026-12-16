// Shared helpers for the bolehlah server functions (Vercel).
// Storage is Supabase (Postgres), added from the Vercel Marketplace. Connecting it
// to the project adds POSTGRES_URL. The two tables below are created automatically
// on first use, with row-level security on, so they can't be reached through
// Supabase's public API, only through these functions.
import postgres from 'postgres'
import { ipAddress } from '@vercel/functions'
import { createHash } from 'node:crypto'

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export const fail = (error, status = 400) => json({ error }, status)

const SETUP = `
create table if not exists bolehlah_prices (
  id text primary key, code integer not null, name text not null, price numeric(10,2) not null,
  shop text not null, state text not null, district text not null, date text not null,
  at bigint not null, key_hash text not null, who text not null);
create index if not exists bolehlah_prices_at on bolehlah_prices (at desc);
create table if not exists bolehlah_limits (k text primary key, n integer not null, day text not null);
alter table bolehlah_prices enable row level security;
alter table bolehlah_limits enable row level security;`

let store = null, ready = null
export function db() {
  if (store) return store
  if (process.env.BOLEHLAH_MEMORY === '1') return (store = memoryStore()) // local testing only
  const url = process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL
  if (!url) return null
  const sql = postgres(url, { prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10, ssl: 'require' })
  const up = () => (ready ||= sql.unsafe(SETUP).catch((e) => { ready = null; throw e }))
  return (store = {
    async list(limit) {
      await up()
      return (await sql`select id, code, name, price::float8 as price, shop, state, district, date, at::float8 as at
                         from bolehlah_prices order by at desc limit ${limit}`).map((r) => ({ ...r }))
    },
    async get(id) { await up(); return (await sql`select id, key_hash from bolehlah_prices where id = ${id}`)[0] || null },
    async add(rows) { await up(); await sql`insert into bolehlah_prices ${sql(rows)}` },
    async del(id) { await up(); await sql`delete from bolehlah_prices where id = ${id}` },
    async bump(k, n, day) {
      await up()
      const [r] = await sql`insert into bolehlah_limits (k, n, day) values (${k}, ${n}, ${day})
        on conflict (k) do update set n = bolehlah_limits.n + excluded.n returning n`
      return r.n
    },
    async tidy(day) { await up(); await sql`delete from bolehlah_limits where day < ${day}` },
  })
}

// Malaysia date (UTC+8), used for daily limits
export const myDay = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)

// Visitors are counted by a one-way hash of their IP address, never the raw address
export const visitor = (req) =>
  createHash('sha256').update('bolehlah:' + (ipAddress(req) || 'unknown')).digest('hex').slice(0, 20)

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex')

// Counts n uses against a daily limit. Returns false (and undoes the count) when the limit is passed.
export async function take(kind, who, n, perVisitor, perDay) {
  const s = db(), day = myDay()
  const kv = `${kind}:${day}:${who}`, kall = `${kind}:${day}:all`
  const v = await s.bump(kv, n, day), a = await s.bump(kall, n, day)
  if (v > perVisitor || a > perDay) { await s.bump(kv, -n, day); await s.bump(kall, -n, day); return false }
  if (Math.random() < 0.05) s.tidy(day).catch(() => {}) // clear old counters now and then
  return true
}

export const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)

export const isAdmin = (req) => {
  const k = process.env.ADMIN_KEY
  return !!k && k.length >= 8 && req.headers.get('x-admin-key') === k
}

// In-memory stand-in with the same methods, for local tests only
function memoryStore() {
  const prices = new Map(), lim = new Map()
  return {
    async list(limit) { return [...prices.values()].sort((a, b) => b.at - a.at).slice(0, limit).map(({ key_hash, who, ...p }) => p) },
    async get(id) { return prices.get(id) || null },
    async add(rows) { for (const r of rows) prices.set(r.id, r) },
    async del(id) { prices.delete(id) },
    async bump(k, n) { const v = (lim.get(k) || 0) + n; lim.set(k, v); return v },
    async tidy() {},
  }
}
