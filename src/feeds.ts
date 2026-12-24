import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { AtlasLine, Ctx, DeckDef, RGBA } from './types';
import { esc, fmt, json, legendRamp, ramp } from './util';

// Layers drawn from the relay's point feeds (server/feeds.mjs). Every feed answers with the same kind of
// rows, so a layer here is only its words, colors and hover text.

const HOUR = 3600_000, DAY = 24 * HOUR;
type XY = [number, number];
export interface Row { id: string; lon: number; lat: number; t: number | null; name: string; ring?: XY[]; lines?: XY[][]; until?: number; [k: string]: any }
export interface Feed { feed: string; time: number; rows: Row[]; recorded?: boolean }

const css = (c: RGBA) => `rgb(${c.slice(0, 3)})`;
const chips = (list: [RGBA, string][], extra = '') => `<div class="chips">${list.map(([c, l]) => `<span><i style="background:${css(c)}"></i>${l}</span>`).join('')}${extra}</div>`;
const stamp = (t?: number | null) => (t == null ? 'time not given' : `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
const day = (t?: number | null) => (!Number.isFinite(t ?? NaN) ? 'date not given' : new Date(t!).toISOString().slice(0, 10));
export function since(ms: number) {
  if (!Number.isFinite(ms)) return 'at an unknown time';
  const a = Math.abs(ms), s = a < 90_000 ? `${Math.round(a / 1000)} s` : a < 90 * 60_000 ? `${Math.round(a / 60_000)} min` : a < 2 * DAY ? `${Math.round(a / HOUR)} h` : a < 700 * DAY ? `${fmt(Math.round(a / DAY))} days` : `${fmt(Math.round(a / 365.25 / DAY))} years`;
  return ms < 0 ? `in ${s}` : `${s} ago`;
}
const point = (deg: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];

/** An outline with points every degree or so (the globe would cut corners), split where it crosses ±180°. */
export function outline(ring: XY[], open = false): XY[][] {
  const out: XY[][] = [];
  let cur: XY[] = [];
  const w = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
  for (let i = 0; i < ring.length - (open ? 1 : 0); i++) {
    const [x0, y0] = ring[i], next = ring[(i + 1) % ring.length], dx = w(next[0] - x0), dy = next[1] - y0;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    if (!dx && !dy) continue;
    for (let k = 0; k <= n; k++) {
      const p: XY = [w(x0 + (dx * k) / n), y0 + (dy * k) / n], prev = cur[cur.length - 1];
      if (prev && prev[0] === p[0] && prev[1] === p[1]) continue;
      if (prev && Math.abs(p[0] - prev[0]) > 180) { // cross exactly on the line, on both sides
        const side = Math.sign(prev[0]) || 1, step = Math.abs(w(p[0] - prev[0])), f = step ? (180 - Math.abs(prev[0])) / step : 0, lat = prev[1] + (p[1] - prev[1]) * f;
        cur.push([side * 180, lat]); out.push(cur); cur = [[-side * 180, lat]];
      }
      cur.push(p);
    }
  }
  if (cur.length > 1) out.push(cur);
  return out.filter((p) => p.length > 1);
}

interface Spec {
  id: string; feed: string; name: string; group: string; desc: string; source: { label: string; url: string }; history: string; legend: string; refreshMs: number;
  count: (rows: Row[]) => string;
  color: (r: Row, now: number) => RGBA;
  size?: (r: Row, now: number) => number;
  tip: (r: Row, now: number) => string;
  /** Rows to show at the selected moment, for feeds that send more than that. */
  pick?: (rows: Row[], now: number) => Row[];
  link?: (r: Row) => string | null;
  /** A click opens the row's card (renderSelection in main.ts) instead of a page. */
  opens?: boolean;
  /** Outlined circles: things that are places or areas rather than single spots. */
  hollow?: boolean;
  /** Only the lines or outlines, without a dot in the middle. */
  noDot?: boolean;
  width?: number;
}
const outlines = new WeakMap<Row, XY[][]>();
const outlineOf = (r: Row) => { let o = outlines.get(r); if (!o) outlines.set(r, (o = r.lines ? r.lines.flatMap((l) => outline(l, true)) : outline(r.ring!))); return o; };

export function feedLayer(s: Spec): DeckDef<Feed> {
  const shown = (d: Feed, ctx: Ctx) => (s.pick ? s.pick(d.rows, ctx.now.getTime()) : d.rows);
  const size = s.size ?? (() => 4);
  return {
    id: s.id, name: s.name, group: s.group, kind: 'deck', desc: s.desc, source: s.source, history: s.history, legend: s.legend, refreshMs: s.refreshMs,
    load: (ctx) => json<Feed>(`/api/feed?id=${s.feed}${ctx.time ? `&time=${ctx.time.toISOString()}` : ''}`),
    count: (d, now) => s.count(s.pick ? s.pick(d.rows, now) : d.rows),
    render: (d, ctx) => {
      const now = ctx.now.getTime(), tick = Math.floor(now / 600_000), rows = shown(d, ctx), areas = rows.filter((r) => r.ring || r.lines);
      const click = ({ object }: any) => { const r = object?.r ?? object, u = r && s.link?.(r); if (r && s.opens) ctx.select(s.id, r.id); else if (u) window.open(u, '_blank', 'noopener'); return true; };
      const a = (c: RGBA, k: number): RGBA => [c[0], c[1], c[2], Math.round(c[3] * k)];
      return [
        ...(areas.length ? [new PathLayer<{ r: Row; path: XY[] }>({
          id: `${s.id}:area`, data: areas.flatMap((r) => outlineOf(r).map((path) => ({ r, path }))), pickable: true, onClick: click,
          getPath: (x) => x.path, getColor: (x) => s.color(x.r, now), getWidth: s.width ?? 1.6, widthUnits: 'pixels', updateTriggers: { getColor: tick },
        })] : []),
        ...(s.noDot ? [] : [new ScatterplotLayer<Row>({
          id: s.id, data: rows, pickable: true, onClick: click, stroked: true, radiusUnits: 'pixels', lineWidthUnits: 'pixels',
          getPosition: (r) => [r.lon, r.lat], getRadius: (r) => size(r, now), getLineWidth: s.hollow ? 1.5 : 0.8,
          getFillColor: (r) => (s.hollow ? a(s.color(r, now), 0.35) : s.color(r, now)), getLineColor: (r) => (s.hollow ? s.color(r, now) : [10, 15, 25, 200]),
          updateTriggers: { getFillColor: tick, getLineColor: tick, getRadius: tick },
        })]),
      ];
    },
    atlas: function* (d, ctx) { const now = ctx.now.getTime(); if (!s.noDot) for (const r of shown(d, ctx)) yield { lon: r.lon, lat: r.lat, color: s.color(r, now), size: size(r, now) * 0.6 }; },
    atlasLines: (d, ctx) => shown(d, ctx).filter((r) => r.ring || r.lines).flatMap((r): AtlasLine[] => outlineOf(r).map((coords) => ({ coords, color: s.color(r, ctx.now.getTime()), width: (s.width ?? 1.6) * 0.75 }))),
    tooltip: (o, _d, now) => { const r: Row | undefined = o?.r ?? o; return r ? s.tip(r, now) + (s.link?.(r) ? '<br><span class="dim">click for the source’s page</span>' : '') : null; },
  };
}

const RELAY = (every: string, days: number) => `Recorded by this app every ${every} while it runs, kept ${days} days.`;
const dim = (s: string) => `<span class="dim">${s}</span>`;
const line = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');

// ---------------------------------------------------------------- moving things
const military = feedLayer({
  id: 'military', feed: 'military', name: 'Military aircraft', group: 'Movement',
  desc: 'Aircraft registered to armed forces that are broadcasting their position publicly right now, as marked by volunteers. Many military flights broadcast nothing, so an empty area doesn’t mean there are none.',
  source: { label: 'adsb.lol (ODbL)', url: 'https://www.adsb.lol/' }, history: RELAY('30 minutes', 90), refreshMs: 2 * 60_000,
  legend: chips([[[255, 196, 92, 255], 'in the air'], [[150, 150, 150, 255], 'on the ground']]),
  count: (r) => `${fmt(r.length)} aircraft`, color: (r) => (r.ground ? [150, 150, 150, 220] : [255, 196, 92, 255]), size: () => 4.5,
  link: (r) => `https://globe.adsb.lol/?icao=${encodeURIComponent(r.id)}`,
  tip: (r, now) => `<b>${esc(r.name)}</b> ${dim(esc(line(r.type, r.reg !== r.name && r.reg)))}<br>${line(r.ground ? 'on the ground' : r.altM != null && `${fmt(Math.round(r.altM * 3.281))} ft`, r.kn != null && `${Math.round(r.kn)} kt`, r.track != null && `heading ${point(r.track)}`)}<br>${dim(`position ${since(now - r.t!)}`)}`,
});
const trains = feedLayer({
  id: 'trains', feed: 'trains', name: 'Trains (US, Canada, Finland)', group: 'Movement',
  desc: 'Passenger trains reporting their position: Amtrak and VIA Rail in North America, and every GPS-tracked train in Finland. Few countries publish this without an account.',
  source: { label: 'Amtraker (unofficial); Fintraffic / digitraffic.fi, CC BY 4.0', url: 'https://www.digitraffic.fi/en/railway-traffic/' }, history: RELAY('30 minutes', 30), refreshMs: 60_000,
  legend: chips([[[110, 231, 183, 255], 'moving'], [[150, 160, 170, 255], 'stopped']]),
  count: (r) => `${fmt(r.length)} trains`, color: (r) => ((r.kmh ?? 0) > 2 ? [110, 231, 183, 255] : [150, 160, 170, 220]), size: () => 4,
  tip: (r, now) => `<b>${esc(r.name)}</b> ${dim(esc(r.operator ?? ''))}<br>${r.from && r.to ? `${esc(r.from)} to ${esc(r.to)}<br>` : ''}${line(r.kmh != null && `${Math.round(r.kmh)} km/h`, r.next && `next: ${esc(r.next)}`)}<br>${dim(`reported ${since(now - r.t!)}`)}`,
});
const sondes = feedLayer({
  id: 'sondes', feed: 'sondes', name: 'Weather balloons', group: 'Weather',
  desc: 'Radiosondes in flight, heard by volunteer ground stations. Most weather services launch twice a day around 00 and 12 UTC, so numbers rise and fall.',
  source: { label: 'SondeHub (CC BY-SA 2.0)', url: 'https://sondehub.org/' }, history: RELAY('hour', 60), refreshMs: 2 * 60_000,
  legend: chips([[[125, 211, 252, 255], 'rising'], [[251, 146, 60, 255], 'falling after bursting']]),
  count: (r) => `${fmt(r.length)} balloons`, color: (r) => ((r.climb ?? 0) >= 0 ? [125, 211, 252, 255] : [251, 146, 60, 255]), size: () => 5,
  link: (r) => `https://sondehub.org/${encodeURIComponent(r.id)}`,
  tip: (r, now) => `<b>${esc(r.name)}</b><br>${line(r.altM != null && `${(r.altM / 1000).toFixed(1)} km up`, r.climb != null && `${r.climb >= 0 ? 'rising' : 'falling'} ${Math.abs(r.climb)} m/s`, r.tempC != null && `${r.tempC} °C`)}<br>${line(r.ms != null && r.track != null && `drifting ${point(r.track)} at ${r.ms} m/s`)}<br>${dim(`heard ${since(now - r.t!)}`)}`,
});

// ---------------------------------------------------------------- measurements
const TEMP: [number, RGBA][] = [[-40, [190, 120, 255, 255]], [-20, [90, 110, 255, 255]], [0, [120, 210, 255, 255]], [15, [130, 220, 130, 255]], [28, [255, 190, 60, 255]], [40, [235, 50, 50, 255]]];
const FLIGHT: Record<string, string> = { VFR: 'good visibility', MVFR: 'limited visibility', IFR: 'poor visibility', LIFR: 'very poor visibility' };
const WX: [RegExp, string][] = [[/TS/, 'thunderstorm'], [/FC/, 'funnel cloud'], [/FZ(RA|DZ)/, 'freezing rain'], [/SN|SG/, 'snow'], [/PL|IC|GR|GS/, 'ice or hail'], [/RA/, 'rain'], [/DZ/, 'drizzle'], [/UP/, 'precipitation'], [/FG/, 'fog'], [/BR/, 'mist'], [/HZ/, 'haze'], [/FU/, 'smoke'], [/DU|SA|DS|SS|PO/, 'dust or sand'], [/VA/, 'volcanic ash'], [/SQ/, 'squalls']];
export const weatherWords = (wx?: string) => (wx ? WX.filter(([re]) => re.test(wx)).map(([, w]) => w).slice(0, 3).join(', ') : '');
const stations = feedLayer({
  id: 'stations', feed: 'stations', name: 'Weather stations', group: 'Weather',
  desc: 'Measured weather at about 5,000 airports worldwide, reported at least hourly at most of them: temperature, wind, pressure, visibility and what is falling. Real readings, unlike the model maps.',
  source: { label: 'NOAA Aviation Weather Center (METAR)', url: 'https://aviationweather.gov/' }, history: RELAY('3 hours', 60), refreshMs: 10 * 60_000,
  legend: legendRamp(TEMP.map(([, c]) => css(c)), ['−40 °C', '−20', '0', '15', '28', '40+']),
  count: (r) => `${fmt(r.length)} stations`, color: (r) => (r.tempC == null ? [140, 150, 160, 200] : ramp(TEMP, r.tempC)), size: (r) => (r.wx ? 4.2 : 3),
  tip: (r, now) => `<b>${r.tempC != null ? `${r.tempC} °C` : 'No temperature'}</b> ${esc(r.name)} ${dim(esc(r.id))}<br>${line(r.kn === 0 ? 'calm' : r.kn != null && `wind ${r.dir ? `from ${point(r.dir)} ` : ''}${Math.round(r.kn * 1.852)} km/h${r.gustKn ? `, gusts ${Math.round(r.gustKn * 1.852)}` : ''}`, r.hPa != null && `${fmt(Math.round(r.hPa))} hPa`)}<br>${line(weatherWords(r.wx), FLIGHT[r.cat], r.dewC != null && `dew point ${r.dewC} °C`)}<br>${dim(`measured ${since(now - r.t!)}`)}`,
});
const PLATFORM: Record<string, [RGBA, string]> = {
  drifter: [[90, 200, 250, 255], 'drifting buoys'], buoy: [[255, 214, 102, 255], 'anchored buoys'], ship: [[110, 231, 183, 255], 'ships'], float: [[196, 155, 255, 255], 'diving floats'],
  coast: [[176, 190, 197, 255], 'coast stations'], tsunami: [[255, 95, 95, 255], 'tsunami buoys'], robot: [[255, 138, 209, 255], 'robot vessels'], other: [[140, 150, 160, 255], 'other'],
};
const ocean = feedLayer({
  id: 'ocean-sensors', feed: 'ocean', name: 'Ocean buoys, floats & ships', group: 'Ocean & ice',
  desc: 'Where the ocean is being measured: every drifting buoy, anchored buoy, diving float, coast station and volunteer ship that reported in the last 12 hours, with its sea temperature and air pressure.',
  source: { label: 'NOAA Observing System Monitoring Center', url: 'https://www.osmc.noaa.gov/' }, history: RELAY('6 hours', 90), refreshMs: 30 * 60_000,
  legend: chips(Object.values(PLATFORM)),
  count: (r) => `${fmt(r.length)} reporting`, color: (r) => (PLATFORM[r.kind] ?? PLATFORM.other)[0], size: () => 3,
  tip: (r, now) => `<b>${r.sstC != null ? `Sea ${r.sstC.toFixed(1)} °C` : esc(r.type ?? 'Ocean station')}</b> ${dim(esc(line(r.type, r.id)))}<br>${line(r.hPa != null && `${r.hPa.toFixed(1)} hPa air pressure`, r.country && esc(r.country.toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase())))}<br>${dim(`reported ${since(now - r.t!)}`)}`,
});

const WAVE: [number, RGBA][] = [[0, [70, 90, 160, 255]], [1, [80, 170, 220, 255]], [2, [110, 220, 170, 255]], [4, [255, 220, 90, 255]], [6, [255, 130, 60, 255]], [10, [230, 50, 140, 255]]];
const waves = feedLayer({
  id: 'waves', feed: 'waves', name: 'Wave height at buoys', group: 'Ocean & ice',
  desc: 'Height of the waves measured by moored buoys, mostly around North America, with some in Europe, Asia and the tropics. It is the average of the highest third; single waves can be twice as high.',
  source: { label: 'NOAA National Data Buoy Center', url: 'https://www.ndbc.noaa.gov/' }, history: RELAY('3 hours', 90), refreshMs: 15 * 60_000,
  legend: legendRamp(WAVE.map(([, c]) => css(c)), ['0 m', '1', '2', '4', '6', '10+']),
  count: (r) => `${fmt(r.length)} buoys`, color: (r) => ramp(WAVE, r.waveM ?? 0), size: (r) => 3 + Math.min(5, (r.waveM ?? 0) * 0.7),
  link: (r) => `https://www.ndbc.noaa.gov/station_page.php?station=${encodeURIComponent(r.id)}`,
  tip: (r, now) => `<b>Waves ${r.waveM?.toFixed(1) ?? '?'} m</b> ${dim(esc(r.name))}<br>${line(r.periodS && `${r.periodS} s apart`, r.from != null && `coming from ${point(r.from)}`)}<br>${line(r.windMs != null && `wind ${Math.round(r.windMs * 3.6)} km/h`, r.seaC != null && `sea ${r.seaC} °C`, r.airC != null && `air ${r.airC} °C`)}<br>${dim(`measured ${since(now - r.t!)}`)}`,
});

const FLOOD: Record<string, [RGBA, string]> = { minor: [[255, 200, 60, 255], 'minor flooding'], moderate: [[255, 120, 50, 255], 'moderate flooding'], major: [[240, 50, 110, 255], 'major flooding'] };
const RISING: RGBA = [90, 200, 250, 255], FALLING: RGBA = [120, 130, 215, 255], TURNING: RGBA = [185, 200, 210, 255];
const tideColor = (r: Row): RGBA => FLOOD[r.flood]?.[0] ?? (r.rate == null || Math.abs(r.rate) < 0.05 ? TURNING : r.rate > 0 ? RISING : FALLING);
const tides = feedLayer({
  id: 'tides', feed: 'tides', name: 'Tides & coastal flooding', group: 'Ocean & ice',
  desc: 'Measured water level at about 200 tide gauges on the coasts of the US and its islands: rising or falling, how it compares with a usual high tide, and whether it has reached the local flood level. Readings are preliminary; follow local warnings, not this map.',
  source: { label: 'NOAA Tides & Currents', url: 'https://tidesandcurrents.noaa.gov/' }, history: RELAY('3 hours', 90), refreshMs: 20 * 60_000,
  legend: chips([[RISING, 'rising'], [FALLING, 'falling'], [TURNING, 'hardly moving'], ...Object.values(FLOOD)]),
  count: (r) => { const n = r.filter((x) => x.flood).length; return `${fmt(r.length)} gauges, ${n ? `${n} at flood level` : 'none at flood level'}`; },
  color: tideColor, size: (r) => (r.flood ? 7 : 4),
  link: (r) => `https://tidesandcurrents.noaa.gov/stationhome.html?id=${encodeURIComponent(r.id)}`,
  tip: (r, now) => `<b>${r.flood ? `${FLOOD[r.flood][1].replace(/^./, (c) => c.toUpperCase())} level` : r.rate == null ? 'Water level' : Math.abs(r.rate) < 0.05 ? 'Hardly moving' : r.rate > 0 ? 'Tide rising' : 'Tide falling'}</b> ${esc(r.name)}${r.state ? `, ${esc(r.state)}` : ''}${r.aboveM != null ? `<br>${Math.abs(r.aboveM).toFixed(2)} m ${r.aboveM < 0 ? 'below' : 'above'} a usual high tide` : ''}${r.toFloodM != null ? `<br>${r.toFloodM.toFixed(2)} m below the local flood level` : ''}${r.rate != null && Math.abs(r.rate) >= 0.05 ? `<br>${r.rate > 0 ? 'up' : 'down'} ${Math.round(Math.abs(r.rate) * 100)} cm an hour` : ''}<br>${dim(`measured ${since(now - r.t!)}`)}`,
});
const DOSE: [number, RGBA][] = [[0.05, [90, 130, 230, 255]], [0.1, [90, 210, 190, 255]], [0.2, [230, 220, 90, 255]], [0.5, [255, 130, 50, 255]], [1, [240, 40, 110, 255]]];
const radiation = feedLayer({
  id: 'radiation', feed: 'radiation', name: 'Background radiation', group: 'Air quality',
  desc: 'Gamma radiation outdoors, measured by the official warning networks of Germany (hourly) and Finland (every 10 minutes); other countries do not share theirs this openly. Natural levels are mostly 0.05 to 0.2 µSv/h, from space and from the ground: granite reads higher, snow cover lower, and rain can raise it for a few hours.',
  source: { label: 'BfS (Germany) and STUK / FMI (Finland)', url: 'https://odlinfo.bfs.de/' }, history: RELAY('6 hours', 365), refreshMs: 30 * 60_000,
  legend: legendRamp(DOSE.map(([, c]) => css(c)), ['0.05', '0.1', '0.2', '0.5', '1+ µSv/h']),
  count: (r) => `${fmt(r.length)} stations`, color: (r) => ramp(DOSE, r.usv ?? 0), size: (r) => (r.usv > 0.3 ? 6 : 3.2),
  tip: (r, now) => `<b>${r.usv != null ? `${r.usv.toFixed(2)} µSv/h` : 'No reading'}</b> ${line(esc(r.name), r.country && esc(r.country))}<br>${r.usv == null ? '' : r.usv <= 0.3 ? 'within the usual natural range' : 'above the usual natural range; one station alone is often a fault or a test'}${r.skyUsv != null ? `<br>${dim(`about ${r.skyUsv.toFixed(2)} of it from space`)}` : ''}<br>${dim(`measured ${since(now - r.t!)}`)}`,
});

// ---------------------------------------------------------------- hazards
const TSUNAMI: [RegExp, RGBA, string][] = [[/warning|threat/, [255, 50, 90, 255], 'warning'], [/advisory/, [255, 150, 50, 255], 'advisory'], [/watch/, [255, 225, 90, 255], 'watch'], [/./, [120, 200, 220, 255], 'information: usually no danger']];
const tsunamiOf = (r: Row) => TSUNAMI.find(([re]) => re.test(r.level))!;
const tsunami = feedLayer({
  id: 'tsunami', feed: 'tsunami', name: 'Tsunami bulletins', group: 'Hazards',
  desc: 'Bulletins from the two US tsunami warning centers, placed at the earthquake that set them off. Most say there is no danger. This app checks every 2 minutes and may miss some: never rely on it for safety. If the ground shakes long or hard near the coast, go uphill.',
  source: { label: 'NOAA / National Weather Service', url: 'https://www.tsunami.gov/' }, history: RELAY('hour', 365), refreshMs: 2 * 60_000,
  legend: chips(TSUNAMI.map(([, c, n]) => [c, n])), pick: (rows, now) => rows.filter((r) => now - (r.t ?? now) < 7 * 86400_000),
  count: (r) => `${fmt(r.length)} in the last week`, color: (r) => tsunamiOf(r)[1], size: (r) => (/info/.test(r.level) ? 6 : 10),
  link: (r) => r.link ?? null,
  tip: (r, now) => `<b>Tsunami ${esc(r.level)}</b> ${dim(since(now - r.t!))}<br>${r.mag != null ? `Magnitude ${r.mag} quake, ` : ''}${esc(r.name)}<br>${r.note ? `${esc(r.note.slice(0, 200))}<br>` : ''}${dim(esc(r.center))}`,
});
const HAZARD: Record<string, [RGBA, string]> = { TS: [[255, 92, 92, 255], 'thunderstorms'], TURB: [[255, 190, 70, 255], 'turbulence'], ICE: [[125, 211, 252, 255], 'icing'], VA: [[214, 130, 255, 255], 'volcanic ash'], MTW: [[160, 220, 130, 255], 'mountain waves'], TC: [[255, 95, 178, 255], 'tropical cyclone'] };
const hazardOf = (r: Row): [RGBA, string] => HAZARD[r.hazard] ?? [[190, 200, 210, 255], String(r.hazard ?? 'other hazard').toLowerCase()];
const flightLevel = (ft: number) => (ft ? `${fmt(ft)} ft` : 'the ground');
const sigmets = feedLayer({
  id: 'sigmets', feed: 'sigmets', name: 'Flight hazard warnings', group: 'Hazards', hollow: true,
  desc: 'Areas where aircraft are currently warned of thunderstorms, severe turbulence, icing, volcanic ash or cyclones (SIGMETs), from weather offices outside the United States. Not for flight planning.',
  source: { label: 'NOAA Aviation Weather Center', url: 'https://aviationweather.gov/gfa/' }, history: RELAY('hour', 90), refreshMs: 5 * 60_000,
  legend: chips(Object.values(HAZARD)), pick: (rows, now) => rows.filter((r) => (r.until ?? Infinity) >= now - 10 * 60_000),
  count: (r) => `${fmt(r.length)} warnings`, color: (r) => hazardOf(r)[0], size: () => 5,
  tip: (r, now) => `<b>${esc(r.severity === 'SEV' ? 'Severe ' : '')}${esc(hazardOf(r)[1])}</b><br>${esc(r.name)}<br>${r.topFt ? `${r.baseFt != null ? `${flightLevel(r.baseFt)} to ` : 'up to '}${fmt(r.topFt)} ft` : ''}<br>${dim(`${r.t! > now ? `starts ${since(now - r.t!)}` : `${r.until ? `until ${stamp(r.until)}` : ''}`}`)}`,
});
const LIMIT: [RegExp, RGBA, string][] = [
  [/vip/, [255, 80, 100, 255], 'a protected person'], [/hazard/, [255, 160, 60, 255], 'danger on the ground: fire, disaster'], [/space/, [190, 140, 255, 255], 'rocket launch or landing'],
  [/air ?show|sport|gathering|special/, [255, 225, 100, 255], 'events and special rules'], [/security/, [110, 190, 255, 255], 'security'], [/./, [190, 200, 210, 255], 'other'],
];
const limitOf = (r: Row) => LIMIT.find(([re]) => re.test(r.kind ?? 'other'))!;
/** Not yet begun, judged by the day (the source gives local dates). */
const ahead = (r: Row, now: number) => r.from != null && now < r.from;
const flightLimits = feedLayer({
  id: 'flight-limits', feed: 'flight-limits', name: 'Flight restrictions (US)', group: 'Hazards', hollow: true,
  desc: 'Areas in the United States where flying is limited for a time (TFRs), now or in the coming days. Fainter ones have not begun. Only those the FAA has drawn: about a third of its list has no shape. Heights, exact hours and exceptions are in the notice. Never use this for flying.',
  source: { label: 'US Federal Aviation Administration', url: 'https://tfr.faa.gov/' }, history: RELAY('6 hours', 365), refreshMs: 15 * 60_000,
  legend: chips(LIMIT.map(([, c, l]) => [c, l])), pick: (rows, now) => rows.filter((r) => r.lastDay == null || now < r.lastDay + 1.5 * DAY),
  count: (r) => `${fmt(new Set(r.map((x) => x.notam)).size)} restrictions`, size: () => 4,
  color: (r, now) => { const c = limitOf(r)[1]; return ahead(r, now) ? [c[0], c[1], c[2], 120] : c; }, link: (r) => (/^\d\/\d+$/.test(r.notam ?? '') ? `https://tfr.faa.gov/tfr3/?page=detail_${r.notam.replace('/', '_')}` : null),
  tip: (r, now) => `<b>${esc(r.name)}</b><br>flight restriction: ${esc(r.kind ?? 'reason not given')}<br>${r.from == null ? 'dates not given' : `${ahead(r, now) ? 'begins' : 'since'} ${day(r.from)}${r.lastDay != null ? `, last day ${day(r.lastDay)}` : ''}`}<br>${dim(`notice ${esc(r.notam ?? 'number not given')}`)}`,
});
const SEVERITY: Record<string, RGBA> = { Extreme: [255, 60, 130, 255], Severe: [255, 92, 60, 255], Moderate: [255, 190, 70, 255], Minor: [125, 211, 252, 255] };
const alerts = feedLayer({
  id: 'us-alerts', feed: 'alerts', name: 'Storm & flood warnings (US)', group: 'Hazards', hollow: true,
  desc: 'Warnings drawn around an exact area by the US National Weather Service: tornadoes, severe thunderstorms, flash floods, marine hazards. Alerts issued for whole counties or zones (heat, wind, winter weather) come without a shape and aren’t shown. Not for safety decisions.',
  source: { label: 'US National Weather Service', url: 'https://www.weather.gov/' }, history: RELAY('hour', 60), refreshMs: 2 * 60_000,
  legend: chips([[SEVERITY.Extreme, 'extreme'], [SEVERITY.Severe, 'severe'], [SEVERITY.Moderate, 'moderate'], [SEVERITY.Minor, 'minor']]), pick: (rows, now) => rows.filter((r) => (r.until ?? Infinity) >= now - 10 * 60_000),
  count: (r) => `${fmt(r.length)} warnings`, color: (r) => SEVERITY[r.severity] ?? [190, 200, 210, 255], size: () => 4,
  tip: (r) => `<b>${esc(r.name)}</b><br>${esc((r.area ?? '').slice(0, 140))}<br>${dim(r.until ? `until ${stamp(r.until)}` : '')}`,
});
/** A date from long ago, no finer than it is known. */
export const oldDate = (t: number, part: string) => {
  const d = new Date(t), y = d.getUTCFullYear(), year = y <= 0 ? `${1 - y - (y === 0 ? 0 : 1)} BCE` : String(y), month = d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  return part === 'year' ? year : part === 'month' ? `${month} ${year}` : `${d.getUTCDate()} ${month} ${year}`;
};
const NCEI = { label: 'NOAA National Centers for Environmental Information', url: 'https://www.ngdc.noaa.gov/hazard/' };
const deathStep = (n?: number): RGBA => (!n ? [120, 170, 200, 190] : n < 100 ? [255, 214, 102, 210] : n < 10_000 ? [255, 140, 60, 230] : [255, 60, 90, 255]);
const DEATHS: [RGBA, string][] = [[deathStep(1), 'under 100 deaths'], [deathStep(100), '100 or more'], [deathStep(10_000), '10,000 or more']];
const deaths = (r: Row) => (r.deaths ? `${fmt(r.deaths)} deaths` : 'deaths not recorded');
const byDeaths = (rows: Row[], now: number) => rows.filter((r) => r.t! <= now).sort((a, b) => (a.deaths ?? 0) - (b.deaths ?? 0));
const pastTsunamis = feedLayer({
  id: 'past-tsunamis', feed: 'past-tsunamis', name: 'Tsunamis through history', group: 'Hazards',
  desc: 'Tsunamis since about 1600 BCE that are certain or probable, up to the selected time, placed where each began; a few were in lakes and rivers. Deaths include those from the earthquake itself. Old records are incomplete, and numbers from long ago are rough.',
  source: NCEI, history: 'About 1600 BCE to now, any date.', refreshMs: DAY,
  legend: chips([[deathStep(), 'deaths not recorded'], ...DEATHS], '<span>size = height of the water</span>'), pick: byDeaths,
  count: (r) => `${fmt(r.length)} on record`, color: (r) => deathStep(r.deaths), size: (r) => 2.4 + Math.min(12, 1.7 * Math.sqrt(r.waterM ?? 0)),
  tip: (r) => `<b>${oldDate(r.t!, r.part)}</b> ${r.sure ? '' : dim('probable')}<br>${esc(r.name)}<br>${line(r.waterM && `water up to ${r.waterM} m`, deaths(r))}<br>${dim(line(r.cause && `cause: ${esc(r.cause)}`, r.mag && `magnitude ${r.mag}`))}`,
});
const pastQuakes = feedLayer({
  id: 'past-quakes', feed: 'past-quakes', name: 'Deadly earthquakes through history', group: 'Hazards',
  desc: 'Earthquakes known to have killed people, from about 2000 BCE up to the selected time. Deaths include those from tsunamis and landslides they set off. Old records are incomplete, and numbers from long ago are rough.',
  source: NCEI, history: 'About 2000 BCE to now, any date.', refreshMs: DAY, legend: chips(DEATHS), pick: byDeaths,
  count: (r) => `${fmt(r.length)} on record`, color: (r) => deathStep(r.deaths), size: (r) => 2 + Math.min(10, 1.6 * Math.log10(Math.max(1, r.deaths ?? 1))),
  tip: (r) => `<b>${oldDate(r.t!, r.part)}</b><br>${esc(r.name)}<br>${line(deaths(r), r.mag && `magnitude ${r.mag}`)}`,
});
const VOLCANO: Record<string, [RGBA, string]> = { red: [[255, 50, 60, 255], 'red: eruption with much ash'], orange: [[255, 150, 40, 255], 'orange: erupting or may soon'], yellow: [[255, 225, 90, 255], 'yellow: restless'] };
const volcanoAlerts = feedLayer({
  id: 'volcano-alerts', feed: 'volcano-alerts', name: 'Volcano alerts (US)', group: 'Volcanoes',
  desc: 'US volcanoes that are above their normal alert level, with the color the US Geological Survey gives pilots. All others in Alaska, Hawaii, the western states and the Marianas are at normal or aren’t monitored.',
  source: { label: 'US Geological Survey', url: 'https://volcanoes.usgs.gov/' }, history: RELAY('6 hours', 365), refreshMs: 15 * 60_000,
  legend: chips(Object.values(VOLCANO)), count: (r) => `${fmt(r.length)} on alert`, color: (r) => VOLCANO[r.color]?.[0] ?? [190, 200, 210, 255], size: () => 8, link: (r) => r.link ?? null,
  tip: (r, now) => `<b>${esc(r.name)}</b>: ${esc(r.level ?? 'alert')}, code ${esc(r.color ?? 'not given')}<br>${dim(line(r.by && esc(r.by), r.t != null && `notice ${since(now - r.t)}`))}`,
});
const RIVER: Record<string, [RGBA, string]> = {
  major: [[214, 80, 255, 255], 'major flood'], moderate: [[255, 70, 70, 255], 'moderate flood'], minor: [[255, 160, 50, 255], 'minor flood'], action: [[255, 225, 100, 255], 'getting high'],
  no_flooding: [[90, 170, 230, 170], 'no flood'], low_threshold: [[165, 130, 95, 230], 'very low'],
};
const RIVER_RANK = Object.keys(RIVER), DOUBT: RGBA = [150, 150, 158, 200];
const rivers = feedLayer({
  id: 'rivers', feed: 'rivers', name: 'River levels & floods (US)', group: 'Hazards',
  desc: 'Water level at every US river gauge that has a flood level set, against that level. Gauges with none set, or out of service, are left out. Not for decisions about safety: follow local warnings.',
  source: { label: 'NOAA National Water Prediction Service', url: 'https://water.noaa.gov/' }, history: RELAY('6 hours', 60), refreshMs: 15 * 60_000,
  legend: chips([...Object.values(RIVER), [DOUBT, 'reading looks wrong']]),
  // Floods last, so they are drawn on top of the thousands that are fine.
  pick: (rows) => [...rows].sort((a, b) => RIVER_RANK.indexOf(b.status) - RIVER_RANK.indexOf(a.status)),
  count: (r) => { const n = r.filter((x) => !x.doubt && /minor|moderate|major/.test(x.status)).length; return `${fmt(n)} flooding, of ${fmt(r.length)} gauges`; },
  color: (r) => (r.doubt ? DOUBT : (RIVER[r.status] ?? RIVER.no_flooding)[0]), size: (r) => (r.doubt ? 3 : (({ major: 8, moderate: 7, minor: 6, action: 4.5 }) as Record<string, number>)[r.status] ?? 2.4),
  link: (r) => `https://water.noaa.gov/gauges/${encodeURIComponent(r.id.toLowerCase())}`,
  tip: (r, now) => `<b>${esc(r.name)}</b>${r.state && !/^United/.test(r.state) ? `, ${esc(r.state)}` : ''}<br>${r.level != null ? `${fmt(r.level)} ${esc(r.units ?? '')}` : 'Level not given'}: ${r.doubt ? 'far above any flood, so the gauge is probably broken' : (RIVER[r.status] ?? RIVER.no_flooding)[1]}${r.flood != null ? `<br>${dim(`floods from ${fmt(r.flood)}${r.major != null ? `, major from ${fmt(r.major)}` : ''} ${esc(r.units ?? '')}`)}` : ''}${r.t != null ? `<br>${dim(since(now - r.t))}` : ''}`,
});
const LEVEL: Record<string, RGBA> = { red: [255, 60, 60, 255], orange: [255, 160, 50, 255], green: [120, 200, 130, 255] };
const disasters = feedLayer({
  id: 'disasters', feed: 'disasters', name: 'Disaster alerts (worldwide)', group: 'Hazards', hollow: true,
  desc: 'Cyclones, floods, droughts, volcanoes, wildfires and strong earthquakes of the 14 days up to the selected time, graded by how many people may need help. A dot marks the middle of what can be a very large area.',
  source: { label: 'GDACS (United Nations and European Commission)', url: 'https://www.gdacs.org/' }, history: 'Any past date; best from about 2015.', refreshMs: 30 * 60_000,
  legend: chips([[LEVEL.red, 'red: major'], [LEVEL.orange, 'orange: serious'], [LEVEL.green, 'green: small impact']]),
  count: (r) => `${fmt(r.length)} alerts`, color: (r) => LEVEL[r.level] ?? LEVEL.green, size: (r) => ({ red: 11, orange: 8 } as Record<string, number>)[r.level] ?? 5, link: (r) => (r.url?.startsWith('https://www.gdacs.org/') ? r.url : null),
  tip: (r) => `<b>${esc(r.name)}</b><br>${line(esc(r.kind), `${esc(r.level)} alert`)}${r.severity ? `<br>${esc(r.severity)}` : ''}<br>${dim(`${day(r.t)}${r.until && r.until - r.t! > DAY ? ` to ${day(r.until)}` : ''}`)}`,
});

// ---------------------------------------------------------------- air
/** Fine dust, micrograms per cubic meter: steps of the US air quality index (2024). */
const DUST: [number, RGBA, string][] = [[9, [80, 200, 120, 220], 'good'], [35.4, [250, 215, 80, 235], 'moderate'], [55.4, [255, 150, 60, 245], 'bad for sensitive people'], [125.4, [245, 80, 70, 255], 'unhealthy'], [225.4, [170, 90, 200, 255], 'very unhealthy'], [Infinity, [150, 40, 70, 255], 'hazardous']];
export const dustStep = (v: number) => DUST.find(([top]) => v <= top) ?? DUST[0];
const air = feedLayer({
  id: 'air-sensors', feed: 'air', name: 'Air quality sensors (PM2.5)', group: 'Air quality',
  desc: 'Fine dust measured right now by thousands of sensors that volunteers run at home, mostly in Europe. They are cheap and read too high in fog and damp air, so trust groups of them more than one alone. Indoor sensors are left out. When the live readings are down, averages of the last day are shown.',
  source: { label: 'Sensor.Community', url: 'https://sensor.community/' }, history: RELAY('6 hours', 30), refreshMs: 15 * 60_000,
  legend: chips([...DUST.map(([, c, l]): [RGBA, string] => [c, l]), [DOUBT, 'unlike its neighbors']]), pick: (rows) => [...rows].sort((a, b) => a.pm25 - b.pm25),
  count: (r) => `${fmt(r.length)} sensors`, color: (r) => (r.doubt ? DOUBT : dustStep(r.pm25)[1]), size: (r) => (r.doubt ? 2.4 : 2.4 + Math.min(3, (r.pm25 ?? 0) / 50)),
  tip: (r, now) => `<b>${r.pm25 != null ? `${r.pm25} µg/m³` : 'No reading of'} fine dust</b><br>${r.doubt ? 'Sensors around it read far less, so this one is probably broken' : `${dustStep(r.pm25)[2]}${r.day ? ', averaged over the last 24 hours' : ', if it stayed like this all day'}`}<br>${dim(line(r.country && `volunteer sensor, ${esc(r.country)}`, r.t != null && since(now - r.t)))}`,
});

// ---------------------------------------------------------------- lines and areas that stay put
const hex = (h: string | undefined, a: number): RGBA | null => (h ? [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a] : null);
const cables = feedLayer({
  id: 'cables', feed: 'cables', name: 'Undersea internet cables', group: 'Land & people', noDot: true, width: 1.4,
  desc: 'The cables on the sea floor that carry nearly all traffic between continents, in service or planned. Paths are drawn for looks: only the landing points are close to right. Click one for its owners and landing points.',
  source: { label: 'TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)', url: 'https://www.submarinecablemap.com/' }, history: 'The current list only.', refreshMs: DAY,
  legend: '<p class="hint">One color for each cable.</p>', count: (r) => `${fmt(r.length)} cables`, color: (r) => hex(r.color, 210) ?? [150, 170, 190, 210],
  link: (r) => `https://www.submarinecablemap.com/submarine-cable/${encodeURIComponent(r.id)}`, tip: (r) => `<b>${esc(r.name)}</b><br>undersea cable`,
});
const RIVERS: RGBA = [96, 178, 255, 220];
const waterways = feedLayer({
  id: 'waterways', feed: 'waterways', name: 'Rivers (world, major)', group: 'Land & people', noDot: true, width: 1.5,
  desc: 'The largest rivers, by name. Smaller ones, and water levels, are not in this map; for those in the US see River levels & floods.',
  source: { label: 'Natural Earth (public domain)', url: 'https://www.naturalearthdata.com/' }, history: 'Fixed.', refreshMs: DAY,
  legend: chips([[RIVERS, 'river']]), count: (r) => `${fmt(r.length)} rivers`, color: () => RIVERS, tip: (r) => `<b>${esc(r.name)}</b>${r.local && r.local !== r.name ? ` ${dim(esc(r.local))}` : ''}<br>river`,
});
const CLAIM: Record<string, [RGBA, string]> = { disputed: [[255, 190, 90, 255], 'claimed by more than one country'], breakaway: [[230, 130, 255, 255], 'runs itself, mostly unrecognized'] };
const disputed = feedLayer({
  id: 'disputed', feed: 'disputed', name: 'Disputed areas', group: 'Context', hollow: true, width: 2,
  desc: 'Areas whose ownership is contested, as listed by Natural Earth, a volunteer map project. The words are theirs, not a ruling, and the list can be years behind events: Artsakh, for one, was dissolved in 2024 and is still on it.',
  source: { label: 'Natural Earth (public domain)', url: 'https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-breakaway-disputed-areas/' }, history: 'Fixed list.', refreshMs: DAY,
  legend: chips(Object.values(CLAIM)), count: (r) => `${fmt(r.length)} areas`, color: (r) => CLAIM[r.breakaway ? 'breakaway' : 'disputed'][0], size: () => 3.5,
  tip: (r) => `<b>${esc(r.name)}</b><br>${r.claim ? esc(r.claim) : 'No details in the list'}<br>${dim('as listed by Natural Earth')}`,
});

const RADIO: RGBA = [255, 130, 190, 230], RADIO_VAGUE: RGBA = [150, 150, 158, 200];
const radio = feedLayer({
  id: 'radio', feed: 'radio', name: 'Radio stations', group: 'Land & people', opens: true,
  desc: 'Radio stations that also broadcast on the internet: the most played ones that can be placed on a map. Click a dot (in Globe or Flat view) to see its stations and listen; nothing plays until you press a station. Volunteers entered the places, so some are wrong or only the middle of a country.',
  source: { label: 'Radio Browser (community list, public domain)', url: 'https://www.radio-browser.info/' }, history: 'The current list only.', refreshMs: DAY,
  legend: chips([[RADIO, 'stations'], [RADIO_VAGUE, 'only the country is known']], '<span>size = how many</span>'), pick: (rows) => [...rows].sort((a, b) => b.n - a.n),
  count: (r) => `${fmt(r.reduce((n, x) => n + (x.n ?? 0), 0))} stations`, color: (r) => (r.vague ? RADIO_VAGUE : RADIO), size: (r) => 2.6 + Math.min(7, Math.sqrt((r.n ?? 1) - 1)),
  tip: (r) => `<b>${esc(r.name)}</b>${r.n > 1 ? ` and ${fmt(r.n - 1)} more` : ''}<br>${dim(line(r.region && esc(r.region), r.country && esc(r.country), 'click to listen'))}`,
});

// ---------------------------------------------------------------- power
const FUEL: Record<string, [RGBA, string]> = {
  Coal: [[150, 120, 105, 235], 'coal'], Gas: [[255, 150, 90, 235], 'gas'], Oil: [[190, 70, 60, 235], 'oil'], Nuclear: [[205, 120, 255, 250], 'nuclear'], Hydro: [[80, 160, 255, 235], 'water'],
  Wind: [[150, 235, 225, 235], 'wind'], Solar: [[255, 220, 80, 235], 'sun'], Biomass: [[120, 200, 100, 235], 'plants and waste'], Geothermal: [[255, 110, 170, 235], 'heat of the ground'], Other: [[160, 165, 175, 235], 'other'],
};
const fuelOf = (r: Row) => FUEL[({ Waste: 'Biomass', Petcoke: 'Oil' } as Record<string, string>)[r.fuel] ?? r.fuel] ?? FUEL.Other;
const plants = feedLayer({
  id: 'power-plants', feed: 'plants', name: 'Power plants (2021)', group: 'Land & people',
  desc: 'About 21,000 power plants of 10 megawatts or more, by what they run on; a larger dot makes more power. The list ends in 2021 and many entries are older, so newer solar and wind farms are missing.',
  source: { label: 'Global Power Plant Database v1.3, World Resources Institute (CC BY 4.0)', url: 'https://datasets.wri.org/datasets/global-power-plant-database' }, history: 'Fixed list from June 2021.', refreshMs: DAY,
  legend: chips(Object.values(FUEL)), pick: (rows) => [...rows].sort((a, b) => (b.mw ?? 0) - (a.mw ?? 0)),
  count: (r) => `${fmt(r.length)} plants`, color: (r) => fuelOf(r)[0], size: (r) => 1.6 + Math.min(9, Math.sqrt(r.mw ?? 0) / 9),
  tip: (r) => `<b>${esc(r.name)}</b><br>${line(`runs on ${fuelOf(r)[1]}`, r.mw != null && `${fmt(Math.round(r.mw))} MW`)}<br>${dim(line(r.country && esc(r.country), r.since && `running since ${r.since}`, r.owner && esc(r.owner)))}`,
});

// ---------------------------------------------------------------- space
const FRESH = 365 * DAY;
const fireballs = feedLayer({
  id: 'fireballs', feed: 'fireballs', name: 'Fireballs (since 1988)', group: 'Space',
  desc: 'Large meteors that exploded in the atmosphere, seen by US government sensors, up to the selected time. Size shows the energy; the largest here is Chelyabinsk, Russia, in 2013. The list is not complete, and new events are added weeks late.',
  source: { label: 'NASA/JPL CNEOS', url: 'https://cneos.jpl.nasa.gov/fireballs/' }, history: '1988 to now, any date.', refreshMs: DAY,
  legend: chips([[[255, 170, 60, 255], 'within a year'], [[150, 130, 200, 255], 'earlier']], '<span>size = energy</span>'),
  pick: (rows, now) => rows.filter((r) => r.t! <= now), count: (r) => `${fmt(r.length)} on record`,
  color: (r, now) => (now - r.t! < FRESH ? [255, 170, 60, 255] : [150, 130, 200, 150]), size: (r) => 2.2 + Math.min(16, 2.2 * Math.cbrt(r.kt ?? 0)),
  tip: (r) => `<b>${r.kt != null ? `${r.kt} kilotons</b> of TNT equivalent` : 'Fireball</b>, energy not given'}<br>${stamp(r.t!)}<br>${dim(line(r.altKm != null && `brightest ${r.altKm} km up`, r.kms != null && `${r.kms} km/s`) || 'height and speed not given')}`,
});
const LAUNCH: Record<string, [RGBA, string]> = { next: [[125, 211, 252, 255], 'coming up'], ok: [[110, 231, 183, 255], 'flew'], bad: [[255, 92, 92, 255], 'failed'] };
const launchState = (r: Row) => (/fail/i.test(r.status ?? '') ? 'bad' : /success|in flight|deployed/i.test(r.status ?? '') ? 'ok' : 'next');
const launches = feedLayer({
  id: 'launches', feed: 'launches', name: 'Rocket launches', group: 'Space', hollow: true,
  desc: 'Launches from 14 days before the selected time to 30 days after it, at their launch pads. Planned times often slip.',
  source: { label: 'Launch Library 2, The Space Devs', url: 'https://thespacedevs.com/' }, history: 'Any past date (1957 onward).', refreshMs: 2 * HOUR,
  legend: chips(Object.values(LAUNCH)), count: (r) => `${fmt(r.length)} launches`, color: (r) => LAUNCH[launchState(r)][0], size: (r, now) => (Math.abs(now - r.t!) < 2 * DAY ? 10 : 6),
  tip: (r, now) => `<b>${esc(r.name)}</b><br>${esc(line(r.agency, r.orbit))}<br>${r.exact ? stamp(r.t!) : `${day(r.t)}, exact time not set`} ${dim(`(${since(now - r.t!)})`)}<br>${dim(esc(r.site ?? r.pad ?? ''))}`,
});

export const FEED_LAYERS: DeckDef<Feed>[] = [military, trains, stations, sondes, waves, tides, radiation, tsunami, pastTsunamis, pastQuakes, volcanoAlerts, sigmets, flightLimits, alerts, rivers, disasters, air, ocean, plants, radio, cables, waterways, disputed, fireballs, launches];
