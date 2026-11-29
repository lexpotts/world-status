# World Status

A live "what is happening on Earth right now" map. Toggle overlays of aircraft,
ships, satellites, wildfires, earthquakes, natural events, weather radar, air
quality, ocean temperature and daily satellite imagery, and view them on a 3D
globe, a flat map, or an **Atlas** view with nullschool-style projections
(Orthographic, Winkel tripel, Waterman butterfly, Atlantis, …).

## Run

```
npm install
npm run dev
```

Open http://localhost:5173. `npm run dev` starts two processes:

- **relay** (`server/index.mjs`, port 8787) — a small Node server that proxies and
  caches feeds that block browsers or are rate-limited (OpenSky, FIRMS,
  CelesTrak) and holds the AIS ship socket.
- **web** (Vite) — the front end; `/api/*` is proxied to the relay.

## Claude launcher configs

`.claude/launch.json` defines `world-status` (relay + web), `web-only`, `relay-only`
(port 8787), and `production-preview` (build, then serve on port 4173).

## Optional keys (`.env`)

Copy `.env.example` to `.env`. Everything works without keys except ships.

| Variable | What it unlocks |
| --- | --- |
| `AISSTREAM_KEY` | Ships layer. Free key at https://aisstream.io |
| `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` | Aircraft refresh every 20 s instead of every 2 min |
| `FIRMS_MAP_KEY` | Fire history older than 7 days |

## Data sources and history

Use the **Time (UTC)** control to look at a past moment (« ‹ › » step by a day or
3 hours, the slider picks the hour; **Live** returns to now). Every layer loads for that
moment where its source has history:

| Layer | Source | History |
| --- | --- | --- |
| Aircraft | OpenSky Network | live only |
| Ships | aisstream.io | live only |
| Satellites | CelesTrak TLEs, propagated with satellite.js | last ~2 weeks (computed) |
| Active fires | NASA FIRMS (VIIRS) | that UTC day; 7 days free, older with `FIRMS_MAP_KEY` |
| Earthquakes | USGS FDSN | 7 days before the selected time, any year |
| Natural events | NASA EONET | events active in the 30 days before, any year |
| Wind particles (surface, 850 hPa, 250 hPa) | NOAA GFS 1° via NOMADS, GRIB2 decoded in the relay | ~10 days |
| Radar | RainViewer | last 2 hours |
| Precip, cloud tops, aerosols, CO, SST, snow, true color | NASA GIBS | daily, back to 2000 for most |
| Day / night | computed | any time |

## Adding a layer

Every layer is one object in `src/layers.ts`:

- `kind: 'raster'` — return tile URL templates from `tiles(ctx)`; set `dated: true`
  to follow the imagery date picker.
- `kind: 'deck'` — `load()` fetches data, `render()` returns deck.gl layers,
  optional `atlas()` yields points for the Atlas view, `refreshMs` / `tickMs`
  control re-fetch and re-render.
- `kind: 'wind'` — animated particles for a GFS pressure level (`server/grib2.mjs`
  decodes the data; `src/wind.ts` animates it).

Add it to the `LAYERS` array and it shows up in the panel.
