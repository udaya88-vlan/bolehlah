# bolehlah: plain-English guide

**Pain point:** You can't easily see which shop sells an item cheapest near you.
**Fix:** bolehlah ranks every shop's latest official price for an item from cheapest to dearest, filtered by state and district. You can also add prices from photos and run a live online check.

App link: https://claude.ai/artifact/GSD32NrQJCdVAqNDeVUkjm (needs a Claude login)

Public website (no login): your Vercel address, once it is set up (see "Running it on Vercel" below). It has the price finder and adding prices from photos. The online check needs the Claude version. Official prices refresh by themselves every day at 9:00 a.m. Malaysia time (GitHub Actions, `.github/workflows/refresh-data.yml`), even when your computer is off. To refresh now: GitHub repo, Actions tab, "Refresh prices", Run workflow.

## Using it

1. **Find cheapest:** type an item in English or Malay ("eggs", "telur", "cooking oil 5"). Pick your state, and your district if you want. The top card shows the cheapest shop, its address and a Map link. Below it, every shop is ranked.
   **Shop chain:** pick a chain (Mydin, Lotus's, Econsave, 99 Speedmart, AEON and 21 more) to see only its shops. The "Chains compared" section shows each chain's lowest price in your area. Tap a chain there to filter. Chains are recognised from the shop name. Shops that don't match a known chain are grouped as "Independent / other".
2. **Add price from photo:** take a photo of a shelf tag, receipt or screenshot, then press *Read prices*. Check the lines (lines outlined in red are uncertain), choose the state, type the shop, and press *Save*. You'll be asked to confirm. The photo itself is never stored. On the website, the prices you add appear under "Prices you have shared" on that same phone or computer, where you can delete them.
3. **Check online:** this runs a live web search on Shopee, Lazada, Lotus's, Mydin, AEON and similar sites. Results come with links, are not verified, and are not saved.

## Where the data comes from

| Source | What it is | How fresh |
|---|---|---|
| KPDN PriceCatcher (data.gov.my) | Official open data on roughly 320 grocery items at about 2,100 shops in all states | Published daily. bolehlah keeps each shop's latest price from the last 21 days |
| User photos | Prices people add | Live, marked "user price", not verified |
| Online check | A live web search | On demand, never saved |

## Safety rules built in

- Rows with no price, no shop or an unknown item are dropped.
- A price under 40% or over 3x the national median for that item is marked "check price" and is never shown as the cheapest.
- Photo readings that aren't clear are left blank, never guessed.
- Nothing is saved or deleted without a confirm dialog.
- User prices are shown in their own "not verified" section and never replace the official cheapest.
- Website limits: each visitor can read 10 photos and add 40 prices a day. The whole site stops reading photos after 200 a day. This caps your Claude bill even if someone abuses it.

## Who can do what

- **Website (Vercel):** anyone can view prices, read photos and add prices, within the daily limits above. People can delete only the prices they added from their own device.
- **You (admin):** open your site address with `#admin` on the end (for example `https://your-site.vercel.app/#admin`), go to Help, and enter your admin key. "Remove" buttons then appear next to every user price.
- **Claude version:** viewers need a Claude login for photo reading and the online check. Adding prices needs Contributor access, which you grant from the Share menu.

## Refreshing the official prices

**Website:** GitHub does this every morning at 9:00 a.m. Malaysia time. It downloads the new prices, checks them, and saves them to the repo, and Vercel then republishes the site by itself. If the download fails or the data looks too small, nothing is saved and the site keeps its last good prices.

**Claude version:** the scheduled task "bolehlah daily price refresh" (Claude app sidebar, under Scheduled) updates it every morning around 9:00 a.m. It runs only while the Claude app is open and the computer is awake.

To refresh by hand, run these two commands in this folder. The first rebuilds the data files, and the second (or Claude) republishes them:

```powershell
cd "C:\Users\UdayakumarGanapathy\OneDrive - VLAN Technology Sdn Bhd\Documents\Claude\bolehlah"
node build.mjs
```

Then ask Claude: "republish bolehlah data files". If the download fails, the script stops and nothing changes.

## Running it on Vercel

| Setting (Vercel: project Settings, Environment Variables) | What it does |
|---|---|
| `DEEPSEEK_API_KEY` | Your DeepSeek API key, for reading photos (model deepseek-flash). Only Vercel's server sees it. Without a photo key, people can still type prices in by hand. |
| `ANTHROPIC_API_KEY` | Optional. A Claude key, used for photos only if there is no DeepSeek key. |
| `ADMIN_KEY` | A long password you make up (at least 8 characters). Lets you remove any user price. |
| `PHOTO_LIMIT_PER_VISITOR`, `PHOTO_LIMIT_PER_DAY` | Optional. Change the photo limits (default 10 and 200). |

Photo reading uses DeepSeek (deepseek-flash). DeepSeek is prepaid: it only spends the balance you top up at platform.deepseek.com, so top up a small amount to cap your cost. If the balance runs out, the site says photo reading is paused and people can still type prices in. If you use a Claude key instead, it uses Claude Opus 5.5 with automatic fallback, and you should set a monthly spending limit in the Claude Console.

User prices and the daily counters are stored in Supabase (a Postgres database), added from the Vercel Marketplace under the project's Storage tab. bolehlah creates its two tables by itself the first time it runs, and locks them so they can only be reached through bolehlah's own server code. Without Supabase, the site still works as a price finder only.

Note: Supabase's free plan pauses a project after a week with no activity. If that happens, adding prices stops working until you press Restore in the Supabase dashboard (the official price finder keeps working). Daily limits count visitors by a scrambled form of their IP address, never the address itself.

## What it does not do (yet)

- **Shopee daily feed:** not included. Scraping breaks Shopee's terms. The online check covers this case on demand instead.
- **Mall and supermarket websites:** not connected as a daily feed. I haven't yet checked whether any of them offers an open one. For now, their prices come in through photos or the online check.
- **Office/IT items:** PriceCatcher covers groceries and household items only.
