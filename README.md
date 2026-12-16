# bolehlah

Find the cheapest shop for groceries and household items in your Malaysian state.

bolehlah ranks every shop's latest official price for an item, cheapest first, filtered by state, district, shop type and shop chain. Prices come from KPDN PriceCatcher open data on data.gov.my.

## What's here

| Path | What it is |
|---|---|
| `site/index.html` | The app (one page). On Vercel it also offers photo price entry. Inside Claude it adds an online price check. On a plain static host it shows the price finder only. |
| `api/`, `lib/` | Server code for Vercel: `read-photo` (sends a photo to Claude, with daily limits) and `prices` (shared user prices in Supabase Postgres) |
| `vercel.json` | Vercel settings |
| `.github/workflows/refresh-data.yml` | Daily 9 a.m. MYT price refresh that commits new data |
| `site/*.json`, `site/prices.csv` | Price data built by `build.mjs` |
| `build.mjs` | Downloads PriceCatcher data, keeps each shop's latest price from the last 21 days, flags suspicious prices |
| `GUIDE.md` | Plain-English guide to using and refreshing the app |

## Refresh the prices

```
npm install
npm run build
```

Data source: KPDN PriceCatcher, data.gov.my (open data).
