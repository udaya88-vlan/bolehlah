# bolehlah

Find the cheapest shop for groceries and household items in your Malaysian state.

bolehlah ranks every shop's latest official price for an item, cheapest first, filtered by state, district, shop type and shop chain. Prices come from KPDN PriceCatcher open data on data.gov.my.

## What's here

| Path | What it is |
|---|---|
| `site/index.html` | The app (one page). Inside Claude it also offers photo price entry and an online price check. On any other host it shows the price finder only. |
| `site/*.json`, `site/prices.csv` | Price data built by `build.mjs` |
| `build.mjs` | Downloads PriceCatcher data, keeps each shop's latest price from the last 21 days, flags suspicious prices |
| `GUIDE.md` | Plain-English guide to using and refreshing the app |

## Refresh the prices

```
npm install
npm run build
```

Data source: KPDN PriceCatcher, data.gov.my (open data).
