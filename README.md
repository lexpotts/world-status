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

## Dates: what's available and how old it is

Sources don't all reach today. **Data dates** (under the time controls) shows a timeline for every layer
that is on: click a bar to go to that time. A layer whose data isn't from the selected time says so, with a
button to its nearest date. Live shows each satellite layer's newest complete day; a past date shows exactly
that day or nothing.

## Keeping it recording

Ships, aircraft and most live feeds have history only while the relay runs. In a terminal of its own, run
`npm run always`: it starts the relay and the phone copy and restarts either if it stops. Keep the window open.
If something else already runs them, it waits and takes over. Nothing is recorded while the computer sleeps.

## On your phone (same Wi-Fi)

With the relay running (`npm run relay`), run `npm run web:lan` and open `http://<this computer's IP>:4173`.
It serves a built copy, so run it again after changing code. There is no password: anyone on the network
can view it. The management page and its actions stay on this computer (`scripts/local-admin.mjs`), and the
relay itself is not exposed. Don't forward this port to the internet.

## Claude launcher configs

`.claude/launch.json` defines `world-status` (relay + web), `web-only`, `relay-only`
(port 8787), and `production-preview` (build, then serve on port 4173).

## Optional keys (`.env`)

Copy `.env.example` to `.env`. Everything works without keys except ships.

| Variable | What it unlocks |
| --- | --- |
| `AISSTREAM_KEY` | Ships layer. Free key at https://aisstream.io |
| `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET` | Aircraft refresh every 90 s instead of every 15 min (daily credit budget) |
| `FIRMS_MAP_KEY` | Fire history older than 7 days |

## Data sources and history

Use the **Time (UTC)** control to look at a past moment (« ‹ › » step by a day or
3 hours, the slider picks the hour; **Live** returns to now). Every layer loads for that
moment where its source has history:

| Layer | Source | History |
| --- | --- | --- |
| Aircraft | OpenSky Network | relay archive: hourly while it runs, kept 7 days |
| Type, owner and usual route of a clicked aircraft | adsbdb.com | not stored |
| Ships | aisstream.io | relay archive: every 30 min while AIS is connected, kept 7 days |
| Satellites, orbit trails, past/next path of a selected satellite | CelesTrak TLEs, propagated with satellite.js | last ~2 weeks (computed) |
| Aurora forecast | NOAA SWPC OVATION | relay archive, recorded while it runs |
| Space weather card (Kp, solar wind, X-ray flares, storm scales) | NOAA SWPC | 7 days (solar wind 1 day) |
| Active fires | NASA FIRMS (VIIRS) | that UTC day; 7 days free, older with `FIRMS_MAP_KEY` |
| Earthquakes | USGS FDSN | 7 days before the selected time, any year |
| Military aircraft | adsb.lol | relay archive: every 30 min, kept 90 days |
| Trains (US, Canada, Finland) | Amtraker, Digitraffic | relay archive: every 30 min, kept 30 days |
| Weather stations | NOAA Aviation Weather Center | relay archive: every 3 h, kept 60 days |
| Weather balloons | SondeHub | relay archive: hourly, kept 60 days |
| Ocean buoys, floats & ships | NOAA OSMC | relay archive: every 6 h, kept 90 days |
| Flight hazard warnings (outside the US) | NOAA Aviation Weather Center | relay archive: hourly, kept 90 days |
| Storm & flood warnings (US) | US National Weather Service | relay archive: hourly, kept 60 days |
| River levels & floods (US) | NOAA National Water Prediction Service | relay archive: every 6 h, kept 60 days |
| Air quality sensors (PM2.5) | Sensor.Community | relay archive: every 6 h, kept 30 days |
| Disaster alerts (worldwide) | GDACS | any date, best from about 2015 |
| Fireballs | NASA/JPL CNEOS | since 1988 |
| Rocket launches | Launch Library 2 | any date since 1957, and 30 days ahead |
| Natural events | NASA EONET | events active in the 30 days before, any year |
| Volcanoes (erupting / past year / Holocene) | Smithsonian GVP | eruption status since 1960 |
| Lava & volcanic heat | FIRMS hotspots within 20 km of a volcano | as fires |
| Volcanic SO₂ | NASA GIBS (OMI) | daily since 2005 |
| Wind particles, wind speed field, 2 m air temperature | NOAA GFS 1° via NOMADS (GRIB2 decoded in the relay) | ~10 days |
| Land surface temperature, AIRS air temperature, MERRA-2 monthly temperature | NASA GIBS | daily since 2000/2002; monthly since 1980 |
| Global temperature anomaly card | NOAA NCEI Climate at a Glance | monthly since 1850 |
| Sea surface temperature + anomaly, sea ice concentration, snow | NASA GIBS | daily |
| Sea ice extent card (vs 1981–2010 median, record lows) | NSIDC Sea Ice Index | daily since 1978 |
| Glacier & ice sheet flow speed | NASA MEaSUREs ITS_LIVE (proxied) | fixed mosaic |
| Radar | RainViewer | last 2 hours |
| US rain radar | Iowa State University (US National Weather Service) | every 5 minutes since 1995 |
| Wave height at buoys | NOAA NDBC | recorded here every 3 hours, 90 days |
| Tides & coastal flooding | NOAA Tides & Currents | recorded here every 3 hours, 90 days |
| Flight restrictions (US) | FAA | recorded here every 6 hours, 365 days |
| Radio stations | Radio Browser | the current list only |
| Background radiation | BfS (Germany), STUK / FMI (Finland) | recorded here every 6 hours, 365 days |
| Tsunamis and deadly earthquakes through history | NOAA NCEI | about 2000 BCE to now |
| Volcano alerts (US) | USGS | recorded here, a year |
| Asteroids passing close | NASA/JPL CNEOS | any date since 1900 |
| Tsunami bulletins | tsunami.gov | recorded here, a year |
| Lightning (Europe, Africa, Atlantic) | EUMETSAT MTG Lightning Imager | since 30 May 2025 |
| Lightning (Americas, Pacific) | NOAA nowCOAST | last 4 hours |
| Tagged animals (sharks, whales, seals, turtles, seabirds, fish) | TOPP / Stanford via NOAA CoastWatch | June 2002 – 3 Mar 2021 (not live) |
| Tagged animals: herring and lesser black-backed gulls | INBO DELTATRACK (CC0) | 2020 – Dec 2025 (not live) |
| Tagged animals: griffon vultures | Fund for Wild Flora and Fauna via GBIF (CC BY 4.0) | Apr 2020 – Mar 2026, with gaps (not live) |
| Whale & dolphin sightings, shark sightings | iNaturalist | any date, 14-day window |
| Whale pods (US Pacific Northwest) | Acartia (Orca Network, Orcasound, Conserve.io) | recorded by the relay from 12 Dec 2026 |
| Magnetic field lines, poles, magnetic equator | IGRF-14 | 1900–2030 |
| Magnetic bubble & solar wind | NOAA SWPC solar wind + Shue/Jelínek models | last days from NOAA, then the relay archive |
| Ozone layer (live) | NOAA GFS | ~10 days, then the relay archive (60 days) |
| Ozone layer (satellite) | NASA OMI via GIBS | since Oct 2004, ~1 month behind |
| Geostationary IR / GOES GeoColor | NASA GIBS (GOES-East/West, Himawari) | 10-minute frames, ~3 months |
| True color (Terra, Aqua, VIIRS), Blue Marble, night lights | NASA GIBS | daily since 2000 / fixed |
| Sentinel-2 cloudless | EOX (CC BY-NC-SA 4.0) | fixed 2023 mosaic |
| Elevation & bathymetry (shaded), 3D terrain | AWS Terrain Tiles | fixed |
| Magnetic anomaly | NOAA NCEI EMAG2v3 | fixed |
| Gravity anomaly (free-air) | Sandwell & Smith, Scripps | fixed |
| Vegetation greenness, soil moisture, vegetation loss, daily night lights | NASA GIBS (VIIRS, SMAP, OPERA) | daily since Sep 2025 / Mar 2015 / Jan 2023 / Jan 2018 |
| Flood water, ocean plankton, sea surface salinity | NASA GIBS (VIIRS, SMAP) | daily since Jun 2025 / Dec 2017 / May 2015 |
| Population density, croplands, pastures | CIESIN and SEDAC, via NASA GIBS | fixed: 2020 / 2000 / 2000 |
| Drought (US) | US Drought Monitor | this week's map |
| Undersea internet cables | TeleGeography (CC BY-NC-SA 3.0) | the current list |
| Major rivers; disputed areas | Natural Earth | fixed |
| Power plants of 10 MW or more | WRI Global Power Plant Database (CC BY 4.0) | fixed: June 2021 |
| Air quality (aerosols, smoke index, CO) | NASA GIBS | daily |
| Day / night | computed | any time |

### Other worlds

Pick a **World** at the top of the panel: the Sun, Mercury, Venus, the Moon, Mars, Phobos,
Deimos, Jupiter, Saturn, Uranus, Neptune, Ceres, Vesta, Io, Europa, Ganymede, Callisto, Titan, Enceladus, Mimas, Tethys,
Dione, Rhea, Iapetus, Phoebe, Triton, Pluto and Charon. Each has the mission mosaics USGS
Astrogeology publishes (e.g. Mars: Viking color, MOLA elevation, THEMIS day/night
infrared) plus landing sites and landmarks. Globe and Flat views re-tile the USGS
lon/lat maps into web mercator in the browser; Atlas view reprojects a whole-body
image (cached by the relay in `.cache/`) into any projection.

Every solid world has its official **place names** (8,600 in all, more as you zoom in): type one into "Find a place" to go
there, or point at it to see what it is named after.

**Jupiter** has no surface, so it shows dated cloud maps: one a year from Hubble since 2015, and Cassini's from
December 2000. "Closest to the selected time" picks one for you; the panel says which, and how far off it is. Over
the clouds you can color:
- **Magnetic field strength** (Juno, JRM33 model), and turn on the field lines, to scale in Globe view.
- **Heat below the clouds** (Juno microwave brightness, by latitude, 60°S to 60°N).
- **Upper atmosphere temperature** (one night in January 2017, from the Keck telescope on Earth; two thirds is blank).
- **Wind at the cloud tops** (Hubble, 1995–98) and **cloud-top temperature** by latitude (Voyager, 1979).

Also on Jupiter: where its **auroras** usually are, the **bright spots its moons make** in them at the selected time, the **cyclones** around
both poles as Juno saw them (2017 to January 2022), and its **magnetic bubble** (Globe view), as measured or usual for the date.

Hover to read a value. The Galileo probe's marker opens charts of the temperature, pressure and density it measured
on the way down in 1995. None of this is live; each says when it was measured.

**Saturn, Uranus and Neptune** work the same way, with yearly Hubble cloud maps (Saturn since 2018, Uranus since 2014,
Neptune since 2015), **magnetic field** strength and lines (Cassini; Voyager 2), **winds** by latitude, and:
- **Rings**, to scale, in Globe view. How solid Saturn's look is measured (Voyager 2, 1981). The thin rings of Uranus
  and Neptune are at their true distances but drawn much brighter and thicker than they are.
- **Moons** in their places and orbits at the selected time, and the **night side**, with where the sun never sets (Jupiter too).
- **Temperature by latitude** (Voyager infrared, averaged by us) and **by depth** (Voyager 2 radio), with the three planets side by side.
- **Only on Saturn, from Cassini:** where its **auroras** usually are, its twelve **lightning storms** (2004 to 2013, click one to go
  there), its **magnetic bubble** at the size measured on the day, and the **charged gas from Enceladus** (the last two in Globe view).
- **Saturn's upper atmosphere temperature** at the 33 places Cassini measured, and nowhere else.
- **Uranus's temperature and ions by height**, a chart from the James Webb telescope (January 2025).
- **Only on Uranus:** its **magnetic field turned to the selected date**, where its **auroras** form (with the eight sightings by
  Hubble), its **magnetic bubble** (Globe view), and a chart of its **upper atmosphere cooling** since 1986.
- **Only on Neptune:** where its **auroras** form, with the one the James Webb telescope saw in June 2023, its **magnetic bubble**
  (Globe view), **clouds against the solar cycle** since 1994, every **dark spot** since 1989, and **heat pictures** of its warming south pole.

Set the time to 24 January 1986 or 25 August 1989 to follow Voyager 2, still the only visitor to Uranus and Neptune,
or to 15 September 2017 for Cassini's last day. The magnetic maps of Uranus and Neptune come from those single flybys.
Uranus's is turned to the right place for any date, to within about 5°. Neptune's turns at the right
speed, but where it points is only known around the 1989 flyby and, roughly, June 2023; the panel says when it is a guess.

The Sun uses live and past images from Helioviewer instead of USGS maps, and follows the time control.

**Mercury** keeps its photo maps, and over them you can color ground temperature at the selected time (our own model, checked against the Moon), height, where ice
could last near the poles, its magnetic field, gravity, crust, and magnesium, aluminum and sulfur in the rock. Also: field lines, its hot and mild longitudes,
56 explosive volcanoes, 6,299 hollows, 80 giant impact basins, its magnetic bubble (Globe view), and charts of its 176-day day and of sodium in its thin air.

**The Moon** keeps its photo and height maps, and over them you can color:
- **Height of the ground**, and **ground temperature** at the selected hour, from noon heat of about 115 °C to −180 °C before dawn.
- **Where ice could last** near the poles, **magnetic patches**, **gravity**, **crust thickness**, and **iron, titanium and thorium** in the soil.

Also on the Moon: its phase and the edge of the side facing Earth, craters made since 2009, moonquakes the Apollo stations felt, impact flashes
NASA filmed (2005–2020), its wake in the solar wind (Globe view), and charts of temperature through a Moon day, its thin air, and moonquakes by month.

**Venus** keeps its radar maps, and over them you can color:
- **Clouds in ultraviolet** and **cloud-top temperature**: real pictures from Japan's Akatsuki, the one closest to the selected
  time, from December 2015 on (one button shows the giant wave of 7 December 2015). Only what the spacecraft could see is filled in.
- **Wind at the cloud tops**, about 100 m/s to the west, averaged by time of day.
- **Temperature, pressure and density of the air at the ground**, worked out from the height of the ground and what landers measured.
- **How many volcanoes** (all 85,000 in the catalog) and **crust thickness**.

Also on Venus: signs of recent eruptions, the largest volcanoes, the paths of the two Vega balloons (1985), where the solar wind is turned
aside (Globe view), and charts of the wind since 2015 and of the air five probes fell through. Venus has no moons and no magnetic field.

**Mars** keeps its photo and elevation maps, and over any of them you can color:
- **Height of the ground**, with a value under the pointer.
- **Ground temperature** and **air pressure** for the selected hour and season (a weather model steered by spacecraft
  readings, for a typical year), and **dust** as it was, every five Mars days from September 2006 to February 2021. Other
  dates show the usual dust for the season.
- **Magnetic field at the ground**, left in old rock, with its loops as field lines; **water in the top meter** of soil
  (50°S to 50°N); and **crust thickness**.
- The **season and edge of the winter frost**, **marsquakes**, all 72 flights of the **Ingenuity helicopter**, and meteoroid impacts InSight located, Curiosity's **weather by
  day** since 2012, and where the **solar wind** is turned aside (Globe view).
- Charts of dust with the two **planet-wide storms** (2007 and 2018, click to go there), Curiosity's temperature and pressure, and the
  air five landers fell through. Phobos and Deimos are in their places.

**Moons, dwarf planets and asteroids** show sunlight and the night side at the selected time, and what has been measured:
- **Height of the ground** on Phobos, Ceres, Vesta, Enceladus, Titan, Pluto and Charon.
- **Water and iron** in the soil of Ceres, **hydrogen** in that of Vesta.
- **Io's** glowing volcanoes (Juno), **Ganymede's** own magnetic field, its lines and the edges of its polar caps, **Titan's** ground temperature, and **Europa's**, worked out from the ice properties Galileo measured.

Every world has an optional 30° grid (equator, prime meridian and poles) and a scale bar in its own
kilometers. Where [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/) has data, you also see spacecraft:
the point beneath each one now and its path for the hour before and after. Grid and tracks work in
Globe, Flat and Atlas.

## Server management page

Open **http://localhost:5173/admin.html** (or the ⚙ button on the map panel) to see:

- relay uptime, memory, archive size against its cap, disk cache, recorder and AIS status
- API keys: whether each is set (values never leave the relay), what it unlocks, its limit
- every upstream service the relay calls: requests in the last 24 h (hourly chart), usage against
  the provider's limit (OpenSky credits use OpenSky's own remaining count), last success and error
- the archive by tier and source, time series, disk cache files and memory cache entries
- recorder jobs with their last run, status and next run, plus **Run now**, **Prune** and
  **Clear memory cache**

Actions only work from this machine. The relay listens on `127.0.0.1` by default
(`RELAY_HOST=0.0.0.0` to expose it — it has no login).

## History archive

While the relay runs it records history into `.cache/world-status.db` (SQLite, built into
Node, no setup). Small data is kept forever; bulky data ages out. When you pick a past time,
layers read from this archive first, so things with no public history (aircraft, ships,
aurora forecasts) and things whose free history is short (space weather, GFS, fires) work
further back the longer the relay has been running. See `http://localhost:8787/api/store`
for what's stored, and [docs/NOTES.md](docs/NOTES.md#storage) for the design.

## Tests

```
npm test            # offline: relay, GRIB decoder, layer registry, depth settings, math (~3 s)
npm run test:live   # hits the real services once each: layer names, file paths, fields (~30 s)
npm run audit       # turns on every layer and world in a real browser (needs `npm run dev`; ~3 min)
npm run check       # type check + tests + production build
```

Run `test:live` when something upstream looks broken; it names the service and what changed.

## Docs

- [docs/SERVICES.md](docs/SERVICES.md) — every service, API keys, rate limits and terms
- [docs/ROADMAP.md](docs/ROADMAP.md) — what's planned, in order
- [docs/NOTES.md](docs/NOTES.md) — architecture, decisions, bugs we hit and how they're guarded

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
