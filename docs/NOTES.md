# Developer notes

What the code does, why it's shaped this way, and the traps we already fell into.
Services, keys and rate limits are in [SERVICES.md](SERVICES.md).

## Layout

```
server/index.mjs     Relay (Node, no deps): proxies + caches upstreams, AIS socket, GFS decoding
server/vessels.mjs   AIS vessel identity parsing (types 5, 19, 24) with write-through to the identity tables
server/identities.mjs  Identity tables: vessels, vessel_changes, aircraft, aircraft_callsigns (kept forever)
shared/missions.mjs  Every probe at each other world: dated orbits, flybys, landing/impact sites, Horizons ids (relay and app)
shared/ais.mjs       MMSI → flag (ITU MID table in shared/mid.json), station kind, AIS type labels (used by relay and app)
server/usage.mjs     Per-service upstream request counting vs provider limits (management page)
server/marine.mjs    Marine life parsing: tag tracks, iNaturalist sightings, Acartia whale reports (no network)
server/store.mjs     SQLite archive + persistent cache (tiers, retention, size cap)
server/grib2.mjs     Minimal GRIB2 decoder (lat/lon grid, simple + complex/spatial-diff packing)
admin.html, src/admin.ts  Server management page (reads /api/admin)
src/main.ts          App shell: map, deck overlay, panel, time control, planets mode (DOM-heavy)
src/layers.ts        Core layer definitions (aircraft, ships, satellites, fires, quakes, events, wind, rasters)
src/earth-extra.ts   Second-wave layers (aurora, space weather, volcanoes, temperature, ice, imagery, geophysics)
src/planets.ts       Other worlds: USGS map list, landmarks, usgs:// tile protocol
src/giants.ts        Shared by the worlds with measurements (giant planets, the Moon, Venus, Mars): field lines and strength, measured maps, rings
src/orbits.ts        Moons' orbits, night side and sunlight on the giant planets
src/depths.ts        Temperature by depth chart (Saturn, Uranus, Neptune)
src/saturn.ts        Only Saturn: magnetic bubble, Enceladus's gas, auroras, lightning storms; src/saturn.gen.ts is generated
src/uranus.ts        Only Uranus: field by date, auroras, magnetic bubble, cooling; src/uranus.gen.ts is from scripts/gen-uranus.py
src/neptune.ts       Only Neptune: field by date, auroras, bubble, clouds, dark spots, heat; src/neptune.gen.ts is from scripts/gen-neptune.py
src/mars.ts          Mars: calendar, weather and ground maps, frost, quakes, charts; src/mars.gen.ts and public/mars/*.bin are from scripts/gen-mars.py
src/moon.ts          The Moon: sun and Earth position, temperature by the hour, maps, moonquakes, flashes, wake, charts; src/moon.gen.ts and public/moon/ are from scripts/gen-moon.py
src/venus.ts         Venus: sun position, cloud pictures by date, ground air, volcanoes, balloons, charts; src/venus.gen.ts and public/venus/ are from scripts/gen-venus.py
src/bubble.ts        Lines for a planet's magnetic bubble and shock (Saturn, Uranus, Neptune, the Moon, Venus, Mars)
src/outer.ts         Saturn, Uranus, Neptune: fields, winds, rings, JWST chart; src/outer.gen.ts is generated
src/jupiter.ts       Jupiter: field (JRM33), measured maps, cloud map dates, Galileo probe charts; src/jupiter.gen.ts is generated
src/geomagnetic.ts   Earth's magnetic field (IGRF-14) and magnetosphere shapes, pure math; src/igrf.gen.ts is generated
src/magnetosphere.ts Field line and magnetic bubble layers, side-view card
src/solar.ts         Point where the Sun is overhead
src/coverage.ts      Which times each layer has (DATES, one entry per layer), what's shown, nearest data
server/coverage.mjs  Date ranges from NASA's per-layer lists and the relay archive (/api/coverage)
shared/gibs-layers.mjs  Dated NASA GIBS products (app and relay)
src/marine.ts        Marine life layers: tagged animals (and the clicked animal's card), sightings, whale pods
src/animals.ts       Species notes for the animal card (hand-written; every name in the tag archive has one)
src/missions.ts      Other worlds: mission timeline, jump-to times, rover position at a time (no DOM)
src/context.ts       Other worlds: grid, scale bar, body radii, spacecraft track math (no DOM)
src/borders.ts       Country and state border style (replaces the base map's)
src/atlas.ts         Canvas renderer for d3 projections (points, labels, planet textures)
src/wind.ts          Wind particle animation (host-agnostic: MapLibre or Atlas)
src/depth.ts         Depth settings that stop z-fighting (see below)
src/config.ts        Panel group order + map stacking order
src/time.ts          "Can this layer show the selected time?"
src/util.ts          Shared helpers (kept separate to avoid import cycles)
tests/               vitest: server/ (relay + decoder), src/ (logic), live/ (real upstream contracts)
```

`npm run dev` starts the relay (port 8787, `RELAY_PORT` to change) and Vite (5173, proxies `/api`).
`npm test` runs offline tests; `npm run test:live` checks the real services; `npm run check` = types + tests + build.

## Storage

`server/store.mjs` is one SQLite file (`.cache/world-status.db`, Node's built-in `node:sqlite`):

| Table | Holds | Notes |
| --- | --- | --- |
| `kv` | small cached responses that should survive restarts (volcano catalog, sea ice series) | `cached(key, ttl, loader, { persist: true })` reads it on a memory miss and falls back to it if the upstream is down |
| `snapshots` | time-indexed archives | JSON compressed with brotli; GRIB stored as-is (already packed) |
| `series` | one numeric row per timestamp (Kp, solar wind, IMF, X-ray flux) | primary key `(source, t)`, so re-inserting overlapping downloads never duplicates |

**Identity tables** (`server/identities.mjs`, same file, never trimmed — a few MB per year): `vessels`
(latest name, type, call sign, IMO, size, destination, first/last seen per MMSI), `vessel_changes`
(renames, new call signs, IMO or type changes), `aircraft` (ICAO address, latest callsign, country,
first/last seen) and `aircraft_callsigns` (every callsign each aircraft used). Ship identities are
written every 30 s and on SIGINT/SIGTERM; "last seen" is persisted at most every 10 min per vessel.
Every OpenSky snapshot updates the aircraft tables. aisstream's per-message metadata name only fills
gaps, so truncated names don't create fake renames.

Tiers (`RETENTION` in `store.mjs`) — prioritise small, irreplaceable data over bulk:

| Tier | Sources | Size | Kept | Size cap |
| --- | --- | --- | --- | --- |
| small | space-weather series, TLEs for stations / brightest / GPS | KB per day | forever | never trimmed |
| medium | daily fires, GFS surface / 250 hPa / 2 m temperature analyses, aurora forecasts | 0.3–0.6 MB per day each | 30–90 days | trimmed second |
| large | aircraft (hourly, positions rounded to ~100 m), ships (30 min) | ~7 MB per day | 7 days | trimmed first |
| images | not archived (planet textures stay in the plain disk cache) | — | — | — |

Measured on first run: aircraft snapshot 303 KB, a day of fires ~600 KB, one GFS run (3 fields)
330 KB, aurora forecast 9 KB, a day of TLEs 10 KB. Steady state ≈ 200 MB; cap 1 GB (`WS_DB_MAX_MB`).

**Recorder** (`RECORDER_JOBS` in `server/index.mjs`, off with `WS_RECORD=0`) runs every job through
the same cached loaders the app uses, so it adds no traffic beyond each service's budget: space
weather, aurora and ships every 30 min; aircraft hourly (24 of OpenSky's 100 anonymous calls/day);
GFS analyses every 3 h; fires and TLEs every 6 h; pruning hourly. Fires and GFS fetched for the app
are archived too.

**Reading history**: `/api/aircraft|ships|aurora|spaceweather|satellites?time=…`, `/api/fires?date=`
and `/api/wind|gfs-t2m?time=` check the archive before going upstream. A gap returns
`{ unavailable, short: 'not recorded' }` with HTTP 200 — the panel shows a grey note, not an error.
Wind/temperature older than NOAA's ~10 days no longer waste NOMADS requests.

## Management page and usage tracking

`/api/admin` (read-only) feeds `admin.html`. Every outbound request goes through `upstream()`
in the relay, which counts it per service (`server/usage.mjs`): exact timestamps in memory for
short windows, hourly bins saved in the store so daily budgets survive restarts. OpenSky reports
its remaining credits in a response header; when that shows more usage than we counted (calls
made before tracking, or other tools on the same IP), the page uses OpenSky's number.
404s count as requests, not failures (GFS runs not published yet, empty tiles).

Admin actions (`POST /api/admin/{prune,clear-memory,run-job,flush-usage}`) require a loopback
connection **and** an `X-WS-Admin: 1` header. The header can't be sent cross-site without a CORS
preflight, which the relay never approves, so a website you visit can't trigger them. The relay
binds to `127.0.0.1` unless `RELAY_HOST` says otherwise. Tests check both, and that no key value
ever appears in `/api/admin`.

## Layer model

Every layer is one object in `src/layers.ts` or `src/earth-extra.ts`, with a `kind`:

| kind | Drawn by | Use for |
| --- | --- | --- |
| `deck` | deck.gl, interleaved into MapLibre | points, icons, paths, dashboard **cards** (`card()` returns HTML, `render()` returns null) |
| `raster` | MapLibre raster source | tile URLs; `dated` follows the date; `composite` stacks several URLs (GOES-E + GOES-W + Himawari) |
| `field` | MapLibre image source painted on a canvas | gridded data (GFS temperature, wind speed, **day/night**) |
| `wind` | `WindParticles` canvas over the map | animated particles; only one level at a time |
| `dem` | MapLibre raster-dem | color relief + hillshade, or 3D terrain |

History: `liveOnly` (no history), `historyLimitMs` (how far back), `history` (one line for the panel).
The time control reloads every time-aware layer; `state.gen` drops late responses for an old time.

New group? Add it to `GROUP_ORDER` (and `MAP_Z` if map-drawn) in `src/config.ts` — tests fail otherwise.

**Draw order.** `MAP_Z` is only the default. Users drag legend items (handle on hover, or arrow keys
on the focused handle) and the result is saved as `order` (bottom → top, `src/order.ts`). Map
layers are re-stacked with `moveLayer`; deck layers get a `beforeId` of the nearest map layer above
them (none = on top, above labels). Layers added later slot in at their default place
(`mergeOrder`). Wind particles and base-map parts aren't orderable. Opacity sliders sit on the
legend items too (deck layers use the layer `opacity` prop).
Handle and slider sit in an overlay over the item (`.lg-ctrl`), shown on hover/focus, so items
never resize. Rasters drawn in a provider's palette get their legend from `src/legends.gen.ts`,
generated from GIBS colormaps and RainViewer's color table by `node scripts/gen-legends.mjs`; a
registry test fails if a non-imagery raster or field has no legend.

**Borders** (`src/borders.ts`). CARTO's country and state borders were dark grey and under every data
layer, and most states were hidden until zoom 6. On load we replace them with light lines with a dark
edge. Map data layers go below `BORDERS_BOTTOM` (`dataLayersTop()`), including after reordering;
place names stay above. States start at zoom 2, but the tiles don't have them everywhere until about
zoom 3. County lines are still CARTO's. Keep our layers on the `boundaries` source-layer: the panel
switch uses it to find them. If CARTO renames that source-layer, we keep its borders; a live test
checks the names. Atlas doesn't draw country or state borders.

**The Sun** (`src/sun.ts`, relay `/api/sun`, `/api/sun-image`, `/api/sun-now`) is a world like
the planets but follows the time control. Helioviewer renders a 1024 px full-disk image (north up,
disk radius 480 px, scale from the spacecraft's distance); the browser wraps it onto the sphere in
Stonyhurst coordinates (lon 0 faces Earth, west positive) using the disk-center latitude B0, and
paints a web-mercator canvas for MapLibre plus an equirectangular one for Atlas. The far side is
never visible, so it stays dark. NOAA region longitudes are east-positive, so they're negated and
rotated forward from 00 UT with Snodgrass differential rotation.
In Globe view the same image is also drawn as a flat sheet through the Sun's center facing Earth
(`MeshBitmapLayer` in `src/sun-plane.ts`, mesh from `sunPlaneMesh`): the disk is cut out and the
dark sky made transparent (`offLimbImage`), so only the corona and prominences above the limb show,
and they turn with the Sun. Gotcha: MapLibre's globe leaves back-face culling on, so deck triangles
wound clockwise vanish; the sheet sets `cullMode: 'none'` so it shows from both sides. Images are
1536 px with a 480 px disk (field ±1.6 R☉); cache keys and URLs carry the size.

**Grid, scale and spacecraft on other worlds** (`src/context.ts`, relay `/api/craft`). JPL Horizons
gives the point beneath each spacecraft and its height: ±1 h in 4-minute steps, converted to
east-positive longitudes. On the Sun they're relative to Earth (longitude 0 faces Earth). Every world follows the time control
(the maps themselves don't change). The browser interpolates positions and redraws every
20 s. Paths crossing ±180° end and restart exactly on the line, so there's no gap. `startCraft`
clears old positions and restarts the live refresh; `craftToken` drops late replies. The scale bar
uses the world's own radius, because MapLibre's assumes Earth.
The grid and tracks share their data and colors between deck.gl and Atlas (`planetAtlasSets`).

**Magnetic field and bubble** (`src/geomagnetic.ts` math, `src/magnetosphere.ts` drawing). Field lines
are traced through IGRF-14 (degree 13, less far out) for the selected date. The magnetosphere is Shue
et al. (1998) for its edge and Jelínek et al. (2012) for the bow shock, driven by the relay's solar
wind series; `windAt` uses the sample that has had time to travel from L1 to Earth. Wind paths are a
sketch that conserves mass, not a simulation, and field lines are not bent by the wind. Protons only
in the pressure (helium would add ~15-20%); Earth's ~4° aberration is ignored.
Drawing in space on MapLibre's globe has four traps: (1) it clips everything over 2 Earth radii
behind the center, so `ReachFar` pins those points to the far plane; (2) deck paths are flat ribbons
unless `billboard: true`; (3) back faces are culled, so set `cullMode: 'none'`; (4) deck re-cuts paths
along longitude and latitude, which breaks lines over the poles, unless `_pathType: 'open'` (which needs flat coordinate arrays). Zoom can't go below
-2, and `flyTo` with an `offset` ends up somewhere else at that size. `ctx.globe` tells a layer
whether it can draw in space.
**Ozone**: GFS total column for live (NASA's daily maps lag 3-4 weeks), OMI for history.

**Marine life** (`server/marine.mjs`, `src/marine.ts`). Three different kinds of data, kept apart:
tag *tracks* (TOPP to March 2021, plus gulls and vultures to 2026), worldwide *sightings* by people (iNaturalist) and *reports* of pods
around the Salish Sea (Acartia). The tag layer shows animals reporting at the selected time with a
30-day trail; when no animal was reporting it draws every track. Each source is cached on its own
(`tags:topp`, `tags:deltatrack`, `tags:vultures`); `/api/tags` never waits for the last two and lists what
isn't there yet in `missing`. The gull archive unpacks to 1 GB, so it is read as a stream and only each
bird's last position of the UTC day is kept. The vulture records have a date but no time (`dateOnly`:
filed at noon UTC, and the card says so); their own archive host was answering 503, so they come from
GBIF's search, one request per bird per month (about 200, ~4 min, once per 90 days). Parsing drops tags that had come off and were
drifting, and fixes an animal could only reach faster than 15 km/h (birds 100). Nothing is drawn or
interpolated across a silence over 10 days. Tracks are cut at ±180°: `wrapLongitude` works on the
flat map, but the globe draws that step the long way round. A layer may draw under `<id>:<suffix>`
(tooltips still resolve); never reuse one deck.gl id for two layer types.

**Animal tracking sources** (checked 2026-12-22). None found offers open positions from the current month.

| Source | What | Dates | Access and terms | Status |
|---|---|---|---|---|
| TOPP (NOAA CoastWatch `gtoppAT`) | Pacific sharks, whales, seals, turtles, seabirds, fish; 1,478 tracks | 2002-06 to 2021-03 (its 2021-11 end is drifting tags) | open; free to reuse | **in use** |
| DELTATRACK (INBO) | 99 gulls from Neeltje Jans, Netherlands, hourly | 2020-05 to 2025-12 | open archive; CC0; re-published now and then | **in use** |
| Griffon vultures (GBIF `b6ce735c-…`) | 7 birds around Serbia, about every 10 min | 2020-04 to 2026-03-23, gaps | open; CC BY 4.0 | **in use** |
| IMOS / AODN (Australia) | Elephant and Weddell seals; green, olive ridley and flatback turtles. 409 animals in `aatams_sattag_qc_dm_location_data`, 222 in `…_qc_nrt_location_data` | 2018-10 to 2026-01-06 | open WFS at `geoserver-123.aodn.org.au/geoserver/imos/ows`, CSV output | **best next one**; confirm the licence first |
| Movebank | Worldwide, all kinds; some studies get new positions several times a day | varies | each study's owner sets permissions and licence; answered 429 or 401 without an account | **Alex plans to look at getting an account** (free); then pick studies one by one |
| OCEARCH | Sharks and other tagged marine animals, current | live | data-sharing page requires written permission | ask them first |
| US Animal Telemetry Network (`atn.ioos.us/erddap`) | About 400 deployments: Alaskan seals, false killer whales, a pilot whale | to 2018-11 | open ERDDAP; terms not checked | possible |
| Stanford ERDDAP `ATNSSMnetCDF` | Smoothed ATN tracks | said to run 1996 to 2026-02 | `mola.stanford.edu` did not answer | try again |
| BirdMap (GBIF) | Storks, cranes, birds of prey, northern and eastern Europe; 886,000 records | to 2022 | CC BY-**NC** 4.0 | possible while non-commercial |
| ICMBio manatees (GBIF) | American manatees, Brazil; 121,000 records | to 2022 | CC BY 4.0 | possible |
| Other GBIF tracking sets | Grey and harbour seals (France), green turtles (Spain), humpbacks (Antarctica), king eiders | 2002 to 2023 | mostly CC BY-NC 4.0 | possible |
| OBIS / OBIS-SEAMAP | Many turtle, seal and seabird projects | varies | CC BY variants | mostly averaged to 1° squares: too coarse for trails |

GBIF: search paging stops at 100,000 records and parallel requests get 429; bulk downloads need an account.

**Mission history** (`shared/missions.mjs`, `src/missions.ts`). One catalog of every probe that
orbited, flew past, landed on, drove across or hit each world (126 missions, 1959 →), with dated
periods and surface sites. The relay asks Horizons only about missions there at the requested time
(`craftList`); the Sun and Moon add fixed viewpoints (Earth, the solar observatories). Landers,
rovers and impact sites are drawn from the catalog from their landing on; "working" until last
contact. Curiosity and Perseverance are placed along their drives (`/api/traverse`, NASA MMGIS
waypoints by sol; sol → time with `SOL0`/`SOL_MS`). The panel shows every mission on one time axis;
clicking one sets the time control to its landing, closest approach, descent or first day in orbit.
Horizons coverage was checked for every window on 2026-12-14; IDs Horizons can't use as an observer
are left out (see SERVICES.md). Gotcha: an observer **on the ground** is inside the reference
ellipsoid, and Horizons then gives the sub-observer point on the far side; `parseHorizons` flips it
back. Horizons keeps rovers at their landing site, which is why drives come from MMGIS.

**Atlas cache.** Atlas skips drawing when its cache key is unchanged, so **everything it draws must be
in that key**: labels with their positions (`labelsKey`) and the night-side center (`nightCenter`).

Debugging: in dev, `window.__ws` exposes `{ map, overlay, state, atlas }`.

## Point feeds (server/feeds.mjs, src/feeds.ts)

New live sources go here instead of getting their own endpoint. The relay side of a feed is a URL and a parser;
everything else is shared: `normalizeRows()` (bad positions dropped, longitudes wrapped, blanks removed, one row per
id, impossible times dropped), caching, `/api/feed?id=&time=`, the archive (`feed:<id>`, saved when due by the
`feeds` recorder job), and the dates the app offers. The app side is colors and words passed to `feedLayer()`.
Feeds whose source can answer for any past time (`history: 'source'`) are asked instead of archived.

Two extras: `hold` keeps rows that go missing from one answer until they are that old (Sensor.Community's file is at times half
empty, or just `null`), and a parser may set `doubt: true` on a reading that can't be right (a river far above any flood, a dust
sensor reading five times its neighbors). Such rows are drawn grey and say so; they are never dropped silently.
A row can carry `ring` (an area) or `lines` (rivers, cables); `noDot` leaves out the dot in the middle.
`tests/live` loads every feed for real, and fails when a new feed has no expectation there.

**Stand-in satellites** (`GIBS_BACKUP` in shared/gibs-layers.mjs): Terra's daily images stop on 2 December 2026 and
Suomi-NPP's on 2 November. A layer uses the first satellite in its list that has the day, and says so when it isn't
the usual one.

**Following the time**: `followsTime()` in `src/time.ts` decides which layers load again when another time is picked. A raster needs `dated`,
`historyStart` or `historyLimitMs`; a deck layer with `tickMs` needs `timeAware`. Until 24 December 2026 European lightning and the magnetic
bubble kept their live picture under past dates. `npm run audit -- layers --travel 2026-12-20T12:00` checks this for every layer.

**AIS codes for "not available"** (speed 102.3, course 360, heading 511) go through `motion()` in `server/vessels.mjs`, also when old
snapshots are read. Before 24 December 2026 one ship in seven was drawn pointing north because of them.

**Clicked ship or aircraft**: `/api/ship-trail` reads the ship's last 3 days from the archive (0.3 s); `/api/flight` asks adsbdb for the
usual route, which is only drawn when the aircraft is somewhere it could be on it (`fits()`).

**Refresh times** over 24.8 days wrap in browser timers and fire nonstop. `main.ts` caps them at a day, a test checks them, and the
audit reports any layer that asks for the same thing more than four times.

**`npm run audit`** switches on every layer (or world) in a real browser and reports errors, failed requests and
missing data; add `-- layers --time 2026-12-20T12:00` for a past date, `--travel <time>` to check that everything follows the clock there and
back, `--phone` for a phone-sized screen. Run it after changing anything shared.

## Decisions

- **deck.gl + MapLibre, not Google Maps** — Google only does Web Mercator + its 3D globe, needs billing.
  MapLibre gives globe/flat; the Atlas view gives any d3 projection.
- **MapLibre pinned to v5.** v6 changed internals deck's `MapboxOverlay` reads (`map.transform`); the
  app rendered nothing. Revisit when deck.gl supports v6.
- **Relay instead of browser-only.** Needed for: no-CORS sources (GVP, NSIDC, ITS_LIVE), sources that
  ban over-fetchers (CelesTrak, OpenSky budget), the AIS socket, and GRIB decoding.
- **Hand-written GRIB2 decoder** instead of a native dependency. Only what GFS 1° uses. Tested
  against a real file (`tests/fixtures/`), including trade-wind/westerly direction as a sanity check.
- **Other worlds re-tile USGS lon/lat maps in the browser** (`usgs://` protocol): fetch the tile's
  lon/lat box at 2× height and stretch rows into mercator spacing. MapLibre's `addProjection` only
  takes pre-tiled CRSs, so it can't do this.

## Bugs we hit (and the tests that guard them)

- **Past space weather showed today's.** Any time in the last 6 days got the live file, so labels and the magnetic
  bubble used the current solar wind. Past times now always come from the archive (after loading the live file into it).
- **"Error" instead of ships.** The ship route passed the feed's own `error` along, and the app treats any `error` as a
  failed request, hiding thousands of known ships during an outage. Ships also vanished on every relay restart; the
  last 2 hours now come back from the archive.

| Symptom | Cause | Fix | Guard |
| --- | --- | --- | --- |
| Map blank, deck errors on `transform.height` | MapLibre 6 + deck 9.4 | Pin MapLibre 5 | — (package.json) |
| Relay "ECONNREFUSED" | Preview tool sets `PORT`; relay used it | Relay reads `RELAY_PORT` | — |
| Wind particles froze forever | Particle past a pole kept lat > 90 → MapLibre threw inside rAF loop, loop died | Respawn waits a frame; loop catches and logs once | `wind-particles.test.ts` |
| Wind trails wiped every second in Atlas | Satellite tick redraws Atlas, which cleared trails | Only clear on real view changes | — |
| Production build failed | satellite.js WASM worker uses top-level await | `worker.format: 'es'` | `npm run check` |
| App crashed on load (TDZ) | `layers.ts` ↔ `earth-extra.ts` import cycle | Helpers in `util.ts` | `registry.test.ts` |
| Overlays flickering (z-fighting) | **Three causes**, see below | `src/depth.ts`, day/night as image | `depth.test.ts`, `registry.test.ts` |
| Night shading wrong: straight terminator, sunken patches | Hemisphere polygon → huge flat triangles cut through the sphere | Night is a sun-elevation image (`field`) | No `SolidPolygonLayer`/`PolygonLayer` allowed (test) |
| Aircraft dead after a few hours | 2-min refresh > OpenSky's 100 calls/day | 15 min anonymous / 90 s keyed, 429 back-off | `relay.test.mjs` |
| CelesTrak re-downloads on every save | Memory-only cache + `node --watch` restarts | Disk copy in `.cache/` | `relay.test.mjs` |
| Stray `Desktop/World%20Status/` folder | Cache path built from an undecoded file URL | `fileURLToPath` | `relay.test.mjs` |
| Bad input answered 502 | All errors mapped to 502 | `BadRequest` → 400 | `relay.test.mjs` |
| Almost every ship "unknown" | Identity messages that arrived before a ship's first position were dropped; class B static reports (type 24) weren't subscribed; identities lived only in memory, lost on every relay restart | `server/vessels.mjs`: identity table per MMSI from types 5, 19 and 24, saved in the store every 5 min; flag from the MMSI (`shared/mid.json`); click a ship → `/api/vessel` adds Global Fishing Watch identity (IMO, flag, class, years active) | `vessels.test.mjs`, `ais.test.mjs` |
| Ships only near some coasts (none around India/Hormuz) | aisstream is terrestrial (shore receivers, ~40-60 nm), and has few receivers there | Added a worldwide weekly vessel-traffic layer from Global Fishing Watch (satellite AIS, ~4 days delayed); live open-ocean positions need a paid satellite-AIS feed | `gfw.test.mjs` |
| Ships never appeared even with a valid key | aisstream accepted TLS but never finished the WebSocket handshake; with no timeout the socket hung and never retried | 30 s handshake timeout, backoff, silence watchdog; layer shows "connecting"/"feed down" | `ais.test.mjs` |
| Re-downloading the same data after restarts; history limited to what upstreams keep | No persistence | SQLite archive + persistent kv cache | `store.test.mjs`, `archive.test.mjs` |
| Spacecraft tracks stopped short of ±180° | A lone point after the crossing was dropped | Add a point at ±180° on both sides | `context.test.ts` |
| Atlas night shading ignored the selected time | Both the shading and its cache key used the current time | `nightCenter(state.time)` is drawn and used in the key | `atlas.test.ts` |
| Moving labels could stay put in Atlas | The cache key only had the label count and first name | `labelsKey` includes positions | `atlas.test.ts` |
| Spacecraft shown for the wrong time, or never refreshed after going live | Late replies weren't dropped; the refresh timer only started when a world was opened | `craftToken` and `startCraft` | Checked by hand with simulated replies (2026-11-30); no automated test |
| Legends for blank layers | Legend ignored "unavailable" notes | Filter by note | — |

### Z-fighting, in detail

deck.gl draws into MapLibre's WebGL context and shares its depth buffer. Measured with a harness that
rotates 0.02° and counts sharply-changed pixels (real motion that small changes almost nothing):

1. **Overlay vs overlay.** deck's MapLibre bridge gives every layer `depthWriteEnabled + less-equal`,
   so coplanar surface layers fight. → Surface layers don't write depth; they stack in draw order.
2. **Overlay vs globe (float precision).** MapLibre and deck compute surface depth in 32-bit floats
   along different paths; deck's own polygon offset is reset by the bridge (`depthBias: 0`).
   → GPU depth bias (`-128` units, `-4` slope). Units scale with depth-buffer resolution, slope with
   grazing angle, so it adapts. Tilted view: ~28k → ~1.3k changing pixels, same as no depth test,
   and the far side stays hidden (checked over the empty Pacific with Africa behind it).
3. **Shape on a curved surface.** Screen-sized circles in deck's default (flat) mode offset corners
   along the globe's 3D axes, slicing into the sphere. → `billboard: true` (pins depth to the surface,
   hides far side with a ray test). Quakes over Japan: 136,514 → 941.
4. **Zoomed in, looking down** (zoom 5 to 11.7, tilt under 20°, Globe only). The two depths differ by far
   more than any bias (even -32768 changed nothing): over New York at zoom 11, 109 of 579 dot pixels were
   drawn, and up to 40% of plane icons were missing. → `onlyNearSide()` works out from zoom, tilt and window
   size when no far side can be on screen; then surface layers skip the depth test. Found 24 Dec 2026.

Satellites keep normal depth (they're at altitude). Don't remove any of this without re-measuring.

## Known gaps / ideas

- Aircraft/ships/aurora history only exists from when the relay started recording, and only while it runs.
  A machine that's always on (or a small server) would give continuous history.
- No air-temperature *anomaly map* (no free source found); global anomaly is a card.
- Satellite history only ~2 weeks (current TLEs). Space-Track has historical elements (account needed).
- Wind trails are cleared and paused while the view moves, then start again. Keeping them fixed to the
  globe is roadmap item 6.3.
- 3D terrain: deck points stay at sea level and can hide behind mountains.
- `main.ts` is large and DOM-bound; most logic worth testing has been pulled into small modules.
  A browser smoke test (Playwright) would cover the rest.
- CARTO basemap: move to a free API key before they enforce it (see SERVICES.md).
- GIBS answers HTTP 500 (not 404) for some tiles with no data (e.g. aerosol over the poles or
  at night), so MapLibre logs `AJAXError (500)` in the console. Harmless; tiles just stay empty.

## Jupiter

`python -I scripts/gen-jupiter.py <download folder>` rebuilds `public/jupiter/*.jpg` (5 MB) and `src/jupiter.gen.ts`. Run it
when Hubble publishes a new year (add a line to `OPAL`). Everything is baked to System III longitude, east positive,
180°W at the left edge, planetocentric latitude. The sources disagree, so check a new one before trusting it:
- **Hubble OPAL** starts at 0°E and uses planetographic latitude (Red Spot at 22.4°S instead of 19.8°S).
- **USGS's Cassini map is labelled 180° off.** With their longitudes the Red Spot is on the wrong side of the planet
  for its date; shifted, it matches its known position within 2°, as all the Hubble maps do. That's why we don't use their tiles.
- **Horizons** gives latitudes square to the surface; `parseHorizons` converts them for flattened planets.
- **H₃⁺ grid**: columns run 360°W → 0°W. Checked by the paper's hot arc landing on hot cells (a test keeps it so).
- The probe's longitudes are west; its latitude is planetocentric. Galileo's impact point is read off Horizons' trajectory.
- One rotation per year; 2022 uses the second because the first has a 21% gap.
- Pictures become tiles through `planetimg://<key>/z/x/y` (`imageTile`), which works for any whole-planet image.

**What only Jupiter has** (`src/jupiter-extras.ts`; `python -I scripts/gen-jupiter-extras.py <download folder>` rebuilds `src/jupiter-extras.gen.ts`):
winds, Voyager warmth by latitude, auroras, the moons' auroral spots, polar cyclones, and the magnetic bubble.
- NMSU's wind table runs down printed columns, so its rows are out of order: sort by latitude.
- Mura's cyclone table and Moirano's moon tracks both count longitude **west**. Cyclones: the numbers grow and they are known to drift
  west. Tracks: measured points in the same record (x, y, z) land on them only that way. Excel swapped day and month in some cyclone dates.
- The aurora ring is traced through JRM33 from 17 radii out. That number is a fit, not where the light really comes from (nearer 30): it is
  what puts the southern ring within 1° of the reference oval in Zenodo 20852079 (whose `lattable4.txt` is south, colatitude by west longitude).
- The bubble's edge follows 1,217 crossings; the usual nose (64.5 radii) agrees with Joy et al. 2002 (63 and 92). The shock's distance is an estimate,
  because Juno never got far enough toward the sun to pin it down. MapLibre can't zoom out past -2, so `sideTurn` looks from behind to fit it in.

## Saturn, Uranus and Neptune

`python -I scripts/gen-outer.py <download folder>` rebuilds `public/{saturn,uranus,neptune}/*.jpg` (1.3 MB) and `src/outer.gen.ts`.
Same map frame as Jupiter. Each planet is a `World` (`giants.ts`; `Giant` if its whole field is known): add a measurement to its `measures` and the panel, legend,
hover and all three views pick it up. Checked, so keep it so:
- **Hubble maps**: the scallops at the edge of the lit side sit at Horizons' longitudes for Hubble's viewpoint, on all three.
- **Uranus's field** (Q3) is published with the poles swapped relative to IAU north: latitude and longitude both change
  sign, then +226°. **Neptune's** (O8) longitude is shifted by 92.3°. Tests compare both with what Voyager 2's
  magnetometer read at closest approach (within 7%).
- **Uranus's field turns against the maps.** Map longitudes count a 17.24 h day; the real one is 17.247864 h (Lamy et al.
  2025, from Hubble's auroras), so the field moves 0.2285° east a day. `fieldTurn` in `src/uranus.ts` gives the angle,
  `Giant.turn` applies it to lines, poles and the strength map (`Measure.turns`), in whole degrees. Off by up to 4.3° in 2026.
- **Uranus's auroras** (`src/uranus.ts`): rings are footprints of Q3 lines reaching 5, 8 and 20 radii; Lamy et al. 2017 used the
  AH5 model for theirs. Their table's "2014-11-14" is 24 Nov, and their latitudes have the opposite sign to IAU's. Hubble's
  spots wound back to 1986 land by Voyager's pole, which checks our signs, but the spin was itself worked out from Hubble's auroras.
- **Uranus's bubble**: 17.3 radii at the flyby, yearly averages 1985–2024 from Zenodo 13838225, 22.2 otherwise. The shock's
  curve is Saturn's, and its distance keeps the flyby's ratio to the edge.
- **Neptune has two spins.** Map longitudes (Horizons, Hubble) follow the clouds: W = 249.978 + 541.1397757 d (IAU 2015). The
  magnetic field takes 16.108 ± 0.006 h, so it slips 4.76° west a day, give or take 0.2°, and its direction is lost in about
  a year. `src/neptune.ts` places it from the nearer of two dates: the 1989 flyby, and JWST's aurora of 2023-06-22 (Melin et al.
  2025). That paper counts longitudes the older way, W = 253.18 + 536.3128492 d (IAU 2009, `pck00010`), 337.6° less than the
  maps' that afternoon; checked with the observation times in MAST. It finds the field model fits without a shift, which it says
  may be luck, so we allow 40°. The box is typed from the paper; its GitHub data is GPL-3.0, so none of it is shipped.
- **Neptune's auroral rings** start at lines reaching 6 radii. Shorter ones around the north pole don't close into a ring.
- **Neptune's clouds** come from the drawing commands of a figure in Chavez et al. 2023 (arXiv source), as no table is published.
- **Neptune's heat pictures**: Zenodo 6391124 has no ethane pictures before 2009. Rows run south to north. Each year has its own scale.
- **Neptune 2021** has no date in its file; 2021-09-07 is from the MAST archive.
- **Brown et al. 2020**: the PDF's table text is shifted by one line. Rows were realigned and checked against the paper's prose.
- **Voyager infrared (IRIS)**, "Temperature by latitude": VAX floats, 1576, 1760 or 4736 bytes a record. We average 300-400 cm⁻¹
  because it hardly changes with viewing angle (230-300 cm⁻¹ shifts by 1-3 K). Uranus's latitudes are upside down (its sunlit
  pole is +82°; IAU says south). Bands with under 10 spectra or over 0.6 K uncertainty are left blank. The result shows the
  published patterns (a test checks) and agrees with the radio profiles within 3 K near where those were taken.
- **Moons and sun** (`/api/moons`, `src/orbits.ts`): Horizons quantities 14, 15 and 20 seen from each moon, in 6-hour stretches kept in
  the store. The sun's latitude in quantity 15 is the slope of the ground beneath it (31.8° at Saturn's 2017 solstice, whose tilt is 26.7°),
  so `parseHorizons` turns it into the sun's angle above the equator, and `sunlight` works out who sees it on flattened ground.
  Until 24 Dec 2026 it was taken as is, which put Saturn's night up to 5° off; those stored stretches (`moons:`) are no longer read (`moons2:`). Orbits are circles through the moon in its plane, so not for Nereid.
- **What only one planet has** goes in `Giant.extras` (`Extra` in `giants.ts`): a switch, a note, a legend and a `draw` that returns
  lines on the clouds, lines in space, labels or a `Fog`. The panel, all three views and saved settings (`extras`) pick it up.
- **Saturn's extras** (`python -I scripts/gen-saturn.py <download folder> [folder with cdflib]` rebuilds `src/saturn.gen.ts`):
  - Bubble: the flare (0.578) is our fit to the middle distance in each 15° of angle, treated as round. Published models flare more;
    Kanani 2010's coefficients couldn't be checked (the publisher blocks scripts). The shock's eccentricity (0.84) is Went 2011's.
    A day with crossings uses that day's median, scaled along those curves to the point facing the sun.
  - Gas: density comes by field line (L) and latitude, so a place at distance r is on L = r / cos²(latitude). Inside 2.4 radii it is a
    model's guess, so it's left out.
  - Auroras: circle radii (15.2° and 16.1°) are Carbary 2012's as quoted in search results, and the offsets (1.5° and 2.5°, toward
    03:00 local time) are the middles of the ranges in its abstract. The full paper wasn't readable from here.
  - Lightning: the big files are read only at their first and last lines. Storm latitudes follow Imai 2026; no longitudes in the data.
- `horizonsTrack` asks once more after a 503: Horizons turns requests away for a moment when it's busy.
- Marks in space need `FAR_MARK`: otherwise labels shrink with distance until unreadable.
- USGS's Uranus and Neptune maps are simulated and its Saturn map is a hand-made composite, so we don't use them.
- `planetImages` must hold pictures in main memory (`addPlanetImage`). Cutting tiles from an `ImageBitmap` reads
  back from the GPU 256 times a tile and froze the page for seconds.
- Saved settings: `measures`, `measureOpacity`, `fieldLines` replace `jupMeasure`, `jupOpacity`, `jupLines`, which are still read.

## Mars

`python scripts/fetch-mars.py <folder>` (reads 400 MB out of a 73 GB archive), then `python scripts/gen-mars.py <folder>` (about 4 minutes,
mostly tracing field loops) rebuild `src/mars.gen.ts` and `public/mars/{maps,weather}.bin` (2.4 MB). Both need `numpy` and `pyfive`.
The app fetches the `.bin` files and Curiosity's weather when Mars is first opened (`World.load`, `World.ready`).
- **Pictures that change with time**: a `Measure` with `frame(t)` gets that number in `value`; `followMeasure` in `main.ts` repaints when it
  changes. Only the latest picture is kept.
- **Calendar** (`marsTime`): Allison & McEwen 2000. Tests compare it with the seasons in the dust archive, two landings, and
  the sun's longitude from Horizons.
- **OpenMARS clock**: the model's sun keeps an even clock with no equation of time, so its hours are used as hours by the true sun.
- **OpenMARS licenses**: Mars years 28-35 are CC BY 4.0. The older set (24-27) is NC-ND, so it isn't used.
- **Temperature, pressure and frost** are one year (Mars year 32, 2013-15) in 24 seasons. Pressures over 1,275 Pa (deep Hellas) are cut off.
- **Dust**: the "usual" dust leaves out Mars years 28 and 34, which had the planet-wide storms.
- **Field**: degree 110 model at the ground, checked with InSight's site (107 nT here; it measured about 2,000, as small patches can't be seen from orbit).
- **Viking tables** end with rows that aren't entry data (guesses down to the ground, then parachute readings in other columns). We stop at them.
- **Quakes**: 17 are typed from Drilleau et al. 2022 (PMC9788261). S1222a and S1000a are worked out from published distance and
  direction from InSight; the same sum gives the published place of S0173a.
- **Solar wind boundary**: bow shock numbers (Vignes et al. 2000) were confirmed in a 2022 review. The inner boundary's (0.78, 0.90, 0.96) were
  typed from memory, as the paper couldn't be opened; they give 1.29 and 1.47 radii, in line with published 1.2-1.3. Check them if you get the paper.

## Venus

`python scripts/fetch-venus.py <folder>` (about 5 GB passes through, 0.5 GB is kept; needs `numpy`, `scipy`, `pyfive`), then
`python scripts/gen-venus.py <folder> [ground|clouds]` (also `pillow`) rebuild `src/venus.gen.ts` and `public/venus/`.
- **Cloud pictures** are fetched one at a time: a `Measure` with `picture` says whether a `frame` is here and how to get it. The old picture
  stays up while the next loads.
- **Which pictures**: one ultraviolet picture per Akatsuki orbit (about 11 days), on the day with the most cloud winds, which means a good sunlit view, and
  the infrared one nearest in time. Views under 12% (ultraviolet) or 20% (infrared) of the planet are left out, so there are gaps.
- **Picture values**: ultraviolet is evened out with Minnaert's law fitted to each picture, then stretched, so brightness can't be compared
  between dates. Infrared has one correction for the slanted view, the middle of all pictures' fits. Gray under 12 means not seen.
- **JAXA's server doesn't serve parts of files**, so whole ones (14 MB each) are read. Use the `l3b`/`l3d` files; `l3bx`/`l3dx` only hold checks.
- **Sun** (`venusSun`): computed, no Horizons requests; tests hold it to 0.05°. Venus has no moons, so `World.sunTrack` stands in for `/api/moons`.
- **Time of day runs backward**: the sun moves east over Venus, so places to the east are earlier in the day. The wind file's own longitudes agree.
- **Ground air**: pressure by height is fitted to three Pioneer probes, placed by the height map; temperature by pressure is Vega 2's, the only thermometer that
  worked to the ground. The Pioneer tables below 13 km are estimates and run up to 10 °C cooler. The north probe's heights look measured from the
  planet's average, not its landing site, so it isn't used in the fit.
- **Recent eruptions**: Sif and Niobe are placed by the masks in the paper's data (Zenodo 10875314). Maat's vent and Idunn are at the volcano's center.
  Hot spots in Ganis Chasma (2008-09) are left out: no page we could open gives their coordinates.
- **Volcano catalog**: version 1 (2022, doi 10.7936/77ps-1s85). Version 2 (2023, doi 10.7936/8xy0-x885) exists, also about 85,000 features;
  its files need fetching by hand from WashU's site.
- **Rare page error from the map library's loader** (`maplibre-gl.js`, `at Generator.next`): a USGS photo tile whose request failed. `usgsTile` now asks once more.
- **Solar wind boundary**: the shock's focus and shape are from Garnier et al. 2026 and its size from Zhang et al. 2007 (read in search results and
  that preprint, not the original). The inner edge, 1.1 radii, is read off the middle of a plot in the preprint; behind the planet it is just a tube.

## Mercury

`python scripts/fetch-mercury.py <folder>` (about 140 MB), then `python scripts/gen-mercury.py <folder>` (needs `numpy`, `pyfive`; the temperature model runs on
several cores) rebuild `src/mercury.gen.ts` and `public/mercury/`.
- **Sun overhead** (`mercurySky`): Kepler's ellipse and the IAU spin, no Horizons requests; tests hold it to 0.1°. Horizons counts Mercury's longitudes west.
- **Temperature is a model**, because no global map can be downloaded: heat flowing through soil like the Moon's (Hayne et al. 2017) under sunlight on the real
  orbit. Smooth ground, one brightness everywhere, no hills. The script also runs it for the Moon and prints the difference from Diviner: within 7 °C at noon and
  at night, from the equator to 85°. It gives 700 K and 570 K at noon on the hot and mild longitudes, like published models. The spin is locked 3:2, so light repeats every two Mercury years; only 88 days and one hemisphere are stored.
- **Ice**: share of 500 m squares whose average stays below 110 K, from a 2026 Zenodo deposit that has not been peer reviewed. Its average is an upper bound, so
  the map leans low. The script checks the map's orientation against named craters.
- **Magnetic field**: one magnet of 190 nT, 479 km north of the center (Anderson et al. 2012). No crustal patches, no solar wind currents. **Bubble**: Winslow et
  al. 2013 (nose at 1.45 radii, shock at 1.96, eccentricity 1.02; focus 0.5 radii as quoted by Schmid et al. 2021), scaled by distance from the sun.
- **Gravity** stops at degree 50. **Rock makeup** is weight against silicon, blank where not seen (sulfur needs strong flares).
- **Volcanoes**: only the 56 deposits Zenodo 8200052 outlines. **Hollows** are gathered by square degree.
- **Sodium**: middle values per 15° of orbit; as a share of the most, because the units in the file aren't stated.
- **BepiColombo** arrived 21 November 2026. Horizons -121 is MPO; it has nothing for Mio yet.
- **Basins** (`gen-mercury-basins.py`): Orgel et al. 2020, without the 14 its authors only suggest. Drawn as circles; real rims are uneven.
- Left out: smooth lava plains. The outlines we found (Zenodo 5155070) lack the largest ones, in the far north and Caloris.

## Moons, dwarf planets and asteroids

`python -I scripts/gen-small.py <folder>` rebuilds `src/small.gen.ts`, `public/small/` and `public/names/`; its header lists every file it needs.
`src/small.ts` holds the worlds. `withHeight()` adds the same height map to Mercury, Mars and the Moon (`--planet-heights`).
- **Frames**: all maps are baked with 0° in the middle, east positive. Files that start at 0° E are rolled. The script checks heights and place
  names against known landmarks, because a map turned by 180° looks perfectly fine otherwise.
- **Sunlight** comes from the IAU spin (pck00011) and mean orbits, so no Horizons request is needed.
- **Heights** are averages over cells, so peaks and pits come out smaller than published extremes. Titan's is very smooth: few places were measured.
- **Close-up photos on Mars** (`CLOSEUPS` in `src/planets.ts`) are NASA's rover-map tiles, rows counted from the south, only over the Viking color map.
  `aboveBase()` keeps them under measurements and night shading.
- **Ingenuity's flights** (`scripts/gen-ingenuity.py`): NASA's path file has flights 12 and 13 swapped, and its distances run high; the script
  swaps them back and uses the flight log's distances.
- **Tide gauges** answer one at a time (about 240 requests); their reference heights are kept for 30 days.
- **Shadows of the moons** (`src/shadows.ts`) come from the Horizons positions; checked against published times for 8 December 2026. The app shows them
  when they happen; from Earth they are seen later, by the time light takes (41 minutes then).
- **Europa's temperature** is calculated (`dayTemps`) from one average albedo, thermal inertia and emissivity (Lange et al. 2026, arXiv:2604.14374).
  Ganymede and Callisto were left out: published inertias run from under 50 to 1,900 depending on wavelength. Saturn's moons need the table in Howett et al. 2010.
- **Titan's temperature** is a curve through published values by latitude. **Ganymede's polar caps** come from a model of one Juno flyby.
- Left out: Io's sulfur dioxide map (covers 22%, direction unclear) and Enceladus's jets (no list to download).
- A source that fails is asked again after 20 s, then 40 s, up to 10 min (`retryIn` in `main.ts`).

## The Moon

`python scripts/fetch-moon.py <folder>` (about 4.5 GB passes through, a few minutes; needs `numpy`), then
`python scripts/gen-moon.py <folder>` (also `pypdf`, under a minute) rebuild `src/moon.gen.ts` and `public/moon/`.
- **Sun and Earth overhead** (`moonSky`): the largest terms from Meeus, no Horizons requests; tests hold them to 0.1°. `World.sunTrack` as for Venus.
- **Temperature**: Diviner's averages by local hour, 1° and one hour, blended between hours. No seasons and no eclipses. Time of day runs the usual way
  (later to the east), the opposite of Venus.
- **Ice**: Diviner's computed depth at which ice would last a billion years. We show the share of 240 m triangles where that is 1 m or less, on
  4 km squares. The data is a square of about 300 km each way from the pole, so its corners reach 76° and its sides only 80°.
- **Poles in Globe view**: map tiles stop at 85° and MapLibre stretches their last row to the pole. For colored measurements, on every world, `capMesh`
  draws the last 5° apart. The base photos are still stretched there. Its triangles run counterclockwise from outside, so the far
  pole's are left out.
- **Magnetic field**: from the spherical harmonic model at the average radius, not at the real height of the ground.
- **Gravity**: GRAIL to degree 180, without the average and the flattening. **Crust**: one of the several models Kim et al. say fit (38.5 km average).
- **Metals**: Lunar Prospector 2° squares, smoothed with their neighbors because single squares are noisy (iron oxide over 25% in 62 of 11,306).
- **Moonquakes**: A and M in the catalog are counted as deep, C as impacts, H as shallow; the rest is "not sorted". Depths the catalog marks as assumed are left out,
  and so is the one shallow moonquake without a place.
- **Impact flashes**: read from NASA's PDF. 23 have no place in it and one may be a satellite; both are left out. The list stops in November 2020. ESA's
  NELIOTA (192 flashes, 2017 to 2023) could extend it: its site didn't answer.
- **New craters**: 21 from one 2026 study, not all that LRO has found.
- **Wake and Earth's magnetic tail**: a sketch. "Inside the tail" means within 22° of full Moon, "near the edge" within 34°, from the tail's usual width.
- **LADEE's air**: averages 40 to 80 km up; hours with under 200 readings are left out.

## Data dates

- Every layer needs a `DATES` entry in `src/coverage.ts` (a test checks). New daily GIBS layers go in
  `shared/gibs-layers.mjs` and use `gibsDaily(id, ext)`.
- GIBS answers 404 for a day it doesn't have, so a lagging product used to look like an empty layer (Terra
  stopped on 2 Dec 2026). `/api/coverage` reads each product's `DescribeDomains` list (hourly, kept in the store).
- Live = newest day before today; a chosen time = that day or nothing, never a silent substitute.
- Archive ranges are widened by how far each lookup reaches (`ARCHIVE_REACH`). Change one, change the other.
- The clock moves in whole hours: `nearestTime` only returns hours that a range really covers.
