// Vercel function: POST /api/read-photo  { image: <base64 JPEG/PNG/WebP>, mediaType }
// Reads the prices in a photo and returns { shop, date, items: [{ name, unit, price, confidence }] }.
// Uses DeepSeek (deepseek-flash) when DEEPSEEK_API_KEY is set, otherwise Claude when ANTHROPIC_API_KEY is set.
// Keys stay here on the server (Vercel environment variables), never in the page.
// Limits: PHOTO_LIMIT_PER_VISITOR photos per visitor per day (default 10),
//         PHOTO_LIMIT_PER_DAY photos for the whole site per day (default 200).
import Anthropic from '@anthropic-ai/sdk'
import { json, fail, db, visitor, take, num } from '../lib/shared.mjs'

const MODEL = process.env.PHOTO_MODEL || 'claude-opus-5-5'
const DS_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-flash'
export const photoReady = () => !!(process.env.DEEPSEEK_API_KEY || process.env.ANTHROPIC_API_KEY)
const OFF = "Photo reading isn't switched on yet. You can still type prices in by hand."
const RETRY = 'Could not read the photo. Try again, or add the lines by hand.'
const TYPES = ['image/jpeg', 'image/png', 'image/webp']

const PROMPT = `You read Malaysian grocery price tags, shelf labels, receipts, promo flyers and shopping-app screenshots. List every product price you can see.
Rules: prices are in RM. Give the price per item as shown, after any promotion shown on the tag. Use null for anything not clearly readable. Never guess a number. Leave out totals, tax, rounding, payment and discount-only lines. "unit" is the pack size, for example "1kg", "30 biji", "5 kg". "date" is the date printed on a receipt as YYYY-MM-DD, otherwise null. "shop" is the shop name if it is printed, otherwise null. If the image is not a price tag, receipt, flyer or shop screenshot, return an empty items list.`

const nullable = (t) => ({ anyOf: [{ type: t }, { type: 'null' }] })
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['shop', 'date', 'items'],
  properties: {
    shop: nullable('string'),
    date: nullable('string'),
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'unit', 'price', 'confidence'],
        properties: {
          name: { type: 'string' },
          unit: nullable('string'),
          price: nullable('number'),
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
  },
}

export async function POST(req) {
  if (!photoReady() || !db()) return fail(OFF, 503)

  let body
  try { body = await req.json() } catch { return fail('Send the photo as JSON.') }
  const image = typeof body?.image === 'string' ? body.image : ''
  const mediaType = TYPES.includes(body?.mediaType) ? body.mediaType : 'image/jpeg'
  if (!image || !/^[A-Za-z0-9+/=]+$/.test(image)) return fail('No photo received.')
  if (image.length > 3_000_000) return fail('That photo is too large. Try a smaller one.', 413)

  const ok = await take('photo', visitor(req), 1, num(process.env.PHOTO_LIMIT_PER_VISITOR, 10), num(process.env.PHOTO_LIMIT_PER_DAY, 200))
  if (!ok) return fail("Today's photo limit has been reached. Please try again tomorrow, or type the prices in by hand.", 429)

  let out
  if (process.env.DEEPSEEK_API_KEY) {
    const r = await readWithDeepSeek(image, mediaType)
    if (r.error) return fail(r.error, r.status)
    out = r.out
  } else {
    const r = await readWithClaude(image, mediaType)
    if (r.error) return fail(r.error, r.status)
    out = r.out
  }
  const items = (Array.isArray(out?.items) ? out.items : []).slice(0, 30).map((x) => ({
    name: String(x?.name || '').slice(0, 80),
    unit: x?.unit ? String(x.unit).slice(0, 20) : null,
    price: typeof x?.price === 'number' && x.price > 0 && x.price < 10000 ? Math.round(x.price * 100) / 100 : null,
    confidence: ['high', 'medium', 'low'].includes(x?.confidence) ? x.confidence : 'low',
  }))
  return json({
    shop: out?.shop ? String(out.shop).slice(0, 80) : null,
    date: typeof out?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(out.date) ? out.date : null,
    items,
  })
}

// DeepSeek: OpenAI-style chat completions with an image part and JSON output mode
async function readWithDeepSeek(image, mediaType) {
  const ask = PROMPT + '\nReply with JSON only, in exactly this shape: {"shop": string or null, "date": "YYYY-MM-DD" or null, "items": [{"name": string, "unit": string or null, "price": number or null, "confidence": "high" | "medium" | "low"}]}'
  try {
    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.DEEPSEEK_API_KEY },
      body: JSON.stringify({
        model: DS_MODEL,
        max_tokens: 4000,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: [
          { type: 'image_url', image_url: { url: `data:${mediaType};base64,${image}` } },
          { type: 'text', text: ask },
        ] }],
      }),
      signal: AbortSignal.timeout(55000),
    })
    if (r.status === 429) return { error: 'Too many requests just now. Wait a minute and try again.', status: 429 }
    if (r.status === 401) return { error: "Photo reading isn't set up correctly. Please tell the site owner.", status: 503 }
    if (r.status === 402) return { error: 'Photo reading is paused for now. You can still type prices in by hand.', status: 503 }
    if (!r.ok) { console.error('DeepSeek error', r.status, (await r.text()).slice(0, 300)); return { error: RETRY, status: 502 } }
    const j = await r.json()
    const c = j?.choices?.[0]
    if (c?.finish_reason === 'length') return { error: 'That photo has too many prices to read at once. Try a closer shot.', status: 422 }
    try { return { out: JSON.parse(c?.message?.content || '') } } catch { return { error: RETRY, status: 502 } }
  } catch (e) {
    console.error('DeepSeek request failed', e?.name, e?.message)
    return { error: RETRY, status: 502 }
  }
}

// Claude: structured JSON output, with server-side fallback if the model declines
async function readWithClaude(image, mediaType) {
  const client = new Anthropic()
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: PROMPT },
        ],
      }],
    })
    if (res.stop_reason === 'refusal') return { error: "This photo couldn't be read. Try a different photo.", status: 422 }
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
    try { return { out: JSON.parse(text) } } catch { return { error: RETRY, status: 502 } }
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { error: 'Too many requests just now. Wait a minute and try again.', status: 429 }
    if (e instanceof Anthropic.AuthenticationError) return { error: "Photo reading isn't set up correctly. Please tell the site owner.", status: 503 }
    if (e instanceof Anthropic.APIError) { console.error('Claude API error', e.status, e.message); return { error: RETRY, status: 502 } }
    console.error(e)
    return { error: RETRY, status: 500 }
  }
}

export const config = { maxDuration: 60 }
