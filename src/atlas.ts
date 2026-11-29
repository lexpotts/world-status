// "Atlas" view: a canvas renderer using d3-geo so we can show the same point
// data in any projection (orthographic, Winkel tripel, Waterman butterfly…),
// the way earth.nullschool.net does. Raster tile layers are not reprojected here.
import {
  geoAzimuthalEquidistant, geoCircle, geoConicEquidistant, geoDistance, geoEqualEarth, geoEquirectangular,
  geoGraticule10, geoOrthographic, geoPath, geoStereographic, type GeoProjection,
} from 'd3-geo';
import { geoMollweide, geoPolyhedralWaterman, geoRobinson, geoWinkel3 } from 'd3-geo-projection';
import { feature } from 'topojson-client';
import land110 from 'world-atlas/land-110m.json';
import land50 from 'world-atlas/land-50m.json';
import type { AtlasPoint } from './types';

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

export class Atlas {
  private ctx: CanvasRenderingContext2D;
  private proj!: GeoProjection;
  private key = 'orthographic';
  private rot: [number, number, number] = [-10, -20, 0];
  private zoom = 1;
  private dragging = false;
  private queued = false;
  visible = false;
  /** Supplies the current point sets; called on every redraw. */
  points: () => Iterable<AtlasPoint>[] = () => [];
  /** Returns the antisolar point [lon, lat]; night is the hemisphere around it. */
  night: (() => [number, number]) | null = null;
  /** Called after every redraw (rotation, zoom, resize). */
  onChange: (() => void) | null = null;
  private center: [number, number] = [0, 0];
  private limit = Math.PI;
  private viewSig = '';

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
      this.zoom = Math.max(0.5, Math.min(12, this.zoom * Math.exp(-e.deltaY * 0.0015)));
      this.redraw();
    }, { passive: false });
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

  private draw() {
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const proj = this.proj.rotate(this.rot);
    // Keep the map clear of the side panel on desktop layouts.
    const panelOpen = w > 700 && !document.body.classList.contains('panel-collapsed');
    proj.fitExtent([[panelOpen ? 344 : 24, 24], [w - 24, h - 24]], SPHERE as any);
    proj.scale(proj.scale() * this.zoom);
    const path = geoPath(proj, ctx);
    const clipped = PROJECTIONS[this.key].tilt;
    const center: [number, number] = (this.center = [-this.rot[0], -this.rot[1]]);
    const limit = (this.limit = clipped ? (this.key === 'orthographic' ? Math.PI / 2 : Math.PI * 0.98) : Math.PI);

    const css = getComputedStyle(document.documentElement);
    ctx.beginPath(); path(SPHERE as any);
    ctx.fillStyle = css.getPropertyValue('--ocean').trim() || '#0b1624'; ctx.fill();

    ctx.beginPath(); path(GRATICULE);
    ctx.strokeStyle = 'rgba(140,170,210,0.12)'; ctx.lineWidth = 0.6; ctx.stroke();

    ctx.beginPath(); path((this.dragging ? LAND_LO : LAND_HI) as any);
    ctx.fillStyle = css.getPropertyValue('--land').trim() || '#1c2633'; ctx.fill();
    ctx.strokeStyle = 'rgba(170,190,220,0.35)'; ctx.lineWidth = 0.5; ctx.stroke();

    if (this.night) {
      ctx.beginPath(); path(geoCircle().center(this.night()).radius(90)());
      ctx.fillStyle = 'rgba(0,0,20,0.35)'; ctx.fill();
    }

    for (const set of this.points()) {
      let lastColor = '';
      for (const p of set) {
        if (clipped && geoDistance([p.lon, p.lat], center) > limit) continue;
        const xy = proj([p.lon, p.lat]);
        if (!xy) continue;
        const c = `rgba(${p.color[0]},${p.color[1]},${p.color[2]},${(p.color[3] / 255).toFixed(2)})`;
        if (c !== lastColor) { ctx.fillStyle = c; lastColor = c; }
        const s = p.size * Math.sqrt(this.zoom);
        ctx.fillRect(xy[0] - s / 2, xy[1] - s / 2, s, s);
      }
    }

    ctx.beginPath(); path(SPHERE as any);
    ctx.strokeStyle = 'rgba(170,190,220,0.4)'; ctx.lineWidth = 1; ctx.stroke();
    // Only signal real view changes (not data refreshes) so overlay trails survive.
    const sig = `${this.key}|${this.rot}|${this.zoom}|${w}|${h}|${panelOpen}`;
    if (sig !== this.viewSig) { this.viewSig = sig; this.onChange?.(); }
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
