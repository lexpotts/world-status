// The Sun as a map: full-disk images (as seen from Earth) wrapped onto a sphere in Stonyhurst
// coordinates: longitude 0 is the point facing Earth, west (the right-hand limb) positive. Only the
// Earth-facing half is ever visible, so the far side stays dark.

export interface SunChannel { source: number; label: string; note: string; /** Has something to see above the limb (corona, prominences). */ offLimb?: boolean }

/** Helioviewer source ids, surface → outer corona. Temperatures are what each channel mostly sees. */
export const SUN_CHANNELS: SunChannel[] = [
  { source: 18, label: 'Visible light: sunspots (HMI)', note: 'Photosphere, ~5,500 °C. Dark spots are cooler, strongly magnetic areas.' },
  { source: 19, label: 'Magnetic field (HMI magnetogram)', note: 'Line-of-sight field at the surface: white = pointing toward us (north), black = away (south).' },
  { source: 16, label: 'UV 1700 Å (AIA)', note: 'Photosphere / temperature minimum, ~4,500 °C.' },
  { source: 15, label: 'UV 1600 Å (AIA)', note: 'Upper photosphere and transition region, ~10,000 °C; flare ribbons glow here.' },
  { source: 94, offLimb: true, label: 'Hydrogen-alpha 6563 Å (GONG)', note: 'Chromosphere, ~10,000 °C: dark filaments, bright plage and flares. Ground telescopes, so gaps happen.' },
  { source: 13, offLimb: true, label: 'EUV 304 Å, helium (AIA)', note: 'Chromosphere and transition region, ~50,000 °C: prominences and filaments.' },
  { source: 10, offLimb: true, label: 'EUV 171 Å, iron IX (AIA)', note: 'Quiet corona and coronal loops, ~600,000 °C.' },
  { source: 32, offLimb: true, label: 'EUV 174 Å (PROBA2 SWAP)', note: 'Corona, ~1 million °C, from ESA’s PROBA2 (wider view than SDO).' },
  { source: 11, offLimb: true, label: 'EUV 193 Å, iron XII (AIA)', note: 'Corona ~1.2 million °C (and 20 million °C flare plasma); coronal holes are dark.' },
  { source: 12, offLimb: true, label: 'EUV 211 Å, iron XIV (AIA)', note: 'Active-region corona, ~2 million °C.' },
  { source: 14, offLimb: true, label: 'EUV 335 Å, iron XVI (AIA)', note: 'Active-region corona, ~2.5 million °C.' },
  { source: 8, offLimb: true, label: 'EUV 94 Å, iron XVIII (AIA)', note: 'Hot flaring plasma, ~6 million °C.' },
  { source: 9, offLimb: true, label: 'EUV 131 Å, iron XXI (AIA)', note: 'Flares, ~10 million °C (and cooler 400,000 °C plasma).' },
  { source: 10001, offLimb: true, label: 'Soft X-rays (Hinode XRT)', note: 'Hot corona, 1–10 million °C. Observed irregularly: the nearest image may be days or weeks old, and some cover only part of the disk.' },
];
export const DEFAULT_SUN_CHANNEL = 10;

const RAD = Math.PI / 180;

/** Julian day number of a date. */
const julian = (d: Date) => d.getTime() / 86400000 + 2440587.5;

/**
 * Heliographic latitude of the disk center, B0 (°): the Sun's equator is tilted 7.25° to the
 * ecliptic, so through the year we see a bit more of the north or south pole. ±7.25° in early
 * September / March, 0 in early June and December (Meeus, ch. 29, simplified; ~0.1°).
 */
export function solarB0(date: Date): number {
  const jd = julian(date), n = jd - 2451545.0;
  const L = 280.46 + 0.9856474 * n, g = (357.528 + 0.9856003 * n) * RAD;
  const lambda = L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g); // Sun's ecliptic longitude
  const K = 73.6667 + (1.3958333 * (jd - 2396758)) / 36525; // longitude of the ascending node of the solar equator
  return Math.asin(Math.sin((lambda - K) * RAD) * Math.sin(7.25 * RAD)) / RAD;
}

/**
 * Where a Stonyhurst lon/lat appears on the disk, in units of the disk radius (x right = west,
 * y up = north), or null on the far side. `b0` is the disk-center latitude.
 */
export function diskPosition(lon: number, lat: number, b0: number): [number, number] | null {
  const l = lon * RAD, p = lat * RAD, b = b0 * RAD;
  const x = Math.cos(p) * Math.sin(l);
  const y = Math.sin(p) * Math.cos(b) - Math.cos(p) * Math.cos(l) * Math.sin(b);
  const z = Math.cos(p) * Math.cos(l) * Math.cos(b) + Math.sin(p) * Math.sin(b);
  return z < 0 ? null : [x, y];
}

const MERC_LAT = 85.0511287798;
const mercLatOf = (v: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) * 180) / Math.PI;

/**
 * Wrap a full-disk image onto the sphere. Returns an equirectangular canvas (Atlas texture) and a
 * web-mercator one (MapLibre image source covering ±85.05°).
 */
export function sunMaps(img: CanvasImageSource & { width: number; height: number }, size: number, radius: number, b0: number) {
  const src = document.createElement('canvas');
  src.width = size; src.height = size;
  const sg = src.getContext('2d', { willReadFrequently: true })!;
  sg.drawImage(img, 0, 0, size, size);
  const px = sg.getImageData(0, 0, size, size).data;
  const c = size / 2;
  const render = (w: number, h: number, latOf: (row: number) => number) => {
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const g = out.getContext('2d')!;
    const data = g.createImageData(w, h);
    const d = data.data;
    for (let j = 0; j < h; j++) {
      const lat = latOf(j);
      for (let i = 0; i < w; i++) {
        const lon = ((i + 0.5) / w) * 360 - 180;
        if (lon < -90 || lon > 90) continue; // far side: never seen from Earth
        const pos = diskPosition(lon, lat, b0);
        if (!pos) continue;
        const sx = Math.min(size - 1, Math.max(0, Math.round(c + pos[0] * radius)));
        const sy = Math.min(size - 1, Math.max(0, Math.round(c - pos[1] * radius)));
        const k = (sy * size + sx) * 4, o = (j * w + i) * 4;
        d[o] = px[k]; d[o + 1] = px[k + 1]; d[o + 2] = px[k + 2]; d[o + 3] = 255;
      }
    }
    g.putImageData(data, 0, 0);
    return out;
  };
  return {
    equirect: render(2048, 1024, (j) => 90 - ((j + 0.5) / 1024) * 180),
    mercator: render(2048, 2048, (j) => mercLatOf((j + 0.5) / 2048)),
    mercatorBounds: [[-180, MERC_LAT], [180, MERC_LAT], [180, -MERC_LAT], [-180, -MERC_LAT]] as [[number, number], [number, number], [number, number], [number, number]],
  };
}

export interface SunRegion {
  region: number; lat: number; lon: number; area: number | null; spots: number | null;
  spotClass: string | null; magClass: string | null;
  prob: { c: number; m: number; x: number }; flares: { c: number; m: number; x: number };
}

/** Hover text for an active region. */
export function regionNote(r: SunRegion): string {
  const parts = [
    r.area ? `${r.area} millionths of the disk` : 'spotless (plage)',
    r.spots ? `${r.spots} spots` : '',
    r.spotClass ? `class ${r.spotClass}` : '',
    r.magClass ? `magnetic ${r.magClass}` : '',
  ].filter(Boolean);
  const f = r.flares.c + r.flares.m + r.flares.x ? ` · flares yesterday: ${r.flares.x ? `${r.flares.x} X ` : ''}${r.flares.m ? `${r.flares.m} M ` : ''}${r.flares.c ? `${r.flares.c} C` : ''}`.trim() : '';
  return `${parts.join(', ')} · flare chance C ${r.prob.c}% M ${r.prob.m}% X ${r.prob.x}%${f}`;
}

// ---- the image plane: the full-disk picture as a flat sheet through the Sun's center, facing Earth.
// Off the disk it shows what the sphere can't: the corona, prominences and loops above the limb.

/** deck.gl's globe radius in meters (GlobeViewport); altitudes are relative to it. */
export const GLOBE_RADIUS_M = 6370972;

/**
 * Lon/lat/altitude of a point on the image plane at disk coordinates (x right = west, y up = north,
 * in solar radii). The plane passes through the center, perpendicular to the line to Earth.
 */
export function planePoint(x: number, y: number, b0: number): [number, number, number] {
  const b = b0 * RAD;
  // Basis (Stonyhurst cartesian: X toward lon 0 / lat 0, Y toward lon 90, Z north pole):
  // disk x = Y axis; disk y = (-sin B0, 0, cos B0).
  const px = -y * Math.sin(b), py = x, pz = y * Math.cos(b);
  const r = Math.hypot(px, py, pz) || 1e-9;
  return [Math.atan2(py, px) / RAD, Math.asin(pz / r) / RAD, (r - 1) * GLOBE_RADIUS_M];
}

/**
 * Triangle mesh for deck's BitmapLayer: a grid over the whole square image, each vertex at its
 * exact 3D place. Triangles are flat in 3D, so the sheet stays a true plane at any grid size.
 */
export function sunPlaneMesh(b0: number, size: number, radius: number, steps = 32) {
  const n = steps + 1;
  const positions = new Float64Array(n * n * 3), texCoords = new Float32Array(n * n * 2);
  const indices = new Uint32Array(steps * steps * 6);
  const c = size / 2;
  let k = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const u = i / steps, v = j / steps; // v = 0 at the image's top
      const [lon, lat, alt] = planePoint((u * size - c) / radius, (c - v * size) / radius, b0);
      const o = i * n + j;
      positions.set([lon, lat, alt], o * 3);
      texCoords.set([u, v], o * 2);
      if (i && j) indices.set([o - n, o - n - 1, o - 1, o - n, o - 1, o], (k++) * 6);
    }
  }
  return { vertexCount: indices.length, positions, indices, texCoords };
}

/**
 * The off-limb part of a full-disk image: the disk itself is cut out (the sphere shows it) and the
 * black sky turns transparent, so only glowing plasma remains.
 */
export function offLimbImage(img: CanvasImageSource, size: number, radius: number) {
  const out = document.createElement('canvas');
  out.width = size; out.height = size;
  const g = out.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, size, size);
  const data = g.getImageData(0, 0, size, size);
  const d = data.data, c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const r = Math.hypot(x + 0.5 - c, y + 0.5 - c) / radius;
      const lum = Math.max(d[o], d[o + 1], d[o + 2]) / 255;
      // Fade in just outside the limb so the sheet meets the sphere without a seam.
      const edge = Math.min(1, Math.max(0, (r - 1.002) / 0.01));
      d[o + 3] = Math.round(255 * edge * Math.min(1, lum * 2.5));
    }
  }
  g.putImageData(data, 0, 0);
  return out;
}
