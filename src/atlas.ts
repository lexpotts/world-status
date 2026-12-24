// "Atlas" view: a canvas renderer using d3-geo so we can show the same point
// data in any projection (orthographic, Winkel tripel, Waterman butterfly…),
// the way earth.nullschool.net does. Raster tile layers are not reprojected here.
import { fitPlaces, type Place } from './places';
import {
  geoAzimuthalEquidistant, geoCircle, geoConicEquidistant, geoDistance, geoEqualEarth, geoEquirectangular,
  geoGraticule10, geoOrthographic, geoPath, geoStereographic, type GeoProjection,
} from 'd3-geo';
import { geoMollweide, geoPolyhedralWaterman, geoRobinson, geoWinkel3 } from 'd3-geo-projection';
import { feature } from 'topojson-client';
import land110 from 'world-atlas/land-110m.json';
import land50 from 'world-atlas/land-50m.json';
import type { AtlasLine, AtlasPoint } from './types';

/**
 * One layer's points for the Atlas. `version` changes whenever its points would draw differently
 * (new data, a new minute, a different selected time); `dynamic` sets (satellites) change every
 * tick and are painted over a cached image of everything else.
 */
export interface PointSet { id: string; version: string; dynamic?: boolean; points: () => Iterable<AtlasPoint>; lines?: () => AtlasLine[] }

export const PROJECTIONS: Record<string, { label: string; make: () => GeoProjection; tilt?: boolean; rotate?: [number, number, number] }> = {
  orthographic: { label: 'Orthographic (globe)', make: geoOrthographic, tilt: true },
  winkel3: { label: 'Winkel tripel', make: geoWinkel3 },
  equalEarth: { label: 'Equal Earth', make: geoEqualEarth },
  robinson: { label: 'Robinson', make: geoRobinson },
  waterman: { label: 'Waterman butterfly', make: geoPolyhedralWaterman },
  atlantis: { label: 'Atlantis (oblique Mollweide)', make: geoMollweide, rotate: [30, -45, 90] },
  azimuthal: { label: 'Azimuthal equidistant', make: geoAzimuthalEquidistant, tilt: true },
  stereographic: { label: 'Stereographic', make: geoStereographic, tilt: true },
  conic: { label: 'Conic equidistant', make: geoConicEquidistant },
  equirect: { label: 'Equirectangular', make: geoEquirectangular },
};

const LAND_LO = feature(land110 as any, (land110 as any).objects.land);
const LAND_HI = feature(land50 as any, (land50 as any).objects.land);
const GRATICULE = geoGraticule10();
const SPHERE = { type: 'Sphere' } as const;

/** A named point; `plain` ones (grid labels) are small, dim text without a dot. */
export interface AtlasLabel { lon: number; lat: number; name: string; color: string; plain?: boolean }
/** Changes whenever any label would draw differently, including when one only moves (spacecraft). */
export const labelsKey = (labels: AtlasLabel[]) => JSON.stringify(labels.map((l) => [l.lon, l.lat, l.name, l.color, !!l.plain]));

export class Atlas {
  private ctx: CanvasRenderingContext2D;
  private proj!: GeoProjection;
  private key = 'orthographic';
  private rot: [number, number, number] = [-10, -20, 0];
  private zoom = 1;
  private dragging = false;
  private queued = false;
  visible = false;
  /** Supplies the current point sets (cheap: points are only generated when a set's version changes). */
  points: () => PointSet[] = () => [];
  /** Returns the antisolar point [lon, lat]; night is the hemisphere around it. */
  night: (() => [number, number]) | null = null;
  /** Called after every redraw (rotation, zoom, resize). */
  onChange: (() => void) | null = null;
  private center: [number, number] = [0, 0];
  private limit = Math.PI;
  private viewSig = '';
  private wheelTimer = 0;
  /** Everything except dynamic point sets, rendered once per view/data state (see draw()). */
  private cache = document.createElement('canvas');
  private cacheKey = '';
  private lastKey = '';
  private textureVersion = 0;
  /** Equirectangular surface image (other planets); replaces Earth's land outlines. */
  private texture: { w: number; h: number; data: Uint8ClampedArray } | null = null;
  private texCanvas = document.createElement('canvas');
  /** Named points drawn with labels (grid, landing sites, features, spacecraft). */
  labels: AtlasLabel[] = [];
  /** Place names, largest first: as many as fit are drawn. */
  places: Place[] = [];

  /** Set (or clear) the surface texture from an equirectangular image. */
  setTexture(img: HTMLImageElement | HTMLCanvasElement | null) {
    this.textureVersion++;
    if (!img) { this.texture = null; this.redraw(); return; }
    const c = document.createElement('canvas');
    c.width = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
    c.height = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    this.texture = { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
    this.redraw();
  }

  /** Reproject the texture pixel by pixel (inverse projection), coarser while dragging. */
  private drawTexture(ctx: CanvasRenderingContext2D, proj: GeoProjection, path: ReturnType<typeof geoPath>, w: number, h: number, clipped: boolean | undefined, center: [number, number], limit: number) {
    const tex = this.texture!;
    const step = this.dragging ? 4 : 2;
    const tw = Math.ceil(w / step), th = Math.ceil(h / step);
    const out = new ImageData(tw, th);
    const inv = proj.invert!;
    for (let py = 0; py < th; py++) {
      for (let px = 0; px < tw; px++) {
        const ll = inv([px * step + step / 2, py * step + step / 2]);
        if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]) || Math.abs(ll[1]) > 90) continue;
        if (clipped && geoDistance(ll, center) > limit) continue;
        const u = Math.min(tex.w - 1, Math.floor(((((ll[0] + 180) % 360) + 360) % 360 / 360) * tex.w));
        const v = Math.min(tex.h - 1, Math.floor(((90 - ll[1]) / 180) * tex.h));
        const si = (v * tex.w + u) * 4, di = (py * tw + px) * 4;
        out.data[di] = tex.data[si]; out.data[di + 1] = tex.data[si + 1]; out.data[di + 2] = tex.data[si + 2]; out.data[di + 3] = 255;
      }
    }
    this.texCanvas.width = tw; this.texCanvas.height = th;
    this.texCanvas.getContext('2d')!.putImageData(out, 0, 0);
    ctx.save();
    ctx.beginPath(); path(SPHERE as any); ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.texCanvas, 0, 0, tw, th, 0, 0, tw * step, th * step);
    ctx.restore();
  }

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.setProjection(this.key);
    new ResizeObserver(() => this.redraw()).observe(canvas);

    let last: [number, number] | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      last = [e.clientX, e.clientY];
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!last) return;
      const k = 0.25 / this.zoom;
      const tilt = PROJECTIONS[this.key].tilt;
      this.rot = [this.rot[0] + (e.clientX - last[0]) * k, tilt ? Math.max(-90, Math.min(90, this.rot[1] - (e.clientY - last[1]) * k)) : this.rot[1], this.rot[2]];
      last = [e.clientX, e.clientY];
      this.redraw();
    });
    const end = () => { last = null; this.dragging = false; this.redraw(); };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      // Treat wheel zooming like dragging: cheap preview frames, full detail once it settles.
      this.dragging = true;
      clearTimeout(this.wheelTimer);
      this.wheelTimer = window.setTimeout(() => { this.dragging = false; this.redraw(); }, 180);
      this.zoom = Math.max(0.5, Math.min(12, this.zoom * Math.exp(-e.deltaY * 0.0015)));
      this.redraw();
    }, { passive: false });
  }

  /** Turn the globe so this point faces the viewer. */
  lookAt(lon: number, lat: number) {
    this.rot = [-lon, -lat, 0];
    this.redraw();
  }

  setProjection(key: string) {
    if (!PROJECTIONS[key]) key = 'orthographic';
    this.key = key;
    const p = PROJECTIONS[key];
    this.proj = p.make().precision(0.3);
    if (p.rotate) this.rot = [...p.rotate];
    else if (!p.tilt) this.rot = [this.rot[0], 0, 0];
    this.redraw();
  }

  redraw() {
    if (!this.visible || this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.draw(); });
  }

  /**
   * Two layers: a cached image (sphere, land or planet texture, night, static point sets, labels,
   * outline) re-rendered only when the view or one of its sets changes, and the dynamic sets
   * (satellites, every second) painted on top. If nothing changed at all, nothing is drawn: before
   * this, an idle Atlas re-rendered ~100k points every second (~200 ms each time).
   */
  private draw() {
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }

    const proj = this.proj.rotate(this.rot);
    // Keep the map clear of the side panel on desktop layouts.
    const panelOpen = w > 700 && !document.body.classList.contains('panel-collapsed');
    proj.fitExtent([[panelOpen ? 344 : 24, 24], [w - 24, h - 24]], SPHERE as any);
    proj.scale(proj.scale() * this.zoom);
    const clipped = PROJECTIONS[this.key].tilt;
    const center: [number, number] = (this.center = [-this.rot[0], -this.rot[1]]);
    const limit = (this.limit = clipped ? (this.key === 'orthographic' ? Math.PI / 2 : Math.PI * 0.98) : Math.PI);

    const viewSig = `${this.key}|${this.rot}|${this.zoom}|${w}|${h}|${panelOpen}|${dpr}`;
    const night = this.night?.() ?? null;
    const sets = this.points();
    const staticSets = sets.filter((s) => !s.dynamic), dynamicSets = sets.filter((s) => s.dynamic);
    const staticKey = [
      viewSig, this.dragging, this.textureVersion,
      night ?? '-',
      labelsKey(this.labels), this.places.length, this.places[0]?.name,
      staticSets.map((s) => `${s.id}:${s.version}`).join(','),
    ].join('|');
    const fullKey = `${staticKey}|${dynamicSets.map((s) => `${s.id}:${s.version}`).join(',')}`;

    if (fullKey !== this.lastKey) {
      if (staticKey !== this.cacheKey) {
        const cache = this.cache;
        if (cache.width !== pw || cache.height !== ph) { cache.width = pw; cache.height = ph; }
        const g = cache.getContext('2d')!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        this.drawBase(g, proj, w, h, clipped, center, limit, night);
        this.drawLines(g, staticSets, proj);
        this.drawPoints(g, staticSets, proj, clipped, center, limit);
        this.drawLabels(g, proj, clipped, center, limit);
        g.beginPath(); geoPath(proj, g)(SPHERE as any);
        g.strokeStyle = 'rgba(170,190,220,0.4)'; g.lineWidth = 1; g.stroke();
        this.cacheKey = staticKey;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      ctx.drawImage(this.cache, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawPoints(ctx, dynamicSets, proj, clipped, center, limit);
      this.lastKey = fullKey;
    }

    // Only signal real view changes (not data refreshes) so overlay trails survive.
    if (viewSig !== this.viewSig) { this.viewSig = viewSig; this.onChange?.(); }
  }

  private drawBase(g: CanvasRenderingContext2D, proj: GeoProjection, w: number, h: number, clipped: boolean | undefined, center: [number, number], limit: number, night: [number, number] | null) {
    const path = geoPath(proj, g);
    const css = getComputedStyle(document.documentElement);
    g.beginPath(); path(SPHERE as any);
    g.fillStyle = css.getPropertyValue('--ocean').trim() || '#0b1624'; g.fill();
    if (this.texture) {
      this.drawTexture(g, proj, path, w, h, clipped, center, limit);
      g.beginPath(); path(GRATICULE);
      g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 0.6; g.stroke();
    } else {
      g.beginPath(); path(GRATICULE);
      g.strokeStyle = 'rgba(140,170,210,0.12)'; g.lineWidth = 0.6; g.stroke();
      g.beginPath(); path((this.dragging ? LAND_LO : LAND_HI) as any);
      g.fillStyle = css.getPropertyValue('--land').trim() || '#1c2633'; g.fill();
      g.strokeStyle = 'rgba(170,190,220,0.35)'; g.lineWidth = 0.5; g.stroke();
    }
    if (night) {
      g.beginPath(); path(geoCircle().center(night).radius(90)());
      g.fillStyle = 'rgba(0,0,20,0.35)'; g.fill();
    }
  }

  /**
   * Points grouped by color so the canvas parses each color once (one parse per point was ~83k
   * switches, ~480 ms with fires on). While zooming/dragging only every k-th point is drawn.
   */
  private drawPoints(g: CanvasRenderingContext2D, sets: PointSet[], proj: GeoProjection, clipped: boolean | undefined, center: [number, number], limit: number) {
    const all: AtlasPoint[] = [];
    for (const set of sets) for (const p of set.points()) all.push(p);
    if (!all.length) return;
    const step = this.dragging ? Math.max(1, Math.ceil(all.length / 15000)) : 1;
    const groups = new Map<number, AtlasPoint[]>();
    for (let i = 0; i < all.length; i += step) {
      const c = all[i].color;
      const k = ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | (c[3] & 0xf0)) >>> 0;
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(all[i]);
    }
    const zs = Math.sqrt(this.zoom);
    for (const [, pts] of groups) {
      const c = pts[0].color;
      g.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${(c[3] / 255).toFixed(2)})`;
      g.beginPath();
      for (const p of pts) {
        if (clipped && geoDistance([p.lon, p.lat], center) > limit) continue;
        const xy = proj([p.lon, p.lat]);
        if (!xy) continue;
        const s = p.size * zs;
        g.rect(xy[0] - s / 2, xy[1] - s / 2, s, s);
      }
      g.fill();
    }
  }

  /** Reference lines as geographic LineStrings: d3 handles projection, clipping and the antimeridian. */
  private drawLines(g: CanvasRenderingContext2D, sets: PointSet[], proj: GeoProjection) {
    const path = geoPath(proj, g);
    for (const set of sets) {
      if (!set.lines) continue;
      for (const l of set.lines()) {
        g.beginPath(); path({ type: 'LineString', coordinates: l.coords } as any);
        g.strokeStyle = `rgba(${l.color[0]},${l.color[1]},${l.color[2]},${(l.color[3] / 255).toFixed(2)})`;
        g.lineWidth = l.width; g.stroke();
      }
    }
  }

  private drawLabels(g: CanvasRenderingContext2D, proj: GeoProjection, clipped: boolean | undefined, center: [number, number], limit: number) {
    
    if (this.places.length) {
      const seen = (p: { lon: number; lat: number }): [number, number] | null => (clipped && geoDistance([p.lon, p.lat], center) > limit ? null : proj([p.lon, p.lat]));
      const taken = this.labels.filter((l) => !l.plain).flatMap((l) => { const xy = seen(l); return xy ? [[xy[0], xy[1], l.name] as [number, number, string]] : []; });
      const drawn = fitPlaces(this.places, seen, { width: this.canvas.clientWidth, height: this.canvas.clientHeight }, taken);
      g.font = '10.5px ui-sans-serif, system-ui, sans-serif'; g.textBaseline = 'middle';
      for (const { place, x, y } of drawn) {
        g.fillStyle = 'rgb(196,210,232)'; g.beginPath(); g.arc(x, y, 2, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 3; g.strokeText(place.name, x + 5, y); g.fillText(place.name, x + 5, y);
      }
    }
    if (!this.labels.length) return;
    g.textBaseline = 'middle';
    for (const l of this.labels) {
      if (clipped && geoDistance([l.lon, l.lat], center) > limit) continue;
      const xy = proj([l.lon, l.lat]);
      if (!xy) continue;
      g.font = `${l.plain ? 10 : 11}px ui-sans-serif, system-ui, sans-serif`;
      if (l.plain) {
        g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 2; g.strokeText(l.name, xy[0] + 3, xy[1] - 7);
        g.fillStyle = l.color; g.fillText(l.name, xy[0] + 3, xy[1] - 7);
        continue;
      }
      g.fillStyle = l.color;
      g.beginPath(); g.arc(xy[0], xy[1], 3.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 3; g.strokeText(l.name, xy[0] + 6, xy[1]);
      g.fillStyle = '#fff'; g.fillText(l.name, xy[0] + 6, xy[1]);
    }
  }

  // ---- helpers for overlays (wind particles) drawn on a separate canvas
  projectPoint(lon: number, lat: number): [number, number] | null {
    if (this.limit < Math.PI && geoDistance([lon, lat], this.center) > this.limit) return null;
    const xy = this.proj([lon, lat]);
    return xy && Number.isFinite(xy[0]) && Number.isFinite(xy[1]) ? [xy[0], xy[1]] : null;
  }
  invertPoint(x: number, y: number): [number, number] | null {
    const ll = this.proj.invert?.([x, y]);
    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]) || Math.abs(ll[1]) > 90) return null;
    const back = this.projectPoint(ll[0], ll[1]);
    if (!back || Math.abs(back[0] - x) > 1 || Math.abs(back[1] - y) > 1) return null;
    return [ll[0], ll[1]];
  }
  degPerPx() { return 180 / Math.PI / this.proj.scale(); }
}
