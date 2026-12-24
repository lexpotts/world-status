# Roadmap

Built from [notes.md](../notes.md) and checked against the code on 2026-11-30. Phase 0 was updated the same day. Every note is listed in [Where each note went](#where-each-note-went).

**Size:** S = one sitting · M = a few sittings · L = a project, split it up first.
These are relative guesses, not time estimates.

**Source checks:**
- ✅ **responded**: the URL returned data, or the layer is in NASA's GIBS tile catalog, on
  2026-11-30. This doesn't confirm coverage, licence, rate limits or browser access (CORS).
- 🔎 **search only**: found in search results; the source itself hasn't been opened.
- ❔ **unchecked**: a suggestion to research, not a confirmed source.

## Order at a glance

| Phase | Goal | Size | Needs |
| --- | --- | --- | --- |
| [0. Finish current work](#phase-0-finish-current-work) | Clean, passing starting point | S | – |
| [1. Debug and performance](#phase-1-debug-and-performance) | See what's slow before adding to it | M | 0 |
| [2. Quick layers](#phase-2-quick-layers) | Many notes done with existing layer types | M | 0 |
| [3. Playback](#phase-3-playback) | Animate history from the existing time control | L | 1 |
| [4. Shared place data](#phase-4-shared-place-data) | One way to load places, reused by many layers | L | 1 |
| [5. Other worlds and the Sun](#phase-5-other-worlds-and-the-sun) | Names, rover paths, rings, history | L | 0; 3 for animation |
| [6. Height and wind rendering](#phase-6-height-and-wind-rendering) | Exaggerated relief, steadier wind trails | L | 1 |
| [7. Layer browser](#phase-7-layer-browser) | Add layers without writing code | L | 1; use lessons from 2 and 4 |
| [8. Harder data](#phase-8-harder-data) | Topics with licence, coverage or definition problems | L | 4; a decision for each |

Phase 2 doesn't depend on phase 1, so use it for small wins at any point. Phases 5 and 6 can swap.
Playback comes before most new data because it adds value to every layer that has history.

## Phase 0: Finish current work

**Done on 2026-11-30.** `npm run check` passes (223 tests at the time, plus types and build).

- [x] **0.1 Tracks crossing ±180°.** Both parts now meet exactly at the line.
- [x] **0.2 Atlas gaps and app checks.** Atlas draws the grid and tracks, and labels move. Checked the
  Sun (live in Globe and Atlas, past time in Atlas), Mars (Globe, Flat and Atlas) and Venus (Atlas, no
  spacecraft), plus a simulated failed request. Also fixed: late replies could replace newer positions,
  and positions didn't refresh after opening the Sun at a past time and then going live.
- [x] **0.3 Docs.** Updated the README, `NOTES.md` and `SERVICES.md`.
- [x] **0.4 Atlas night shading.** Follows the selected time; confirmed in the app.
- [x] **0.5 Commit the work.**

## Phase 1: Debug and performance

- [ ] **1.1 Debug menu (M).** Today there's only `window.__ws` in dev builds (set twice in
  `src/main.ts`; the second one drops `wind` and `rebuild`, so merge them); `admin.html` covers the
  relay, not the map. Add a hidden-by-default panel with frame time, per-layer load and render times,
  object counts, recent errors, and switches for individual render features.
- [ ] **1.2 Repeatable benchmark (S).** Measure idle, rotate, zoom and time-step, in Globe, Flat and
  Atlas, with default layers and with a heavy set. Save the baseline and set targets from it.
- [ ] **1.3 Fix what the benchmark shows (M).** Idle Atlas redraws and zooming were already improved.
  Candidates to measure, not confirmed problems:
  - `rebuild()` recreates every loaded deck layer, not just the changed one.
  - Other worlds rebuild on every `move` event; the new grid, labels and tracks add to that.
  - Each gridded field is painted at 720×720 and encoded as PNG on the main thread.
- [ ] **1.4 Daily imagery for today (S).** Choosing an earlier hour today makes daily layers request
  today's images, which may not exist yet. SST anomaly tiles returned 404 for 2026-11-30 but loaded for
  the 29th. Use the latest available day and show its date.
- [ ] **1.5 Browser smoke test (M).** Vitest already covers the relay and app logic. Add a few
  Playwright checks with mocked data: startup, view switching, layer on/off, time change, world change.

**Done when:** there's a saved before/after benchmark, and the smoke test runs with one command.

## Phase 2: Quick layers

These fit existing layer types. Each needs a legend, attribution, honest dates and a live source check.

| # | Layer | Source | Size | Watch for |
| --- | --- | --- | --- | --- |
| 2.1 | Dams and reservoirs | GIBS `GRanD_Dams`, `GRanD_Reservoirs` ❌ (404 on 24 Dec 2026, for every tile tried; hydro plants are in the power plant layer) | S | Images, so no click details; not a current inventory |
| 2.2 | **Done.** Farmland | GIBS `Agricultural_Lands_Croplands_2000`, `…Pastures_2000` ✅ | S | Year 2000: put it in the name |
| 2.3 | **Done.** Light pollution (night light) | GIBS daily gap-filled `DayNightBand` ✅ | S | Extends the fixed 2016 layer. Shows light emitted upward, not sky brightness |
| 2.4 | **Done.** Soil moisture | GIBS `SMAP_L4_Analyzed_Root_Zone_Soil_Moisture` ✅ | S | Helps show dryness; not a drought index |
| 2.5 | **Done** (this week only). US drought | US Drought Monitor GeoJSON ✅ | S | US only; check past-week files |
| 2.6 | **Done** (since 1995). Detailed US radar | Iowa Environmental Mesonet NEXRAD tiles ✅ | S | Optional: worldwide radar already exists |
| 2.7 | **Done.** Rivers | Natural Earth 50m rivers ✅ | S | Major rivers only |
| 2.8 | **Done.** Disputed territory | Natural Earth disputed areas ✅ | S | Show the source and its date; don't present it as a ruling |
| 2.9 | **Done.** Forest disturbance | GIBS `OPERA_L3_DIST-ALERT-HLS_Color_Index` ✅ | S | Includes fire, storms, etc., so don't label it "logging" |
| 2.10 | **Done** as measured levels, not predictions. Tides | NOAA CO-OPS stations ✅ | M | US only. Global tides need a model (8.7) |
| 2.11 | **Done.** Radio stations | Radio Browser ✅ | M | Only stations with coordinates; play on click, never automatically |
| 2.12 | **Done** for those with a shape. US flight restrictions | FAA map service (`tfr.faa.gov/geoserver`) ✅ | M | About a third of the list has no shape there. Not for navigation; not worldwide |
| 2.13 | **Done** with the official networks of Germany and Finland. Radiation | BfS, STUK ✅ | M | Safecast (tt.safecast.org, about 150 live counters worldwide) gives counts, not doses: needs a confirmed conversion per sensor |

**Left:** only 2.1, whose map tiles are gone.

**Done when:** each layer passes the layer-list tests, shows its coverage and age, and is listed in the
README and `SERVICES.md`.

## Phase 3: Playback

It goes in the existing **Time (UTC)** control. The current one can't simply be stepped on a timer:
`setTime()` rounds down to the hour, waits 350 ms and reloads layers without reporting when a
frame is ready. Its `state.gen` check, which drops late responses, is worth keeping.

- [ ] **3.1 Report available times (M).** Give each layer its range and frame interval. For archived
  layers, add a relay endpoint that lists recorded times, so gaps are known before playback.
- [ ] **3.2 Separate loading from showing (L).** Load and cancel frames for a given time, keep a small
  limited cache, and show a frame when its layers are ready. Allow times finer than an hour;
  geostationary imagery has 10-minute frames that can't be selected now.
- [ ] **3.3 Controls (M).** Start, end, step, speed, play/pause, loop, and which active layers to
  animate. Keep the others fixed and labelled with their own time. Show loading and missing frames.
- [ ] **3.4 First set (M).** Earthquakes and satellites (few or no new requests per frame), then daily GIBS
  imagery. Next add archived aircraft and ships, showing recorded positions before trying
  interpolation: snapshots are 60 and 30 minutes apart.
- [ ] **3.5 More layers (M).** Fires, GFS weather, radar, lightning, aurora and the Sun. Set a frame
  limit per source. For example, the Sun takes about 4 s to render each new image.
- [ ] **3.6 Export video (M, optional).** Only after playback is reliable, with time and attribution
  included. Check each source's terms first.

**Done when:** a 7-day animation with one point layer and one image layer plays, pauses, scrubs and
loops; late data never appears on the wrong frame; gaps are visible; and tests prove playback stays
within request limits.

**Keep in mind:** aircraft and ship snapshots are kept for 7 days and only recorded while the relay
runs. Longer history needs an always-on relay and a new storage limit. Lost time can't be recovered,
so decide this early.

## Phase 4: Shared place data

Many notes are the same feature: places with a type, name, source and date. Build it once.

- [ ] **4.1 Import pipeline (L).** Convert approved datasets offline into one format with source,
  licence, date, location precision and a stable ID. Serve only what's in view (vector tiles are the
  likely choice), with clustering, filters and details on click. Keep large files out of the
  browser bundle and Git.
- [ ] **4.2 OpenStreetMap import (M).** Use regional extracts for worldwide layers. Public Overpass is
  for small, occasional queries, not live map movement: its wiki advises much lower use for
  regular apps 🔎. Include OSM attribution and review the ODbL terms before
  combining or sharing the data.
- [ ] **4.3 Add layers in groups:**

| Group | Notes covered | Possible sources |
| --- | --- | --- |
| Energy and industry | Oil refineries, key industry, mines | WRI power plants ✅ (check its age); mining polygons on Zenodo/PANGAEA 🔎; OSM ❔ for refineries and industry |
| Digital | Datacenters | OSM ❔; expect uneven coverage |
| Transport | Trains, ferries, shipping lanes | OSM rail and ferry routes ❔; World Bank/IMF ship density, 2015–2021 🔎 |
| Places | Archaeological sites, shipwrecks, coral reefs | OSM ❔; NOAA wrecks ❔ (tried, no response); reef extent source ❔. NOAA Coral Reef Watch ✅ page loads, but it covers heat stress, not reef locations |
| Cameras | Flock cameras, public cameras | Licence-plate cameras (ALPR) tagged in OSM, also used by DeFlock 🔎; official public webcam feeds ❔ |
| Government and military | Military bases, special government areas | Public OSM or official data ❔; define which area types count |

**Start with mines:** polygon data with published licences is a good test of the pipeline. Pick one
dataset after checking: search results listed CC BY 4.0 for Tang & Werner and CC BY-SA 4.0 for Maus
et al. 🔎. Then add trains, which test large line data.

**Already partly covered:** passenger ships have their own colour, but AIS doesn't separate ferries
from all other passenger ships. Worldwide vessel traffic shows where ships went, not official lanes.
Keep route maps, density and live vehicles as separate layers; live trains would need
separate feeds for each region.

**Cameras:** show fixed equipment and official public feeds only. Never include private or exposed
feeds, or track people or vehicles.

**Done when:** a worldwide import can be repeated, meets the phase 1 targets, and each place shows its
source and date. Missing places must not look like proof that nothing is there.

## Phase 5: Other worlds and the Sun

### Other worlds
- [ ] **5.1 Place names (M).** Replace the short hand-written lists with the USGS/IAU gazetteer (download page ✅),
  showing more names as you zoom. Check longitude direction and datum for each world.
- [x] **5.2 Rover paths (M).** Done for Perseverance and Curiosity, with Ingenuity's flights and close-up photos of the ground; other rovers have no open route file yet. First check: Perseverance: NASA's route GeoJSON responds ✅, and its name says
  it runs to sol 2022. Then Curiosity and other missions ❔, with sol/date labels.
- [ ] **5.3 Lander and orbiter paths (M).** Landing sites exist, and phase 0 adds ±1 h orbiter ground
  tracks. Add selectable times and longer tracks within Horizons' limits. Add landing
  trajectories only where published data exists, and mark any that are reconstructed.
- [ ] **5.4 More and newer imagery (L).** Research NASA Trek (the one URL tried returned HTTP 500 ❔),
  then ESA and other agencies. Keep global maps separate from recent local images, which cover
  small areas and need their own dates and outlines.
- [ ] **5.5 Magnetic, temperature and radio maps (L).** Start with one well-documented global dataset
  for Mars or the Moon ❔. Include units, date and method; don't expect every world to have all three.
  Jupiter is done (field, microwave heat, H₃⁺ temperature, Galileo probe). Not used yet, no license stated:
  Fletcher's Juno MWR local maps and Gemini/TEXES temperatures on GitHub. Ask the author first.
  Saturn, Uranus and Neptune are done (field, winds, temperature by latitude and depth, Saturn's upper atmosphere, Uranus by height
  from JWST; for Saturn alone its magnetic bubble, Enceladus's gas, auroras and lightning storms; for Uranus alone its field and auroras by date, magnetic bubble and cooling;
  for Neptune alone its auroras, magnetic bubble, clouds by year, dark spots and heat pictures). Jupiter could get the same Voyager temperature map (`VG_2001/JUPITER`, same format). Mercury is done (modeled temperature, ice, magnetic field and bubble, gravity, crust, rock makeup, volcanoes, hollows, sodium); BepiColombo's data should follow from 2027. The Moon is done (temperature by the hour, ice, magnetic patches, gravity, crust, metals, moonquakes, flashes, new craters, thin air, wake). Venus is done too (cloud pictures by date, wind, ground air, volcanoes, crust, balloons, probes), and Mars (temperature, pressure, dust, field, water, crust, frost, quakes, Curiosity's weather). Possible additions,
  all CC BY 4.0: Cassini CIRS temperatures of Saturn's stratosphere (Mendeley 10.17632/nmmxfvhgh4.1; its site
  blocks scripts, so download it by hand), Titan's temperatures (10.17632/f3b9zj96tm).
  No license stated, ask first: Fletcher's Voyager, CassiniCIRS and NeptuneSolstice repositories.
- [ ] **5.6 History (M).** Add dates to missions, images and paths, and extend the time control to
  worlds that have dated data. Then connect it to playback (phase 3).
- [ ] **5.7 Rings and more moons (L).** 14 moons can already be selected. The four giant planets are in,
  with dated cloud maps, and so are the rings of Saturn, Uranus and Neptune (Globe view; no shadows, Neptune's arcs or Jupiter's faint ring yet). Large moons are shown in orbit, by date, and
  the night side is shaded. Then add more moons where maps exist (Triton, Uranus's five). Gas giants need dated cloud imagery, not surface maps.

### The Sun
Latest imagery, 14 channels, sunspot regions and the surface magnetogram are done. Still to do:

- [x] **5.8 Activity history (M).** Done: sunspots since 1749 with NOAA's forecast, X-rays and flares by week. Was: chart the X-ray, F10.7 and active-region data already being archived,
  then add long-term sunspot numbers ❔. Clicking a date should set the time.
- [ ] **5.9 Magnetic field lines (L, optional).** The current layer shows the surface field. 3D lines
  need a model, so label them as modelled.

**Start with** 5.1, 5.2 and 5.8.

## Phase 6: Height and wind rendering

- [ ] **6.1 Terrain exaggeration (M).** 3D terrain is fixed at 1.5×, and shaded relief is a separate
  layer. Add an exaggeration slider and combine 3D with hillshade. Try a custom normal map only if
  that isn't enough. Show the exaggeration on the map. Also fix points staying at sea level and
  hiding behind mountains.
- [ ] **6.2 Gravity as height (L).** The current tiles are coloured pictures, not values, so get a
  numeric grid (Scripps is the first place to check ❔) and convert it to height tiles. Label it
  as gravity, not elevation, and keep one height source active at a time.
- [ ] **6.3 Globe-fixed wind trails (L, experimental).** Behind a debug switch, as the note suggests.
  Trails currently clear and pause while the view moves. Compare two approaches:
  1. Keep a short lon/lat history per particle and redraw it as the view moves. Simpler, but
     reprojecting thousands of particles previously halved the frame rate, so limit the count.
  2. Draw trails into a texture fixed to the globe. Steadier, but more work, especially near the
     poles, when zoomed in and in Atlas.

  **Keep it only if** trails stay attached to the globe and it meets the phase 1 targets. Otherwise stop there.
- [ ] **6.4 Z-fighting: regression checks only (S).** This is fixed for existing overlays with draw order and
  depth settings. Don't adjust layer heights. Measure again for new 3D features;
  if you still see flicker, record the layers, view and angle so it can be reproduced.

## Phase 7: Layer browser

- [ ] **7.1 Curated catalog (M).** Search GIBS layers with previews, dates and source details. Save
  added layers separately from the built-in list.
- [ ] **7.2 Add by URL (L).** Support XYZ, WMTS and WMS first; consider ArcGIS and GeoJSON later.
  Check projection, zoom levels, time support, attribution and browser access before adding.
- [ ] **7.3 Import and export (S).** Share saved layer setups as files, without keys.

**Security:** load custom URLs directly in the browser where possible, and treat their text as
untrusted. If the relay must fetch them, use an approved host list, block private network addresses
(including after redirects) and limit size and time. It must not become an open proxy. Never put
keys in saved layers.

**Done when:** a catalog layer and a custom WMS layer can be added, reordered, reloaded and removed,
and a broken source can't stop the app from loading.

## Phase 8: Harder data

Decide what each layer should mean, then approve its source before building. Dropping one is fine.

| # | Note | What needs deciding | Suggested first step |
| --- | --- | --- | --- |
| 8.1 | Crime | No consistent worldwide incident data; definitions and reporting differ | National rates, or one city; no cross-border rankings or precise home locations |
| 8.2 | Wealth | Income, GDP, poverty or assets? | Choose one measure, then use dated national data before finer estimates |
| 8.3 | Terrorist attacks | Definitions vary; general conflict data isn't the same thing | Compare sources' definitions and terms. ACLED needs registration and has reuse limits 🔎; GTD and UCDP ❔ |
| 8.4 | Military deployments | Public information is often old or uncertain | Dated, sourced, country-level summaries; no live unit tracking |
| 8.5 | No-fly zones outside the US | Rules are split between authorities and change often | Add one authority at a time, with expiry times; never for navigation |
| 8.6 | Road traffic | Live data is usually paid, limited by licence or local | Choose one region or provider and set a cost limit |
| 8.7 | Worldwide tides | Needs a model, not just stations | Review model licences, accuracy and data size |
| 8.8 | Sediment | Riverborne, seafloor or coastal water? | Pick one. For coastal water, look for suspended-sediment data; chlorophyll isn't a substitute |
| 8.9 | Rainfall averages and worldwide drought | Baseline period and drought index | Choose a climate dataset and index ❔. Current satellite rain already exists |
| 8.10 | Logging operations | Satellites show forest loss, not its cause or legality | Combine disturbance (2.9) with official permits for one country |
| 8.11 | Lidar | Very large files, with patchy coverage | Show coverage first, then one streamed area |
| 8.12 | Tectonic plate movement | Plate boundaries exist; which motion model and reference frame? | Add labelled arrows with speeds from one published model ❔ |

8.12 has the clearest scope. Once a model is chosen it could move up to phase 2.

## Rules for every new layer

1. Record the source, licence, attribution, coverage, update rate and history before coding.
2. Choose browser or relay access, and protect keys and request limits.
3. Show the data's date. Treat missing, old and zero values differently.
4. Support Globe, Flat and Atlas, or clearly say what isn't supported. **Atlas doesn't currently draw
   raster, gridded-field or terrain layers**, so quick raster layers won't show there. Confirm this
   in the app and decide whether to fix it before phase 2 adds more.
5. Add a legend, offline tests and a live check (unless the provider discourages automated checks).
6. Compare performance with the phase 1 baseline once it exists, then update `README.md` and `SERVICES.md`.

Some current sources are **non-commercial only**: Global Fishing Watch and Sentinel-2 cloudless. If
this might become a public or commercial product, review all source terms first. The CARTO base map
should also move to its free API key before they require one.

## Decisions for you

None of these block phase 0.

1. **Personal or public?** This affects licences, hosting and phases 4, 7 and 8. *Assumed: personal
   and non-commercial.*
2. **Keep the relay always on?** Only this gives continuous history. *Recommended before relying on
   long aircraft or ship playback.*
3. **How much history should be stored?** *Recommended: keep the current limits until playback
   shows how much is useful.*
4. **Pay for any data?** *Assumed: no.*
5. **What should the phase 8 topics mean?** Decide one at a time, when you reach it.

## Where each note went

**Done** = already in the app · **Partial** = some of it exists · **Open** = not started

### Bugs and debug
| Note | Status | Roadmap |
| --- | --- | --- |
| Globe-fixed wind trails (debug option) | Open | 6.3 |
| Z-fighting | Done, using draw order and depth settings instead of heights | 6.4 (checks only) |
| Performance issues | Partial: idle Atlas and zoom improved | 1.2, 1.3 |
| Debug menu | Open: only a dev console object and the relay admin page | 1.1 |
| Test suite | Done: all offline tests pass; no browser tests | 1.5 |

### Stuff to add
| Note | Status | Roadmap |
| --- | --- | --- |
| Rivers | Open as its own layer | 2.7 |
| Sediment | Open | 8.8 |
| Dams | Open | 2.1 |
| Tides | Open | 2.10, 8.7 |
| Tectonic plate movement | Partial: boundaries only | 8.12 |
| Traffic | Partial: aircraft and ships; no road traffic | 8.6 |
| Crime | Open | 8.1 |
| Wealth | Open | 8.2 |
| Flock cameras | Open | 4.3 |
| Public cameras | Open | 4.3 |
| Radio stations | Open | 2.11 |
| Terrorist attacks | Open | 8.3 |
| Military bases | Open | 4.3 |
| Oil refineries | Open | 4.3 |
| Key industry | Open | 4.3 |
| Mines | Open | 4.3 (first dataset) |
| Farmland | Open | 2.2 |
| Special government areas | Open | 4.3 |
| Rainfall averages and droughts | Partial: current satellite rain only | 2.4, 2.5, 8.9 |
| Datacenters | Open | 4.3 |
| Radiation | Open | 2.13 |
| Ferries | Partial: included with passenger ships | 4.3 |
| Trains | Open | 4.3 |
| Shipping lanes | Partial: weekly vessel traffic | 4.3 |
| No-fly zones | Open | 2.12, 8.5 |
| Disputed territory | Open as its own layer | 2.8 |
| Logging operations | Open | 2.9, 8.10 |
| Lidar data | Open | 8.11 |
| Archaeological sites | Open | 4.3 |
| Latitude and longitude overlays | Done: grid, special parallels and meridians | – |
| Light pollution | Partial: fixed 2016 night lights | 2.3 |
| Military deployments | Open | 8.4 |
| Coral reefs | Open | 4.3 |
| Shipwrecks | Open | 4.3 |
| Exaggerated heightmap with normal map | Partial: fixed 1.5× terrain and separate hillshade | 6.1 |
| Exaggerated gravity anomaly height | Partial: flat colour layer only | 6.2 |
| Weather radar | Done: RainViewer | 2.6 (optional US detail) |
| Layer browser | Open | 7 |
| Orientation, scale and spacecraft on the Sun and other worlds | Done | 0 |

### Playback
| Note | Status | Roadmap |
| --- | --- | --- |
| Choose data, timeframe and speed in the existing menus | Open: single-time selection and some archives exist | 3 |

### Other planets
| Note | Status | Roadmap |
| --- | --- | --- |
| More imagery sources | Partial: USGS mission maps | 5.4 |
| Latest from space agencies | Open | 5.4 |
| Rover paths | Open: landing sites only | 5.2 |
| Lander and orbiting satellite paths | Partial: landing sites and ±1 h orbiter tracks | 0, 5.3 |
| Historical data | Open | 5.6 |
| Detailed place names | Partial: short lists | 5.1 |
| Magnetic, temperature, radio | Partial: all the planets and the Moon done | 5.5 |
| Rings and moons | Partial: 14 moons, the giant planets and their main rings; no view of moons in orbit | 5.7 |

### The Sun
| Note | Status | Roadmap |
| --- | --- | --- |
| Latest imagery | Done | – |
| Different bands | Done: 14 channels | – |
| Sunspots | Done: visible-light imagery and numbered regions | – |
| Activity history | Partial: recorded and viewable one time at a time; no charts | 5.8 |
| Magnetic field | Done: surface magnetogram | 5.9 (optional 3D model) |

## Research links

These came up in searches; only the results were read. Open each source and check its terms before using it.

- [OSM tag for licence-plate cameras](https://wiki.openstreetmap.org/wiki/Tag:surveillance:type=ALPR) · [DeFlock](https://github.com/FoggedLens/deflock)
- [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API)
- [Tang & Werner mining footprint](https://zenodo.org/records/6806817) · [Maus et al. mining paper](https://link.springer.com/10.1038/s41597-022-01547-4)
- [World Bank ship density](https://datacatalog.worldbank.org/search/dataset/0037580)
- [ACLED terms](https://acleddata.com/eula)
