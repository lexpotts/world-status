// Live contract tests: hit the real upstream services once each and check that what the app
// relies on still exists — layer names, file paths, JSON fields, CSV columns.
// Run with `npm run test:live`. Not part of `npm test` (network, slow, and some services
// rate-limit). Deliberately NOT tested here: OpenSky (costs daily credits) and CelesTrak
// (blocks IPs that re-download within 2 h; the relay keeps a disk copy instead).
import { beforeAll, describe, expect, test } from 'vitest';
import { BORDER_SOURCE_LAYER, REPLACED_BORDERS } from '../../src/borders';
import { gibsSources } from '../../shared/gibs-layers.mjs';
import { LAYERS } from '../../src/layers';
import { BODIES , CLOSEUPS } from '../../src/planets';
import type { Ctx, RasterDef } from '../../src/types';
import { decodeGrib2 } from '../../server/grib2.mjs';
import { gunzipSync } from 'node:zlib';
import { FEEDS, normalizeRows } from '../../server/feeds.mjs';
import { usRadar } from '../../src/layers';
import { parseAirframe, parseRoute } from '../../server/flights.mjs';
import { ACARTIA_URL, inatUrl, parseReports, parseSightings, parseTags, SIGHTING_TAXA } from '../../server/marine.mjs';

const UA = { headers: { 'User-Agent': 'world-status contract tests' } };
const getText = async (u: string) => { const r = await fetch(u, UA); expect(r.ok, `${r.status} ${u}`).toBe(true); return r.text(); };
const getJson = async (u: string) => JSON.parse(await getText(u));
/** True if the URL serves a PNG or JPEG (sniffed from the bytes: ArcGIS labels tiles octet-stream). */
const isImage = async (u: string) => {
  const r = await fetch(u, UA);
  const b = new Uint8Array(await r.arrayBuffer());
  const png = b[0] === 0x89 && b[1] === 0x50, jpg = b[0] === 0xff && b[1] === 0xd8;
  return r.ok && (png || jpg) ? true : `${r.status} ${r.headers.get('content-type')} ${u}`;
};
const ctx = (time: Date | null): Ctx => ({
  date: (time ?? new Date(Date.now() - 86400_000)).toISOString().slice(0, 10), time, now: time ?? new Date(),
  selection: null, select: () => {}, layerData: () => undefined,
});

describe('NASA GIBS', () => {
  let ids = new Set<string>();
  beforeAll(async () => {
    const caps = await getText('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml');
    ids = new Set([...caps.matchAll(/<ows:Identifier>([^<]+)<\/ows:Identifier>/g)].map((m) => m[1]));
  });

  test('every GIBS layer the app requests still exists', async () => {
    const used = new Set<string>();
    for (const r of LAYERS.filter((l): l is RasterDef => l.kind === 'raster')) {
      for (const t of [null, new Date(Date.now() - 2 * 86400_000)]) {
        let urls: string[];
        try { urls = await r.tiles(ctx(t)); } catch { continue; } // non-GIBS async layers (radar)
        for (const u of urls) { const m = u.match(/gibs\.earthdata\.nasa\.gov\/wmts\/epsg3857\/best\/([^/]+)\//); if (m) used.add(m[1]); }
      }
    }
    expect(used.size).toBeGreaterThan(10);
    expect([...used].filter((id) => !ids.has(id)), 'renamed or retired GIBS layers').toEqual([]);
  });

  test('a dated tile actually serves an image, from the usual satellite or its stand-in', async () => {
    const day = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
    const tiles = await Promise.all(gibsSources('truecolor').map(([layer, level]) =>
      isImage(`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${day}/GoogleMapsCompatible_Level${level}/2/1/1.jpg`)));
    expect(tiles).toContain(true);
  });
});

describe('USGS Astrogeology planetary maps', () => {
  test.each(BODIES.filter((b) => b.map).map((b) => [b.name, b] as const))('%s: every base map layer is still published', async (_n, b) => {
    const caps = await getText(`https://planetarymaps.usgs.gov/cgi-bin/mapserv?map=/maps/${b.map}.map&SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`);
    const names = new Set([...caps.matchAll(/<Name>([^<]+)<\/Name>/g)].map((m) => m[1]));
    expect(b.layers.map((l) => l.id).filter((id) => !names.has(id))).toEqual([]);
  });
});

describe('NOAA', () => {
  test('SWPC aurora, Kp, solar wind, X-rays and scales keep their fields', async () => {
    const aurora = await getJson('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json');
    expect(aurora['Forecast Time']).toBeTruthy();
    expect(aurora.coordinates[0]).toHaveLength(3);
    const kp = await getJson('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
    expect(kp.at(-1)).toHaveProperty('time_tag');
    expect(kp.at(-1)).toHaveProperty('Kp');
    const wind = await getJson('https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json');
    expect(wind[0]).toHaveProperty('proton_speed');
    expect(wind[0]).toHaveProperty('active');
    const mag = await getJson('https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json');
    expect(mag[0]).toHaveProperty('bz_gsm');
    const xr = await getJson('https://services.swpc.noaa.gov/json/goes/primary/xrays-7-day.json');
    expect(xr.some((r: any) => r.energy === '0.1-0.8nm')).toBe(true);
    const cycle = await getJson('https://services.swpc.noaa.gov/json/solar-cycle/observed-solar-cycle-indices.json');
    expect(cycle.length).toBeGreaterThan(3300); expect(cycle.at(-1).ssn).toBeGreaterThanOrEqual(0);
    expect((await getJson('https://services.swpc.noaa.gov/json/solar-cycle/predicted-solar-cycle.json')).at(-1)).toHaveProperty('predicted_ssn');
    expect(Array.isArray(await getJson('https://services.swpc.noaa.gov/json/goes/primary/xray-flares-7-day.json'))).toBe(true);
    const scales = await getJson('https://services.swpc.noaa.gov/products/noaa-scales.json');
    expect(scales['0']).toHaveProperty('G');
  });

  test('NOMADS still serves GFS 1° wind that our decoder can read', async () => {
    const d = new Date(Date.now() - 86400_000);
    const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
    const url = `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${ymd}%2F00%2Fatmos&file=gfs.t00z.pgrb2.1p00.f000&var_UGRD=on&var_VGRD=on&lev_10_m_above_ground=on`;
    const buf = Buffer.from(await (await fetch(url, UA)).arrayBuffer());
    expect(buf.toString('latin1', 0, 4)).toBe('GRIB');
    const msgs = decodeGrib2(buf);
    expect(msgs.map((m: any) => m.parameter).sort()).toEqual([2, 3]);
  });

  test('NCEI global temperature series and NSIDC sea ice CSV keep their formats', async () => {
    const y = new Date().getUTCFullYear();
    const t = await getJson(`https://www.ncei.noaa.gov/access/monitoring/climate-at-a-glance/global/time-series/globe/land_ocean/1/0/1850-${y}/data.json`);
    const first = Object.values(t.data)[0] as any;
    expect(first.departure ?? first.anomaly).toBeTypeOf('number');
    const csv = await getText('https://noaadata.apps.nsidc.org/NOAA/G02135/north/daily/data/N_seaice_extent_daily_v4.0.csv');
    expect(csv.split('\n')[0].replace(/\s/g, '')).toBe('Year,Month,Day,Extent,Missing,SourceData');
  });

  test('EMAG2 magnetic anomaly renders tiles', async () => {
    expect(await isImage('https://gis.ngdc.noaa.gov/arcgis/rest/services/EMAG2v3/ImageServer/exportImage?bbox=0,0,2000000,2000000&bboxSR=3857&imageSR=3857&size=256,256&format=png&f=image')).toBe(true);
  });
});

describe('hazards', () => {
  test('USGS earthquakes: live feed and historical query', async () => {
    const live = await getJson('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson');
    expect(live.features[0].properties).toHaveProperty('mag');
    const past = await getJson('https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=6&starttime=2011-03-10&endtime=2011-03-12');
    expect(past.features.some((f: any) => f.properties.mag >= 9)).toBe(true); // Tōhoku
  });

  test('NASA FIRMS public CSVs keep the columns the relay reads', async () => {
    const r = await fetch('https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv', UA);
    const head = (await r.text()).split('\n')[0].split(',');
    for (const c of ['latitude', 'longitude', 'frp', 'acq_date', 'acq_time', 'daynight', 'confidence', 'bright_ti4']) expect(head).toContain(c);
  });

  test('NASA EONET events have dated geometry', async () => {
    const e = await getJson('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=5');
    expect(e.events[0].geometry[0]).toHaveProperty('date');
    expect(e.events[0].categories[0]).toHaveProperty('id');
  });

  test('Smithsonian GVP volcano and eruption fields', async () => {
    const wfs = (t: string) => `https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=1.0.0&request=GetFeature&typeName=GVP-VOTW:${t}&outputFormat=application/json&maxFeatures=1`;
    const v = (await getJson(wfs('Smithsonian_VOTW_Holocene_Volcanoes'))).features[0].properties;
    for (const k of ['Volcano_Number', 'Volcano_Name', 'Primary_Volcano_Type', 'Last_Eruption_Year', 'Country']) expect(v).toHaveProperty(k);
    const e = (await getJson(wfs('E3WebApp_Eruptions1960'))).features[0].properties;
    for (const k of ['VolcanoNumber', 'StartDateYear', 'EndDateYear', 'ContinuingEruption', 'ExplosivityIndexMax']) expect(e).toHaveProperty(k);
  });
});

describe('the Sun', () => {
  test('Helioviewer: closest image has a date and the spacecraft distance', async () => {
    const d = await getJson(`https://api.helioviewer.org/v2/getClosestImage/?date=${new Date().toISOString().slice(0, 19)}Z&sourceId=10`);
    expect(d.date).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(d.dsun).toBeGreaterThan(1.4e11);
  });
  test('Helioviewer: screenshot returns an image', async () => {
    expect(await isImage(`https://api.helioviewer.org/v2/takeScreenshot/?date=2024-05-10T17:00:00Z&imageScale=8&layers=%5B19,1,100%5D&x0=0&y0=0&width=256&height=256&display=true&watermark=false`)).toBe(true);
  });
  test('NOAA active regions and 10.7 cm flux keep their fields', async () => {
    const regions = await getJson('https://services.swpc.noaa.gov/json/solar_regions.json');
    expect(regions[0]).toHaveProperty('observed_date');
    expect(regions.some((r: any) => typeof r.latitude === 'number' && typeof r.longitude === 'number')).toBe(true);
    const f = await getJson('https://services.swpc.noaa.gov/json/f107_cm_flux.json');
    expect(f[0].flux).toBeGreaterThan(50);
  }, 30_000); // NOAA's file server is sometimes slow
});

describe('lightning WMS', () => {
  const world = '-20037508,-20037508,20037508,20037508';
  const url = (id: string, t: Date | null) =>
    ((LAYERS.find((l) => l.id === id) as RasterDef).tiles(ctx(t)) as string[])[0].replace('{bbox-epsg-3857}', world);
  test.each([
    ['EUMETSAT MTG LI, live', () => isImage(url('lightning-mtg', null))],
    ['EUMETSAT MTG LI, archive', () => isImage(url('lightning-mtg', new Date('2025-07-15T14:00:00Z')))],
    ['NOAA nowCOAST, live', () => isImage(url('lightning-americas', null))],
    ['NOAA nowCOAST, 2 h ago', () => isImage(url('lightning-americas', new Date(Date.now() - 2 * 3600_000)))],
  ] as const)('%s', async (_n, check) => {
    expect(await check()).toBe(true);
  });
});

describe('ozone', () => {
  test('GFS still offers total ozone in Dobson units', async () => {
    const d = new Date(Date.now() - 12 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');
    const r = await fetch(`https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${d}%2F00%2Fatmos&file=gfs.t00z.pgrb2.1p00.f000&var_TOZNE=on&all_lev=on`, UA);
    const m = [decodeGrib2(Buffer.from(await r.arrayBuffer()))].flat().find((x: any) => x.category === 14 && x.parameter === 0) as any;
    expect(m.values.length).toBe(360 * 181);
    expect(Math.min(...m.values)).toBeGreaterThan(60);
    expect(Math.max(...m.values)).toBeLessThan(700);
  }, 60_000);
});

describe('marine life', () => {
  test('TOPP tags: columns and 0-360 longitudes still parse', async () => {
    const csv = await getText('https://coastwatch.pfeg.noaa.gov/erddap/tabledap/gtoppAT.csv0?commonName,toppID,isDrifter,time,longitude,latitude,LC&commonName=%22Whale%20Shark%22');
    const animals = parseTags(csv);
    expect(animals.length).toBeGreaterThan(0);
    expect(animals[0].group).toBe('shark');
  }, 60_000);
  test('iNaturalist: taxon ids and sighting fields', async () => {
    const taxa = await getJson(`https://api.inaturalist.org/v1/taxa/${SIGHTING_TAXA.whales},${SIGHTING_TAXA.sharks}`);
    expect(taxa.results.map((t: any) => t.name).sort()).toEqual(['Cetacea', 'Selachii']);
    const rows = parseSightings((await getJson(inatUrl('whales', '2026-06-01', '2026-06-03'))).results);
    expect(rows.length).toBeGreaterThan(0);
  }, 30_000);
  test('Acartia: open endpoint still lists positions', async () => {
    const list = await getJson(ACARTIA_URL);
    expect(Array.isArray(list)).toBe(true);
    if (list.length) expect(parseReports(list).length).toBeGreaterThan(0);
  }, 30_000);
});

describe('point feeds', () => {
  // How many rows each source should have on any normal day, and the fields its layer can't do without.
  const EXPECT: Record<string, [number, string[]]> = {
    military: [5, ['altM', 'type']], trains: [20, ['operator', 'country']], stations: [3000, ['tempC', 'kn']], ocean: [800, ['kind']], sigmets: [1, ['hazard', 'ring']],
    'flight-limits': [5, ['ring', 'notam', 'kind']], radio: [2000, ['stations', 'n']],
    alerts: [0, []], rivers: [5000, ['status', 'level', 'flood']], air: [3000, ['pm25']], sondes: [1, ['altM']], disasters: [1, ['level', 'kind']], fireballs: [800, ['kt']], plants: [15000, ['fuel', 'mw']], cables: [500, ['lines', 'color']], waterways: [250, ['lines']], disputed: [15, ['ring', 'claim']], launches: [5, ['status']], waves: [80, ['waveM', 'periodS']], tides: [150, ['aboveM', 'rate', 'toFloodM']], radiation: [1500, ['usv', 'country']], tsunami: [1, ['level', 'link', 'mag']], 'past-tsunamis': [1500, ['cause', 'mag', 'part']], 'past-quakes': [1900, ['deaths', 'mag']], 'volcano-alerts': [1, ['color', 'level', 'link']],
  };
  test('every feed has an expectation here', () => expect(Object.keys(EXPECT).sort()).toEqual(Object.keys(FEEDS).sort()));
  test.concurrent.each(Object.entries(EXPECT))('%s: loads, with its fields', async (id, [least, fields]) => {
    const get = async (u: string) => { const r = await fetch(u, { headers: { 'User-Agent': 'world-status contract tests', 'Digitraffic-User': 'contract-tests' }, signal: AbortSignal.timeout(45_000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r; };
    const deps = { get, gunzip: async (r: Response) => gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8'), cached: (_k: string, _t: number, f: () => unknown) => f(), t: undefined };
    const rows = normalizeRows(await (FEEDS as any)[id].load(deps)) as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThanOrEqual(least);
    for (const f of rows.length ? fields : []) expect(rows.filter((r) => r[f] != null).length / rows.length, `${id}.${f} mostly missing`).toBeGreaterThan(0.3);
  }, 60_000);
});

test('adsbdb: route and airframe fields', async () => {
  expect(parseRoute(await getJson('https://api.adsbdb.com/v0/callsign/DLH400'))).toMatchObject({ from: { code: 'FRA' }, to: { code: 'JFK' } });
  expect(parseAirframe(await getJson('https://api.adsbdb.com/v0/aircraft/3c4b28'))).toMatchObject({ reg: 'D-ABYH' });
}, 30_000);

describe('US radar from Iowa State', () => {
  test.concurrent.each([null, new Date('2026-12-20T12:03Z'), new Date('2013-06-01T12:00Z'), new Date('2005-08-29T12:00Z'), new Date('1995-03-01T00:00Z')])('picture for %s', async (t) => {
    const r = await fetch(`https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::USCOMP-${usRadar(t, Date.now())}/4/3/6.png`);
    expect(r.status).toBe(200); expect(r.headers.get('content-type')).toBe('image/png'); expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(300);
  }, 40_000);
});

describe('tiles from other providers', () => {
  test.each([
    ['RainViewer index', async () => { const j = await getJson('https://api.rainviewer.com/public/weather-maps.json'); return !!(j.host && j.radar.past.length) || 'bad index'; }],
    ['Terrain (AWS terrarium)', () => isImage('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/2/1/1.png')],
    ['Sentinel-2 cloudless (EOX)', () => isImage('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/2/1/1.jpg')],
    ['Gravity (Sandwell, ArcGIS Online)', () => isImage('https://tiles.arcgis.com/tiles/88mIwDZh83jRAEnx/arcgis/rest/services/Sandwell_Free_Air_Gravity_Anomalies2/MapServer/tile/2/1/1')],
    ['Ice flow (ITS_LIVE)', () => isImage('https://glacierflow.nyc3.digitaloceanspaces.com/webmaps/vel_map/3/2/0.png')],
    ['CARTO dark basemap style', async () => { const j = await getJson('https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'); if (j.version !== 8) return 'bad style'; const ids = j.layers.filter((l: any) => l['source-layer'] === BORDER_SOURCE_LAYER).map((l: any) => l.id); return REPLACED_BORDERS.every((id) => ids.includes(id)) || `border layers changed: ${ids}`; }],
  ] as const)('%s', async (_n, check) => {
    expect(await check()).toBe(true);
  });
});

test('NASA rover maps: a picture in the middle of every close-up, at its widest and sharpest', async () => {
  for (const c of CLOSEUPS.mars) for (const z of [c.min, c.max]) {
    const [w, so, e, n] = c.bounds, lon = c.id === 'jezero' ? 77.3225 : (w + e) / 2, lat = c.id === 'jezero' ? 18.4973 : (so + n) / 2, k = 2 ** z;
    const x = Math.floor(((lon + 180) / 360) * k), y = k - 1 - Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * k);
    const r = await fetch(c.tiles.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`), { headers: { Origin: 'http://localhost:5173' }, signal: AbortSignal.timeout(20_000) });
    expect(r.status, `${c.id} at zoom ${z}`).toBe(200); expect(r.headers.get('access-control-allow-origin')).toBe('*');
  }
}, 60_000);
