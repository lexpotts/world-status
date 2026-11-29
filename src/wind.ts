// Animated wind particles. Particles live in lon/lat and are advected through a
// bilinearly interpolated u/v grid; a host supplies projection callbacks, so
// the same system draws over MapLibre (globe/flat) and the d3 Atlas view.

export interface WindGrid {
  level: string;
  refTime: number;
  validTime: number;
  forecastHour: number;
  nx: number; ny: number;
  lo1: number; la1: number;
  dx: number; dy: number;
  scale: number;
  u: number[]; v: number[];
}

export interface WindHost {
  /** Screen position in CSS px, or null if not visible. */
  project(lon: number, lat: number): [number, number] | null;
  /** Geographic position under a screen point, or null if off the planet. */
  unproject(x: number, y: number): [number, number] | null;
  /** Rough degrees of latitude per CSS pixel at the current zoom. */
  degPerPx(): number;
}

/** Speed color ramp (m/s → rgba), shared with the legend. */
export const WIND_STOPS: [number, string][] = [
  [0, 'rgba(180,200,230,0.55)'],
  [5, 'rgba(200,230,255,0.75)'],
  [10, 'rgba(255,255,255,0.9)'],
  [17, 'rgba(255,225,120,0.95)'],
  [25, 'rgba(255,150,80,1)'],
  [40, 'rgba(255,80,120,1)'],
  [60, 'rgba(230,90,255,1)'],
];
function bucketOf(speed: number) {
  let b = 0;
  while (b < WIND_STOPS.length - 1 && speed >= WIND_STOPS[b + 1][0]) b++;
  return b;
}

export class Field {
  private u: Float32Array;
  private v: Float32Array;
  constructor(public g: WindGrid) {
    this.u = Float32Array.from(g.u, (x) => x * g.scale);
    this.v = Float32Array.from(g.v, (x) => x * g.scale);
  }
  /** Bilinear interpolation; returns [u, v] in m/s. */
  at(lon: number, lat: number): [number, number] {
    const { nx, ny, lo1, la1, dx, dy } = this.g;
    let fx = (lon - lo1) / dx;
    fx = ((fx % nx) + nx) % nx;
    const fy = Math.min(ny - 1.001, Math.max(0, (la1 - lat) / dy));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = (x0 + 1) % nx, y1 = y0 + 1;
    const tx = fx - x0, ty = fy - y0;
    const i00 = y0 * nx + x0, i10 = y0 * nx + x1, i01 = y1 * nx + x0, i11 = y1 * nx + x1;
    const lerp = (a: Float32Array) =>
      (a[i00] * (1 - tx) + a[i10] * tx) * (1 - ty) + (a[i01] * (1 - tx) + a[i11] * tx) * ty;
    return [lerp(this.u), lerp(this.v)];
  }
}

interface Particle { lon: number; lat: number; age: number; max: number; x: number; y: number; ok: boolean }

export class WindParticles {
  private ctx: CanvasRenderingContext2D;
  private field: Field | null = null;
  private parts: Particle[] = [];
  private running = false;
  private clearNext = true;
  private frame = 0;
  /** Particles per 1000 CSS px² of canvas. */
  density = 3;
  /** Pixels moved per frame per m/s. Jet-stream winds use a lower value. */
  speedFactor = 0.22;

  constructor(private canvas: HTMLCanvasElement, private host: WindHost) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => this.reset()).observe(canvas);
  }

  setGrid(g: WindGrid | null) {
    this.field = g ? new Field(g) : null;
    this.speedFactor = g && g.level !== 'surface' ? 0.08 : 0.22;
    this.reset();
    if (g) this.start(); else this.stop();
  }
  setHost(h: WindHost) { this.host = h; this.reset(); }

  /** Call when the view moves: trails are in screen space and must be dropped. */
  viewChanged() { this.clearNext = true; }
  /** Skip advecting/drawing while the camera moves (re-projecting thousands of particles per frame
   *  halved the frame rate while zooming); particles are re-seeded when it settles. */
  paused = false;
  setPaused(p: boolean) {
    this.paused = p;
    this.clearNext = true;
    if (!p) this.reset();
  }

  reset() {
    this.parts = [];
    this.clearNext = true;
  }

  private start() {
    if (this.running) return;
    this.running = true;
    let warned = false;
    const loop = () => {
      if (!this.running) return;
      // Never let one bad frame kill the animation for good.
      try { this.step(); } catch (err) {
        if (!warned) { console.warn('wind particles: frame failed', err); warned = true; }
        this.reset();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  stop() {
    this.running = false;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private spawn(p: Particle) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    p.age = 0;
    p.max = 40 + Math.random() * 80;
    p.ok = false;
    let found = false;
    for (let tries = 0; tries < 6 && !found; tries++) {
      const ll = this.host.unproject(Math.random() * w, Math.random() * h);
      if (ll && Math.abs(ll[1]) < 89) { p.lon = ll[0]; p.lat = ll[1]; found = true; }
    }
    // No spot on the planet this frame (e.g. mostly-space view): retry next frame
    // rather than keep a stale position that may be past the pole.
    if (!found) return;
    const xy = this.host.project(p.lon, p.lat);
    p.ok = !!xy;
    if (xy) { p.x = xy[0]; p.y = xy[1]; }
  }

  private step() {
    const { canvas, ctx, field } = this;
    if (!field || canvas.clientWidth === 0) return;
    if (this.paused) {
      if (this.clearNext) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); this.clearNext = false; }
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      this.clearNext = true;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Fade old trails (or wipe them after the view moved).
    if (this.clearNext) {
      ctx.clearRect(0, 0, w, h);
      this.clearNext = false;
    } else {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.93)';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
    }

    const target = Math.round((w * h) / 1000 * this.density);
    while (this.parts.length < target) {
      const p = { lon: 0, lat: 0, age: 0, max: 0, x: 0, y: 0, ok: false };
      this.spawn(p);
      p.age = Math.random() * p.max; // stagger lifetimes
      this.parts.push(p);
    }
    if (this.parts.length > target) this.parts.length = target;

    const degPx = this.host.degPerPx();
    const buckets: number[][] = WIND_STOPS.map(() => []);
    for (const p of this.parts) {
      if (++p.age > p.max || !p.ok) { this.spawn(p); continue; }
      const [u, v] = field.at(p.lon, p.lat);
      const speed = Math.hypot(u, v);
      const k = this.speedFactor * degPx;
      const coslat = Math.max(0.15, Math.cos((p.lat * Math.PI) / 180));
      p.lat += v * k;
      p.lon += (u * k) / coslat;
      if (p.lat > 89 || p.lat < -89) { this.spawn(p); continue; }
      if (p.lon > 180) p.lon -= 360; else if (p.lon < -180) p.lon += 360;
      const xy = this.host.project(p.lon, p.lat);
      if (!xy) { p.ok = false; continue; }
      // Skip segments that jump across the screen (antimeridian, projection seams).
      if (Math.abs(xy[0] - p.x) < 40 && Math.abs(xy[1] - p.y) < 40) {
        buckets[bucketOf(speed)].push(p.x, p.y, xy[0], xy[1]);
      }
      p.x = xy[0]; p.y = xy[1];
    }

    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    buckets.forEach((segs, b) => {
      if (!segs.length) return;
      ctx.strokeStyle = WIND_STOPS[b][1];
      ctx.beginPath();
      for (let i = 0; i < segs.length; i += 4) {
        ctx.moveTo(segs[i], segs[i + 1]);
        ctx.lineTo(segs[i + 2], segs[i + 3]);
      }
      ctx.stroke();
    });
    this.frame++;
  }
}
