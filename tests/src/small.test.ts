import { readFileSync } from 'node:fs';
import { describe, expect, it, test } from 'vitest';
import { BODIES } from '../../src/planets';
import { dayTemps, europaTemp, gridAt, hotSpots, SMALL_WORLDS, setGrid, smallSky, titanTemp } from '../../src/small';
import { findPlaces, fitPlaces, placeZoom, sizeText, type Place } from '../../src/places';
import { heightsFor } from './heights';
import { NAME_COUNTS, SPIN } from '../../src/small.gen';

describe('sun over the small worlds', () => {
  // The point beneath the sun and its latitude as JPL Horizons gives them (quantity 15) for someone on Earth, at 00:00 UTC, and
  // how many seconds the light took: they see the world as it was that long before.
  const JPL: Record<string, [string, number, number, number][]> = JSON.parse(readFileSync(new URL('./small-sun.json', import.meta.url), 'utf8'));
  for (const [id, rows] of Object.entries(JPL)) for (const [day, lon, lat, late] of rows) it(`${id}, ${day}`, () => {
    const s = smallSky(id, Date.parse(day) - late * 1000).sun;
    expect([Math.abs(((s[0] - lon + 540) % 360) - 180) < (['ceres', 'vesta', 'phoebe'].includes(id) ? 4 : 1), Math.abs(s[1] - lat) < 0.6, s, lon, lat].slice(0, 5)).toEqual([true, true, s, lon, lat]);
  });
});

describe('maps', () => {
  const bin = (n: string) => { const b = readFileSync(`public/small/${n}.bin`); setGrid(n, new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))); };
  for (const n of ['ceres', 'vesta', 'enceladus', 'titan', 'pluto', 'charon', 'phobos', 'vesta-hydrogen', 'ceres-water']) bin(n);
  it('known places are where the maps have them', () => {
    expect(gridAt('ceres', 123.99, -10.77)! - gridAt('ceres', 123.99, 9)!).toBeLessThan(-3000); // Kerwan basin
    expect(gridAt('ceres', -120.66, 19.82)!).toBeLessThan(gridAt('ceres', -112, 19.82)!); // Occator
    expect(gridAt('vesta', -20.45, 8.98)!).toBeLessThan(gridAt('vesta', -8, 8.98)!); // Marcia
    expect(gridAt('pluto', 175, 25)!).toBeLessThan(gridAt('pluto', 145, 25)! - 1000); // Sputnik Planitia
    expect(gridAt('pluto', 0, -60)).toBeNull(); // never seen
    expect(gridAt('phobos', -49, 1)!).toBeLessThan(gridAt('phobos', 0, 0)!); // Stickney
    expect(gridAt('enceladus', 0, -89)!).toBeLessThan(0);
    expect(gridAt('ceres-water', 0, 85)!).toBeGreaterThan(gridAt('ceres-water', 0, 0)!);
    expect(gridAt('vesta-hydrogen', 86, -72)!).toBeLessThan(60); // Rheasilvia, freshly dug
  });
  it('every measured map gives a number or a gap everywhere, and its colors fit', () => {
    for (const w of SMALL_WORLDS) for (const m of w.measures) for (let la = -90; la <= 90; la += 15) for (let lo = -180; lo <= 180; lo += 20) {
      const v = m.value(lo, la, m.frame?.(Date.UTC(2010, 0, 1)));
      if (v != null) expect(v, `${w.id} ${m.id}`).toSatisfy((x: number) => Number.isFinite(x) && x > m.domain[0] - (m.domain[1] - m.domain[0]) && x < m.domain[1] + (m.domain[1] - m.domain[0]));
    }
  });
  it('Titan’s temperature passes through the published figures', () => {
    for (const [lat, share, k] of [[-12, 0, 93.8], [90, 0, 90], [-90, 0, 91], [25, 1, 92.7], [90, 1, 92], [-90, 1, 89]]) expect(titanTemp(lat, share) + 273.15).toBeCloseTo(k, 5);
  });
  it('Ganymede’s field has its published strength', () => {
    const f = SMALL_WORLDS.find((w) => w.id === 'ganymede')!.measures[0], all = [];
    for (let la = -90; la <= 90; la += 5) for (let lo = -180; lo < 180; lo += 10) all.push(f.value(lo, la)!);
    expect(Math.min(...all)).toBeCloseTo(713, -1); expect(Math.max(...all)).toBeCloseTo(1426, -1);
  });
  it('Io’s hot spots are east of the meridian where the maps have them', () => {
    const at = (n: string) => hotSpots().dots!.find((d) => d.tip.includes(n))!;
    expect(at('Loki').lon).toBeCloseTo(51, -1); expect(at('Babbar').lon).toBeCloseTo(88, 0);
  });
});

describe('landmarks and names', () => {
  it('landmarks sit where the IAU has them', () => {
    for (const b of BODIES) {
      let names: [string, number, number, number][]; try { names = JSON.parse(readFileSync(`public/names/${b.id}.json`, 'utf8')); } catch { continue; }
      for (const f of b.features) { const n = names.find((x) => x[0] === f.name.split(' (')[0]); if (n && Math.abs(n[1]) < 85) expect([Math.abs(n[1] - f.lat) < 11, Math.abs(((n[2] - f.lon + 540) % 360) - 180) * Math.cos((n[1] * Math.PI) / 180) < 11], `${b.name}: ${f.name}`).toEqual([true, true]); }
    }
  });
  it('every world with a map has a spin or its own sun', () => { for (const w of SMALL_WORLDS) { expect(SPIN[w.id], w.id).toBeTruthy(); expect(BODIES.some((b) => b.id === w.id), w.id).toBe(true); } });
});

describe('place names', () => {
  const list = (w: string): Place[] => JSON.parse(readFileSync(`public/names/${w}.json`, 'utf8')).map(([name, lat, lon, km, kind, origin]: any) => ({ name, lat, lon, km, kind, origin }));
  it('every world’s list is there, on the map, and largest first', () => {
    for (const [w, n] of Object.entries(NAME_COUNTS)) {
      const rows = list(w);
      expect(rows.length, w).toBe(n);
      rows.forEach((p, i) => { expect(p.name && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && p.km >= 0, `${w} ${p.name}`).toBe(true); if (i) expect(p.km).toBeLessThanOrEqual(rows[i - 1].km); });
    }
  });
  it('labels never touch, the largest win, and what is out of sight is left out', () => {
    const rows = list('moon'), at = (p: Place): [number, number] | null => (p.lon > 90 ? null : [(p.lon + 180) * 3, (90 - p.lat) * 3]);
    const got = fitPlaces(rows, at, { width: 1080, height: 540 }, [[540, 270, 'Taken']]);
    expect(got.length).toBeGreaterThan(20); expect(got.length).toBeLessThanOrEqual(40);
    expect(got[0].place.name).toBe(rows.find((p) => at(p))!.name);
    for (const a of got) for (const b of got) if (a !== b) expect(Math.abs(a.y - b.y) >= 21 || Math.abs(a.x - b.x) > 20).toBe(true);
    expect(got.some((g) => Math.abs(g.x - 540) < 8 && Math.abs(g.y - 270) < 20)).toBe(false);
  });
  it('search ignores accents and case, and puts names that start that way first', () => {
    const moon = list('moon');
    expect(findPlaces(moon, 'TYCHO')[0].name).toBe('Tycho'); expect(findPlaces(moon, '  ')).toEqual([]); expect(findPlaces(moon, 'zzzz')).toEqual([]);
    expect(findPlaces(moon, 'imbrium')[0].name).toBe('Mare Imbrium');
    const accented = moon.find((p) => /[áéíóúäöüçñ]/.test(p.name))!;
    expect(findPlaces(moon, accented.name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), 50).map((p) => p.name)).toContain(accented.name);
  });
  it('sizes and zooms make sense', () => {
    expect([sizeText(0), sizeText(1234), sizeText(4.25), sizeText(0.3)]).toEqual(['', '1,234 km across', '4.3 km across', '300 m across']);
    const at = (km: number) => placeZoom({ km } as Place, 1737, 7);
    expect(at(1000)).toBeLessThan(at(50)); expect(at(0)).toBeLessThanOrEqual(7.5); expect(at(5000)).toBe(1.5);
  });
});

it('the planets’ height maps line up with places whose height is known', async () => {
  const { MARS } = await import('../../src/mars'), { MOON } = await import('../../src/moon'), { MERCURY } = await import('../../src/mercury');
  const at = (w: typeof MARS, lon: number, lat: number) => {
    heightsFor(w.id); const m = w.measures[0]; expect(m.id).toBe('height'); return m.value(lon, lat)!;
  };
  expect(at(MARS, -133.8, 18.6)).toBeGreaterThan(17); expect(at(MARS, 70, -42.4)).toBeLessThan(-5); expect(at(MARS, 0, 65)).toBeLessThan(-3); // Olympus Mons, Hellas, the northern lowland
  expect(at(MOON, -158.6, 5.4)).toBeGreaterThan(8); expect(at(MOON, -173, -70.4)).toBeLessThan(-6); expect(at(MOON, 18, 28)).toBeLessThan(-1); // the highest point, Antoniadi, Mare Serenitatis
  expect(at(MERCURY, 57.6, 27.6)).toBeLessThan(-4); expect(at(MERCURY, 33, 68)).toBeGreaterThan(at(MERCURY, -60, 68) + 0.8); // Rachmaninoff; the northern rise, about 1.5 km above the plains around it (Zuber et al. 2012)
});

describe('Europa’s temperature', () => {
  const at = (lat: number, h: number) => europaTemp(lat, h) + 273.15;
  test('lies in the range Galileo’s data gives: nights 67–93 K, days 101–148 K', () => {
    const day = Array.from({ length: 96 }, (_, i) => at(0, i / 4)), lo = Math.min(...day), hi = Math.max(...day);
    expect(lo).toBeGreaterThan(67); expect(lo).toBeLessThan(93); expect(hi).toBeGreaterThan(120); expect(hi).toBeLessThan(148);
    const hot = day.indexOf(hi) / 4; expect(hot).toBeGreaterThan(12); expect(hot).toBeLessThan(15); // warmest after noon
    expect(at(80, 12)).toBeLessThan(at(40, 12)); expect(at(-40, 9)).toBe(at(40, 9)); expect(at(90, 0)).toBeGreaterThan(20);
  });
  test('energy in equals energy out over a day, and it has settled', () => {
    const a = dayTemps(5.2, 0.64, 56, 0.9, 3.5512), b = dayTemps(5.2, 0.64, 56, 0.9, 3.5512, 80);
    const out = a.slice(0, 200).reduce((s, x) => s + 0.9 * 5.670374e-8 * x ** 4, 0) / 200, sun = (1361 / 5.2 ** 2) * 0.36 / Math.PI;
    expect(Math.abs(out / sun - 1)).toBeLessThan(0.02); expect(Math.abs(a[0] - b[0])).toBeLessThan(0.5);
  });
  test('matches a separate calculation by another method (Fourier series, 1,024 steps a day)', () => {
    for (const [inertia, row, noon, max, midnight, min] of [[20, 0, 131.51, 131.86, 73.62, 68.79], [20, 12, 107.67, 108.35, 67.7, 63.66], [56, 0, 123.3, 124.79, 86.8, 82.27], [56, 12, 99.07, 100.81, 77.56, 74.21]]) {
      const a = dayTemps(5.2, 0.64, inertia, 0.9, 3.5512).slice(row * 200, row * 200 + 200);
      [a[100] - noon, Math.max(...a) - max, a[0] - midnight, Math.min(...a) - min].forEach((d) => expect(Math.abs(d)).toBeLessThan(0.5));
    }
  });
});
