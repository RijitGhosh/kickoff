# KICKOFF · The World of Football

Live scores, fixtures, results, standings, top scorers/assists, match centre, clubs and players.
Zero dependencies. Needs Node 18+.

## Run it
1. Get a free key: https://www.football-data.org/client/register
2. `cp .env.example .env` and paste the key after `FOOTBALL_DATA_KEY=`
3. `npm start` and open http://localhost:3000

## Optional player photos
Drop licensed transparent PNGs into `public/players/` (ronaldo.png, messi.png, neymar.png, ramos.png,
vandijk.png, mbappe.png, haaland.png, salah.png, bellingham.png). They replace the illustrations.

## Deploy
Any Node host that allows long-lived connections (Render, Railway, Fly.io). Build command: none.
Start command: `npm start`. Add `FOOTBALL_DATA_KEY` as an environment variable.
Serverless hosts (Vercel/Netlify) will not keep the live stream open.

## Notes
- Free plan: 10 requests/min, about a dozen competitions (PL, La Liga, Bundesliga, Serie A, Ligue 1,
  Champions League, World Cup, Euros, Eredivisie, Primeira Liga, Championship, Brasileirão, Libertadores).
  ISL, MLS and Saudi Pro League need another provider: add a module next to providers/footballData.js.
- Lineups, statistics and some player data depend on your API plan. Missing data is shown as missing, never invented.
