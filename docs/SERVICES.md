# Services, keys and limits

Everything World Status talks to, what it needs, and what will break if we lean on it too
hard. Checked 2026-11-29. Limits marked *unconfirmed* are not published by the provider;
treat them as "be polite" rather than a hard number.

## API keys

All optional. Put them in `.env` (copy `.env.example`); the relay reads it on start.
`.env` is git-ignored — never commit keys.

| Variable | Service | Unlocks | How to get it | Limit |
| --- | --- | --- | --- | --- |
| `AISSTREAM_KEY` | aisstream.io | Ships layer and ship history | Sign in at aisstream.io with GitHub → Account → API keys | Free. **Max 3 open connections per IP**; keys are for server-side use only. The relay holds one. |
| `OPENSKY_CLIENT_ID` + `OPENSKY_CLIENT_SECRET` | OpenSky Network | Aircraft every 90 s instead of every 15 min | opensky-network.org → Account → API client | 4,000 credits/day |
| `GFW_TOKEN` | Global Fishing Watch | Worldwide vessel traffic incl. open ocean (satellite AIS, weekly, ~4 days delayed) | globalfishingwatch.org/our-apis/tokens (free account) | **50,000 requests/day, 1.5 M/month** per user (all tokens); over → 429 and blocked 24 h / 30 days. **Non-commercial only** (CC BY-NC 4.0). |
| `FIRMS_MAP_KEY` | NASA FIRMS | Fire history older than 7 days (and the Lava layer for those dates) | firms.modaps.eosdis.nasa.gov/api/map_key | 5,000 transactions per 10 min |

No key needed: everything else below.

## Services by layer

| Service | Used for | Called from | Key | Limits / terms | Our safeguard |
| --- | --- | --- | --- | --- | --- |
| **OpenSky Network** `/api/states/all` | Aircraft | relay | optional | Global snapshot costs **4 credits**. Anonymous **400 credits/day = 100 calls** (one per 14.4 min). API client **4,000/day = 1,000 calls** (one per 86 s). Over budget → HTTP 429 for the rest of the day. Live only (history needs research access). | Relay refreshes every **15 min** anonymous / **90 s** with a client; honours `X-Rate-Limit-Retry-After-Seconds` on 429 and keeps serving the last snapshot. Tested. |
| **adsbdb.com** v0 | Type, owner and usual route on the aircraft card | relay | none | Free, no key. Its route list **may not be copied into other databases**. Volunteer data; routes can be out of date, so one that doesn't fit the aircraft's place is flagged and not drawn. | Two requests per clicked aircraft, kept 6 h in memory only, never archived. |
| **aisstream.io** WebSocket | Ships | relay | required | Server-side only, **≤ 3 connections per IP**. Terrestrial AIS: coastal coverage only. The server sometimes accepts TLS but never completes the handshake (seen 2026-11-29). | One socket; 30 s handshake timeout, reconnect with backoff 10 s → 5 min, reconnect if silent 2 min; vessels pruned after 2 h. Tested. |
| **Global Fishing Watch** vessel search | Ship details card (IMO, flag, class, years active, owner when registered) | relay | `GFW_TOKEN` | Same 50,000/day budget. | One request per clicked ship, cached in the store for 30 days. |
| **Global Fishing Watch** 4Wings | Vessel traffic (worldwide) | relay | `GFW_TOKEN` | Satellite + terrestrial AIS presence, all vessel types, 2012 → ~96 h ago. Each map tile is one request against 50,000/day. Token must stay server-side (their terms forbid it in a web page). Attribution “Powered by Global Fishing Watch”. Non-commercial only. | Relay holds the token; one style per 7-day window (persisted), tiles cached in memory and by the browser for a week (past windows never change), maxzoom 10. Usage page uses GFW's own remaining-requests header. Tested. |
| **CelesTrak** GP/TLE | Satellites | relay | none | Data updates ~every 2 h. **Re-downloading a group within 2 h gets your IP blocked** (they reply with a sentence instead of TLEs). | Memory + **disk cache** (`.cache/celestrak_*.tle`) so relay restarts don't re-download; error text is rejected, not cached. Tested. Not in live tests on purpose. |
| **adsb.lol** `/v2/mil` | Military aircraft | relay | none | Community feed, ODbL. No published limit; may ask for a key one day. | One request per 2 min while the layer is on, one per 30 min for the archive. |
| **Digitraffic** (Fintraffic) | Finnish trains; Baltic ships added to the Ships layer | relay | none | CC BY 4.0. Asks clients to send a `Digitraffic-User` header (a generic one, no names). | Trains and ship positions at most once a minute, ship names hourly. |
| **Amtraker** v3 | Amtrak and VIA trains | relay | none | Unofficial, one volunteer's service: can vanish. | At most once a minute, only while the layer is on (30 min otherwise). Finland still shows if it fails. |
| **NOAA Aviation Weather Center** | Weather stations (METAR cache file), flight hazards | relay | none | Public domain; 100 requests/min. Asks for the cache files rather than many API calls: we use them. | 10 min and 5 min. Station names monthly. |
| **US National Weather Service** `/alerts/active` | Storm & flood warnings | relay | none | Public domain; needs a User-Agent. | Once per 2 min. |
| **NOAA OSMC** ERDDAP | Ocean buoys, floats & ships | relay | none | Public domain. | One request (last 12 h) per 30 min. |
| **SondeHub** | Weather balloons | relay | none | CC BY-SA 2.0. | Once per 2 min. |
| **GDACS** | Disaster alerts | relay | none | Free with credit. | 30 min; past days cached 30 days. |
| **NOAA river gauges** (`mapservices.weather.noaa.gov`, riv_gauges) | River levels & floods (US) | relay | none | Public domain. No published limit; 10,000 gauges per answer. | Once per 15 min. Readings far above any flood are marked as doubtful, not hidden. |
| **Sensor.Community** `data.dust.min.json` | Air quality sensors | relay | none | Open data, no key. One 4 MB file, rebuilt every few minutes. | Once per 5 min while the layer is on; only outdoor PM2.5 is kept. The live file is at times half empty or `null`: then the hourly file stands in, and each sensor's last reading holds for an hour. Sensors that disagree wildly with their neighbors are marked. |
| **WRI Global Power Plant Database** v1.3 (GitHub) | Power plants | relay | none | CC BY 4.0. No longer updated (June 2021). | One 12 MB file, read once and kept for a year. |
| **US Drought Monitor** WMS | Drought (US, this week) | browser | none | Free with credit. Current week only. | Map tiles straight from their server. |
| **TeleGeography** submarine cable map | Undersea internet cables | relay | none | CC BY-NC-SA 3.0: **not for commercial use**. | Once a month, kept on disk. |
| **Natural Earth** 1:50m (GitHub) | Rivers; disputed areas | relay | none | Public domain. | Once a year and once in 90 days, kept on disk. |
| **NASA/JPL CNEOS** fireballs | Fireballs | relay | none | Public domain; one request at a time. | Once a day, kept on disk. |
| **Launch Library 2** | Rocket launches | relay | none | **15 requests an hour** without a key. | Fetched by whole month: this month every 2 h, past months kept. |
| **NASA FIRMS** public CSVs | Fires, Lava | relay | none | 24 h file ~6 MB; 7-day file ~30 MB. No published limit on the CSVs. | 24 h cached 30 min; 7-day file cached 1 h and filtered by date in memory. |
| **NASA FIRMS** area API | Fires > 7 days back | relay | `FIRMS_MAP_KEY` | **5,000 transactions / 10 min**; multi-day requests count more. | One request per selected day, cached 1 h. Without a key the panel says "needs API key". |
| **NOAA NOMADS** grib filter | Wind particles, wind speed, 2 m temperature | relay | none | Per-IP rate limiting (proposed **~60 requests/min**); offenders blocked for seconds up to permanently. Keeps ~10 days of GFS runs. Grib filter is meant for small interactive subsets. | ~150 KB per request, cached 24 h per run/step, results shared via 3-hour rounding. Fallback search tries ≤ 8 runs sequentially. |
| **NOAA SWPC** JSON | Aurora, space-weather card | browser (aurora), relay (card) | none | Free, CORS-enabled. Solar wind files are 1.5–2.7 MB of 1-min data; Kp 7 days, solar wind 1 day. | Relay thins to 10-min points, cached 5 min. Aurora refreshed every 10 min. |
| **USGS Earthquake** feed + FDSN | Earthquakes | browser | none | FDSN returns at most 20,000 events per query. | 7-day window, M2.5+. |
| **NASA EONET** | Natural events | browser | none | No published limit. | Refreshed every 30 min. |
| **Smithsonian GVP** WFS | Volcanoes, Lava | relay | none | No CORS. Catalog updated weekly, so the newest eruptions lag. Eruption dates since 1960. | Cached 24 h. |
| **NOAA NCEI** Climate at a Glance | Global temperature card | browser | none | Monthly; latest month appears ~2 weeks after month end. | Refreshed daily. |
| **NSIDC** Sea Ice Index v4 CSV | Sea ice card | relay | none | No CORS. ~2 MB per hemisphere. The v3 URL is gone (404) — v4 only. | Cached 12 h; medians computed once per request date (cached 6 h). |
| **NASA GIBS** WMTS | All daily/sub-daily imagery, temperature, air quality, ocean, sea ice, SO₂ | browser | none | No key or published limit; fair use. Layer names occasionally retire or get renamed. Daily mosaics lag ~1 day; 10-min geostationary layers keep ~3 months. | Live tests check every layer id we use still exists. |
| **Iowa Environmental Mesonet** tiles | US radar since 1995 | browser | none | Free, no key; asks for fair use and credit. Pictures every 5 min; a missing one answers 503. | Tiles of the picture shown, a new one every 5 min. |
| **ndbc.noaa.gov** latest_obs | Wave height at buoys | relay | none | Public domain. | One 93 kB file every 15 min. |
| **tidesandcurrents.noaa.gov** | Tides and coastal flooding | relay | none | Public domain, no key. One gauge per request. | About 240 small requests, at most every 20 min while the layer is on, else every 3 h; as many again once a month for the gauges' reference heights. |
| **tfr.faa.gov** geoserver | US flight restrictions with shapes | relay | none | Public, no key; the map service isn't documented. About a third of the FAA's list has no shape there. | One 50 kB file, at most every 15 min. |
| **radio-browser.info** | Radio stations | relay | none | Public domain, no key, run by volunteers; asks for a named User-Agent. Streams play straight from the station to the browser. | One 10 MB list a week, kept on disk. |
| **imis.bfs.de** odlinfo | Background radiation, Germany | relay | none | Free, no key; credit BfS. | One 0.9 MB file, at most every 30 min. |
| **opendata.fmi.fi** STUK | Background radiation, Finland | relay | none | CC BY 4.0, no key for this. | One 0.2 MB file, at most every 30 min. |
| **ssd-api.jpl.nasa.gov** cad | Asteroids passing close | relay | none | Free, no key; asks for one request at a time. | One small request per day looked at, kept 6 h. |
| **ngdc.noaa.gov** hazel | Past tsunamis, deadly earthquakes | relay | none | Public domain. Slow: 2 to 10 s a page. | About 20 pages once a month, kept on disk. |
| **volcanoes.usgs.gov** HANS | US volcano alerts | relay | none | Public domain. | One 2 kB file every 15 min. |
| **tsunami.gov** Atom | Tsunami bulletins | relay | none | Public domain. Each of the two centers shows only its newest bulletin. | Two 2 kB files every 2 min. |
| **RainViewer** | Radar | browser | none | Free tier for personal/small use, no hard limit published, attribution required, IPs that hammer it get blocked. Only the past ~2 h of frames. RainViewer has announced free-tier changes (zoom caps) — see their transition FAQ. | Source maxzoom 7, index refreshed every 10 min. |
| **EUMETSAT EUMETView** (WMS) | Lightning: Europe, Africa, Atlantic (MTG Lightning Imager, accumulated flash area) | browser | none | Free, no published rate limit or fees; credit EUMETSAT. 5-minute frames archived since 2025-05-30. | Tiles at maxzoom 8, refresh every 5 min live. |
| **NOAA nowCOAST** (WMS) | Lightning: Americas, Pacific (NLDN + GLD360 strike density) | browser | none | US government, free. Only the last ~4 h of 15-minute frames. | Tiles at maxzoom 8, refresh every 15 min live. |
| **USGS Astrogeology** planetary WMS | Other worlds | browser (tiles), relay (Atlas textures) | none | No published limit; WMS renders each tile on request, so first views are slow. | Browser caches tiles; relay keeps whole-body textures on disk (`.cache/`). |
| **mars.nasa.gov** mmgis-maps | Rover drives, close-up photos at the rovers | relay (drives), browser (photos) | none | NASA pictures, public; credit NASA/JPL-Caltech/UA/USGS. No published limit; a missing tile answers 403. | Drives once a day; photo tiles only when zoomed in on a rover. |
| **Hubble OPAL** (STScI), **USGS/Cassini**, **JRM33**, **Zenodo** 24273635 and 14061030 (CC BY 4.0), **NASA PDS** Galileo probe | Jupiter's clouds, magnetic field, heat, upper atmosphere, probe | none at run time | none | Files are downloaded once by `scripts/gen-jupiter.py` and shipped with the app. OPAL asks for its credit line and DOI, shown in the panel. | Baked: `public/jupiter/`, `src/jupiter.gen.ts`. |
| **Hubble OPAL** (STScI), **NASA PDS** (Voyager 2 magnetometer and ring occultation; Voyager 1 and 2 infrared spectra; Voyager 2 radio temperature tables), **Zenodo** 18362806 and 17036023 (CC BY 4.0), **libinternalfield** coefficients (MIT), tables from Brown et al. 2020 and Sromovsky et al. 1993, 2015 | Saturn, Uranus and Neptune: clouds, fields, winds, rings, upper atmospheres | none at run time | none | Downloaded once by `scripts/gen-outer.py` and shipped with the app. Credits and DOIs are shown in the panel. | Baked: `public/saturn/`, `public/uranus/`, `public/neptune/`, `src/outer.gen.ts`. |
| **Zenodo** 5913537 (Jackman), 22658281, 15130338 (Fischer), all CC BY 4.0 | Saturn's magnetic bubble, gas from Enceladus, lightning storms | none at run time | none | Downloaded once by `scripts/gen-saturn.py`; aurora positions are from Carbary 2012. Credits are shown in the panel. | Baked: `src/saturn.gen.ts`. |
| **Zenodo** 13838225 (CC BY 4.0) | Uranus's cooling upper atmosphere, yearly size of its magnetic bubble | none at run time | none | Downloaded once by `scripts/gen-uranus.py` and shipped with the app. Aurora positions and spin are from Lamy et al. 2017 and 2025, typed into `src/uranus.ts`. | Baked: `src/uranus.gen.ts`. |
| **Zenodo** 6391124 (CC BY 4.0), **LASP LISIRD** composite Lyman-alpha (public), a figure from **arXiv** 2307.08157 | Neptune's heat pictures, the sun's ultraviolet by year, Neptune's clouds by year | none at run time | none | Downloaded once by `scripts/gen-neptune.py` and shipped with the app. Aurora, bubble and dark-spot numbers are typed into `src/neptune.ts` from the papers linked in the panel. | Baked: `src/neptune.gen.ts`, `public/neptune/heat.png`. |
| **Helioviewer** API (NASA/ESA) | The Sun: SDO AIA/HMI, GONG H-alpha, Hinode XRT, PROBA2 SWAP full-disk images | relay | none | Free, no published limit; a screenshot takes ~4 s to render. No CORS headers, so it goes through the relay. | `getClosestImage` cached 10 min live / 30 days past; images kept on disk (newest 150, ~1 MB each, `.cache/sun/`). |
| **NOAA SWPC** solar regions + F10.7 | The Sun: numbered active regions, 10.7 cm radio flux | relay | none | Free; NOAA keeps ~30 days of regions and ~4 weeks of F10.7. | Cached 3 h / 6 h; archived daily (`swpc:regions`, `swpc:f107`, kept forever). |
| **NOAA SWPC** solar cycle + flares | The Sun's charts: sunspots since 1749 (SILSO, CC BY-NC 4.0), forecast, flares | relay | none | Free; NOAA keeps a week of flares. | Cached 1 day / 10 min while the Sun is open; flares archived (`swpc:flares`, kept forever). |
| **JPL Horizons** API (NASA) | Spacecraft positions over the Sun and other worlds, moons of Mars and the giant planets and the sun's direction there, now and in the past | relay | none | Free, no published limit confirmed; a shared public service. Some spacecraft have no ephemeris for some dates (MAVEN ends 2026-03-01, CAPSTONE 2026-08-14, Tianwen-1 and Lunar Prospector only cover arrival), shown as a note in the list. Many older missions aren't in Horizons at all (Magellan, Viking orbiters, Mars Global Surveyor, Kaguya, Soviet probes); those are listed without a position. Clementine and ARTEMIS P1/P2 exist but can't be used as an observer. | At most 2 requests at a time; one per spacecraft per 10-minute slot, cached 10 min live, or 30 days in memory for past times and kept in the store for good. Only missions there at that time are asked about (`shared/missions.mjs`). Worlds without spacecraft make no requests. Tested. |
| **NASA Curiosity weather** feed (mars.nasa.gov, REMS station by the Centro de Astrobiología) | Curiosity's daily air temperature and pressure since 2012 | relay | none | Public JSON behind NASA's weather page; no published limit. NASA says it is for the public, not research. Undocumented path, **could change without notice**. | Fetched at most once a day, reduced to [time, low, high, Pa] and kept in the store. Only when Mars is opened. Tested with a fake. |
| **NASA PDS** MESSENGER gravity and X-ray maps (public), **Zenodo** 13938934, 24121845, 8200052, 24408420, 3975875 (CC BY 4.0) | Mercury: gravity, rock makeup, crust, hollows, volcanoes, polar temperature, sodium | none at run time | none | Downloaded once by `scripts/fetch-mercury.py` and `scripts/gen-mercury.py` and shipped with the app. The sun's position is computed. | Baked: `src/mercury.gen.ts`, `public/mercury/`. |
| **NASA PDS** Diviner, GRAIL, Lunar Prospector, Apollo seismic catalog and LADEE, **NASA MEO** impact flash list (public), **Zenodo** 3873648, 15632211, 19472800 (CC BY 4.0) | The Moon: temperature, ice, gravity, metals, moonquakes, air, flashes, magnetic field, crust, new craters | none at run time | none | Downloaded once by `scripts/fetch-moon.py` and `scripts/gen-moon.py` and shipped with the app. Sun and Earth positions are computed. | Baked: `src/moon.gen.ts`, `public/moon/`. |
| **JAXA DARTS** Akatsuki maps and winds (ISAS data policy, compatible with CC BY 4.0), **Zenodo** 3870926, 14064036 and **WashU** 10.7936/77ps-1s85 (CC BY 4.0), **NASA PDS** Pioneer Venus and Vega (public) | Venus: cloud pictures, winds, heights, crust, volcanoes, probes, balloons | none at run time | none | Downloaded once by `scripts/fetch-venus.py` and `scripts/gen-venus.py` and shipped with the app. The sun's position is computed. | Baked: `src/venus.gen.ts`, `public/venus/`. |
| **OpenMARS** (Open University, CC BY 4.0), **Zenodo** 3876495, 6282972, 16751835 (CC BY 4.0), **NASA PDS** Atmospheres (public) | Mars: weather, dust, frost, magnetic field, water, crust, landing profiles | none at run time | none | Downloaded once by `scripts/fetch-mars.py` and `scripts/gen-mars.py` and shipped with the app. Quake places are typed from the papers linked in the panel. | Baked: `src/mars.gen.ts`, `public/mars/`. |
| **NASA MMGIS** rover waypoints (mars.nasa.gov) | Curiosity and Perseverance drives on Mars | relay | none | Public GeoJSON behind NASA's rover location maps, ~600 KB each; no published limit. Undocumented path, **could change without notice**. | Fetched at most once a day per rover, reduced to [time, lon, lat, km] and kept in the store. Tested with a fake. |
| **TOPP tags** (Stanford) on NOAA CoastWatch ERDDAP `gtoppAT` | Tagged animals 2002–2021 | relay | none | Free to use and redistribute, not for legal use. A finished archive, ~9 MB as CSV at one position per day. | Downloaded once, parsed, kept in the store for a year. |
| **INBO** DELTATRACK archive (`ipt.inbo.be`) | Tagged gulls 2020–2025 | relay | none | CC0. One zip, ~70 MB (1 GB unpacked). | Downloaded once per 90 days, reduced to one position per bird per day, kept in the store. After a failure, tried again after an hour. |
| **GBIF** occurrence search | Tagged griffon vultures 2020–2026 | relay | none | Records CC BY 4.0: **credit Peshev H (2026), doi 10.15468/uarkf5**. Parallel requests get 429; bulk downloads need an account (not used). | One request at a time with 0.4 s gaps, ~200 requests per 90 days, kept in the store. |
| **iNaturalist** API v2 | Whale, dolphin and shark sightings | relay | none | About **1 request/s, 10,000/day**. Records belong to their observers under varying licences, often non-commercial: we show no photos, credit the observer and link to the record. Threatened species have blurred positions; don't try to undo that. | One queue with 1 s gaps, at most 25 pages per view, cached 1 h live / 7 days past. |
| **Acartia** (Salish Sea) `/sightings/current` | Whale pod reports | relay | none | Their CONTRIBUTING guide documents this endpoint for use without registration; other endpoints need an account. Creative Commons, variant not stated: **credit Acartia and its networks, and check with them before any commercial use**. Last 7 days only. Comments name observers. | Cached 15 min; observers' names are removed before anything is stored; archived per day, kept forever. |
| **NOAA NOMADS** GFS total ozone (`TOZNE`) | Ozone layer (live) | relay | none | Same grib filter and limits as wind and temperature; ~60 KB per step. | Same cache and archive (every 6 h, 60 days). |
| **NASA GIBS** `OMI_Ozone_DOAS_Total_Column` | Ozone layer (satellite) | browser | none | Since October 2004, published ~3-4 weeks late. | Live asks for GIBS's `default` (newest) day. |
| **IGRF-14** coefficients (IAGA, hosted by NOAA NCEI) | Magnetic field lines | build script only | none | Public. New version every 5 years; this one is good to 2030. | Stored in `src/igrf.gen.ts` by `node scripts/gen-igrf.mjs`; nothing is fetched at run time. |
| **PB2002 plate boundaries** (GitHub raw) | Tectonic plate boundaries | relay | none | Static GeoJSON, ~230 KB. ODC-BY: credit Peter Bird (2003) and Hugo Ahlenius, Nordpil. | Fetched once, kept in the store for a year. |
| **CARTO** Dark Matter basemap | Earth basemap | browser | **see note** | CARTO now asks for a free API key: **5 M tile requests/month non-commercial**, 1 M commercial; attribution must stay visible; they may rate-limit or cut free access without notice. We currently use the keyless style URL, which still works. | Live test checks the style still loads. If it stops: get a free key at carto.com/basemaps/apikey or swap the style. |
| **AWS Terrain Tiles** (Mapzen terrarium) | Elevation, 3D terrain | browser | none | AWS Open Data, free. | — |
| **EOX** Sentinel-2 cloudless 2023 | High-res imagery | browser | none | **CC BY-NC-SA 4.0 — non-commercial only**, attribution required, no SLA. | Attribution shown. |
| **NOAA NCEI** EMAG2v3 ImageServer | Magnetic anomaly | browser | none | Dynamic ArcGIS export: every tile is rendered server-side (slowish). | maxzoom 7. |
| **Sandwell & Smith gravity** on ArcGIS Online | Gravity anomaly | browser | none | Hosted by a third-party ArcGIS Online account, not by Scripps — **could disappear without notice**. Tiles come back as `application/octet-stream`. | Live test checks it still serves images. Fallback: Scripps' own grids at topex.ucsd.edu. |
| **NASA ITS_LIVE** tile bucket | Glacier flow speed | relay (no CORS) | none | Undocumented tile path on DigitalOcean Spaces — **could change without notice**. | Relay proxy with an 800-tile memory cache; missing tiles → 204. Live test. |

## How the archive reduces requests

The relay keeps a SQLite archive (see [NOTES.md](NOTES.md#storage)). Effects on the services above:

- **FIRMS**: each complete day is stored once, so past dates never re-download the 30 MB 7-day file,
  and dates older than 7 days work without a MAP_KEY as long as they were archived.
- **NOMADS**: GFS fields are archived per run; past times inside the archive need no NOMADS call,
  and times older than NOAA's ~10 days are refused locally instead of probing 8 runs.
- **OpenSky**: past times are answered from hourly snapshots — no extra credits. The recorder's
  hourly fetch uses 24 of the 100 anonymous calls per day.
- **CelesTrak**: daily TLE sets for small groups are kept forever (accurate past satellite positions).
- **SWPC**: Kp, solar wind, IMF and X-rays kept forever (NOAA itself keeps 1–7 days).
- **GVP, NSIDC**: kept across restarts, so a restart doesn't re-request them.

## Watching usage

The management page (`/admin.html`) shows each relay-side service's requests over the last 24 h
and usage against the limits above. Browser-direct sources (GIBS, USGS earthquakes, EONET, NCEI,
RainViewer, EUMETView, nowCOAST, CARTO, EOX, terrain, EMAG2, gravity) aren't counted there.

## If something breaks

1. Run `npm run test:live` — it names the service and the missing layer/field.
2. Check `http://localhost:8787/api/status` for cache ages and AIS/OpenSky state, and
   `http://localhost:8787/api/store` for what the archive holds.
3. The relay logs every upstream failure with the URL.
