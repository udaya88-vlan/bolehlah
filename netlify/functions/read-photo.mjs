// POST /api/read-photo  { image: <base64 JPEG/PNG/WebP>, mediaType }
// Sends the photo to Claude and returns { shop, date, items: [{ name, unit, price, confidence }] }.
// The Anthropic API key stays here on the server (ANTHROPIC_API_KEY), never in the page.
// Limits: PHOTO_LIMIT_PER_VISITOR photos per visitor per day (default 10),
//         PHOTO_LIMIT_PER_DAY photos for the whole site per day (default 200).
import Anthropic from '@anthropic-ai/sdk'
import { json, fail, visitor, take, num } from '../lib/shared.mjs'

const MODEL = process.env.PHOTO_MODEL || 'claude-opus-5-5'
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

export default async (req, context) => {
  if (req.method !== 'POST') return fail('Use POST.', 405)
  if (!process.env.ANTHROPIC_API_KEY) return fail("Photo reading isn't switched on yet. You can still type prices in by hand.", 503)

  let body
  try { body = await req.json() } catch { return fail('Send the photo as JSON.') }
  const image = typeof body?.image === 'string' ? body.image : ''
  const mediaType = TYPES.includes(body?.mediaType) ? body.mediaType : 'image/jpeg'
  if (!image || !/^[A-Za-z0-9+/=]+$/.test(image)) return fail('No photo received.')
  if (image.length > 3_000_000) return fail('That photo is too large. Try a smaller one.', 413)

  const ok = await take('photo', visitor(context), num(process.env.PHOTO_LIMIT_PER_VISITOR, 10), num(process.env.PHOTO_LIMIT_PER_DAY, 200))
  if (!ok) return fail("Today's photo limit has been reached. Please try again tomorrow, or type the prices in by hand.", 429)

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
    if (res.stop_reason === 'refusal') return fail("This photo couldn't be read. Try a different photo.", 422)
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
    let out
    try { out = JSON.parse(text) } catch { return fail('Could not read the photo. Try again, or add the lines by hand.', 502) }
    const items = (Array.isArray(out.items) ? out.items : []).slice(0, 30).map((x) => ({
      name: String(x.name || '').slice(0, 80),
      unit: x.unit ? String(x.unit).slice(0, 20) : null,
      price: typeof x.price === 'number' && x.price > 0 && x.price < 10000 ? Math.round(x.price * 100) / 100 : null,
      confidence: ['high', 'medium', 'low'].includes(x.confidence) ? x.confidence : 'low',
    }))
    return json({
      shop: out.shop ? String(out.shop).slice(0, 80) : null,
      date: typeof out.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(out.date) ? out.date : null,
      items,
    })
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return fail('Too many requests just now. Wait a minute and try again.', 429)
    if (e instanceof Anthropic.AuthenticationError) return fail("Photo reading isn't set up correctly. Please tell the site owner.", 503)
    if (e instanceof Anthropic.APIError) { console.error('Claude API error', e.status, e.message); return fail('Could not read the photo. Try again, or add the lines by hand.', 502) }
    console.error(e)
    return fail('Could not read the photo. Try again, or add the lines by hand.', 500)
  }
}

export const config = { path: '/api/read-photo' }
