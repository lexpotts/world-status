// Upstream usage accounting for the management page: every request the relay makes is
// classified by service and counted, so we can show usage against each provider's limit.
//
// Short windows (per minute / 10 min) use exact timestamps kept in memory; longer views use
// hourly bins that are saved to the store so daily totals survive restarts.

const H = 3600_000;

/**
 * Known services: how to recognise their URLs, what a call costs, and the limit we watch.
 * `limit.window` is in ms; `limit.max` may depend on configuration (e.g. OpenSky with a key).
 */
export const SERVICES = {
  opensky: {
    label: 'OpenSky Network', match: /opensky-network\.org\/api\//,
    cost: (url) => (/\/states\/all/.test(url) ? 4 : 1), unit: 'credits',
    remainingHeader: 'x-rate-limit-remaining',
    limit: (env) => ({ window: 24 * H, max: env.OPENSKY_CLIENT_ID && env.OPENSKY_CLIENT_SECRET ? 4000 : 400, text: 'credits per day' }),
  },
  opensky_auth: { label: 'OpenSky auth', match: /auth\.opensky-network\.org/ },
  gfw: {
    label: 'Global Fishing Watch', match: /globalfishingwatch\.org/,
    limit: () => ({ window: 24 * H, max: 50000, text: 'requests per day (per user, all tokens)' }),
    remainingHeader: 'x-ratelimit-daily-remaining-requests',
  },
  firms_api: {
    label: 'NASA FIRMS area API', match: /firms\.modaps\.eosdis\.nasa\.gov\/api\//,
    limit: () => ({ window: 10 * 60_000, max: 5000, text: 'transactions per 10 min' }),
  },
  firms_csv: { label: 'NASA FIRMS public CSVs', match: /firms\.modaps\.eosdis\.nasa\.gov\/data\// },
  nomads: {
    label: 'NOAA NOMADS (GFS)', match: /nomads\.ncep\.noaa\.gov/,
    limit: () => ({ window: 60_000, max: 60, text: 'requests per minute (approximate; NOAA blocks heavy IPs)' }),
  },
  celestrak: {
    label: 'CelesTrak', match: /celestrak\.org/,
    // One download per group per 2 h; we track the busiest group.
    limit: () => ({ window: 2 * H, max: 1, text: 'download per group per 2 h', perKey: (url) => new URL(url).searchParams.get('GROUP') ?? '?' }),
  },
  swpc: { label: 'NOAA SWPC', match: /services\.swpc\.noaa\.gov/ },
  gvp: { label: 'Smithsonian GVP', match: /volcano\.si\.edu/ },
  nsidc: { label: 'NSIDC', match: /nsidc\.org/ },
  usgs_planetary: { label: 'USGS Astrogeology', match: /planetarymaps\.usgs\.gov/ },
  helioviewer: { label: 'Helioviewer (solar images)', match: /api\.helioviewer\.org/ },
  horizons: { label: 'JPL Horizons (spacecraft positions)', match: /ssd\.jpl\.nasa\.gov\/api\/horizons/ },
  roverweather: { label: 'NASA Curiosity weather', match: /mars\.nasa\.gov\/rss\/api/ },
  mmgis: { label: 'NASA MMGIS (rover drives)', match: /mars\.nasa\.gov\/mmgis-maps/ },
  inaturalist: {
    label: 'iNaturalist (whale and shark sightings)', match: /api\.inaturalist\.org/,
    limit: () => ({ window: 24 * H, max: 10000, text: 'requests per day (about 1 per second)' }),
  },
  acartia: { label: 'Acartia (whale reports)', match: /acartia\.io/ },
  coastwatch: { label: 'NOAA CoastWatch ERDDAP (animal tags)', match: /coastwatch\.pfeg\.noaa\.gov/ },
  inbo: { label: 'INBO (gull tracks)', match: /ipt\.inbo\.be/ },
  gbif: { label: 'GBIF (vulture tracks)', match: /api\.gbif\.org/ },
  adsblol: { label: 'adsb.lol (military aircraft)', match: /api\.adsb\.lol/ },
  digitraffic: { label: 'Digitraffic Finland (trains, ships)', match: /digitraffic\.fi/ },
  amtraker: { label: 'Amtraker (trains)', match: /amtraker\.com/ },
  awc: { label: 'NOAA Aviation Weather Center', match: /aviationweather\.gov/ },
  nws: { label: 'US National Weather Service alerts', match: /api\.weather\.gov/ },
  osmc: { label: 'NOAA ocean observing (OSMC)', match: /osmc\.noaa\.gov/ },
  gdacs: { label: 'GDACS disaster alerts', match: /gdacs\.org/ },
  cad: { label: 'NASA/JPL asteroid passes', match: /ssd-api\.jpl\.nasa\.gov\/cad/ },
  cneos: { label: 'NASA/JPL fireballs', match: /ssd-api\.jpl\.nasa\.gov\/fireball/ },
  nwsrivers: { label: 'NOAA river gauges', match: /mapservices\.weather\.noaa\.gov/ },
  sensorcommunity: { label: 'Sensor.Community (air quality)', match: /sensor\.community/ },
  wri: { label: 'WRI power plants (GitHub)', match: /global-power-plant-database/ },
  cablemap: { label: 'TeleGeography (undersea cables)', match: /submarinecablemap\.com/ },
  naturalearth: { label: 'Natural Earth (rivers, disputed areas)', match: /natural-earth-vector/ },
  adsbdb: { label: 'adsbdb (flight routes, aircraft types)', match: /adsbdb\.com/ },
  ncei: { label: 'NOAA hazard history', match: /ngdc\.noaa\.gov\/hazel/ },
  hans: { label: 'USGS volcano alerts', match: /volcanoes\.usgs\.gov/ },
  ndbc: { label: 'NOAA buoys (NDBC)', match: /ndbc\.noaa\.gov/ },
  tfr: { label: 'FAA flight restrictions', match: /tfr\.faa\.gov/ },
  radio: { label: 'Radio Browser', match: /radio-browser\.info/ },
  tides: { label: 'NOAA Tides & Currents', match: /tidesandcurrents\.noaa\.gov/ },
  bfs: { label: 'BfS radiation (Germany)', match: /imis\.bfs\.de/ },
  fmi: { label: 'FMI / STUK radiation (Finland)', match: /opendata\.fmi\.fi/ },
  tsunami: { label: 'tsunami.gov bulletins', match: /tsunami\.gov/ },
  sondehub: { label: 'SondeHub (weather balloons)', match: /sondehub\.org/ },
  launchlibrary: { label: 'Launch Library 2', match: /thespacedevs\.com/, limit: () => ({ window: H, max: 15, text: 'requests per hour' }) },
  itslive: { label: 'ITS_LIVE tiles', match: /glacierflow/ },
};
export function classify(url) {
  for (const [id, s] of Object.entries(SERVICES)) if (s.match.test(url)) return id;
  return 'other';
}

/**
 * A failed call: network error, auth refusal, rate limit or server error. A 404 is a normal answer
 * for us (GFS runs not published yet, empty tiles), so it counts as a request but not a failure.
 */
export const isFailure = (status) => status === 0 || status === 401 || status === 403 || status === 429 || status >= 500;

export class Usage {
  constructor({ load, save, env = process.env, now = () => Date.now() } = {}) {
    this.env = env;
    this.now = now;
    this.save = save;
    /** service -> [{ t, cost, status, key }] (last 24 h) */
    this.events = new Map();
    /** service -> Map(hourStart -> { n, cost, errors }) (last 7 days, persisted) */
    this.hours = new Map();
    /** service -> { lastOk, lastError: { t, status, message }, extra } */
    this.state = new Map();
    const saved = load?.();
    if (saved) {
      for (const [svc, bins] of Object.entries(saved.hours ?? {})) this.hours.set(svc, new Map(bins));
      for (const [svc, st] of Object.entries(saved.state ?? {})) {
        // Older saves counted 404s as errors; drop those.
        if (st.lastError && !isFailure(st.lastError.status)) delete st.lastError;
        this.state.set(svc, st);
      }
    }
    this.dirty = false;
  }

  /** Record one upstream call. `status` is the HTTP status, or 0 for a network error. */
  record(url, status, message) {
    const svc = classify(url);
    const def = SERVICES[svc];
    const t = this.now();
    const cost = def?.cost ? def.cost(url) : 1;
    const key = def?.limit?.(this.env)?.perKey?.(url);
    const ev = this.events.get(svc) ?? this.events.set(svc, []).get(svc);
    ev.push({ t, cost, status, key });
    // Keep 24 h of exact events (the longest limit window).
    while (ev.length && ev[0].t < t - 24 * H) ev.shift();
    const hour = Math.floor(t / H) * H;
    const bins = this.hours.get(svc) ?? this.hours.set(svc, new Map()).get(svc);
    const bin = bins.get(hour) ?? { n: 0, cost: 0, errors: 0 };
    const failed = isFailure(status);
    bin.n++; bin.cost += cost; if (failed) bin.errors++;
    bins.set(hour, bin);
    for (const h of bins.keys()) if (h < hour - 7 * 24 * H) bins.delete(h);
    const st = this.state.get(svc) ?? {};
    if (failed) st.lastError = { t, status, message: message ?? `HTTP ${status}` };
    else st.lastOk = t;
    this.state.set(svc, st);
    this.dirty = true;
  }

  /** Extra provider-reported facts (e.g. OpenSky's own remaining-credits header). */
  note(svc, extra) {
    const st = this.state.get(svc) ?? {};
    st.extra = { ...st.extra, ...extra, at: this.now() };
    this.state.set(svc, st);
    this.dirty = true;
  }

  /** Usage against the limit for one service: used, max, percent, and when the window frees up. */
  limitStatus(svc) {
    const lim = SERVICES[svc]?.limit?.(this.env);
    if (!lim) return null;
    const t = this.now();
    const inWin = (this.events.get(svc) ?? []).filter((e) => e.t > t - lim.window);
    let used;
    if (lim.perKey) {
      const byKey = new Map();
      for (const e of inWin) byKey.set(e.key, (byKey.get(e.key) ?? 0) + 1);
      used = Math.max(0, ...byKey.values());
    } else {
      used = inWin.reduce((a, e) => a + e.cost, 0);
      // Exact events are memory-only; for long windows also count the saved hourly bins so a
      // relay restart doesn't make the budget look fresh.
      if (lim.window >= H) {
        let binned = 0;
        for (const [h, b] of this.hours.get(svc) ?? []) if (h + H > t - lim.window) binned += b.cost;
        used = Math.max(used, binned);
      }
    }
    // If the provider told us how much is left (OpenSky does, per response), that's the truth:
    // it includes calls made before we started counting, or by other tools on this IP.
    const left = this.state.get(svc)?.extra;
    let source = 'counted';
    if (left?.remaining != null && t - left.at < lim.window && lim.max - left.remaining > used) {
      used = lim.max - left.remaining;
      source = 'provider';
    }
    return { window: lim.window, max: lim.max, used, pct: lim.max ? used / lim.max : 0, text: lim.text, source };
  }

  snapshot() {
    const t = this.now();
    const ids = new Set([...Object.keys(SERVICES), ...this.hours.keys()]);
    const out = [];
    for (const id of ids) {
      const bins = this.hours.get(id) ?? new Map();
      const hourly = [];
      for (let h = Math.floor(t / H) * H - 23 * H; h <= t; h += H) hourly.push([h, bins.get(h)?.n ?? 0, bins.get(h)?.errors ?? 0]);
      const day = hourly.reduce((a, r) => ({ n: a.n + r[1], errors: a.errors + r[2] }), { n: 0, errors: 0 });
      if (!day.n && !this.state.has(id) && !SERVICES[id]?.limit) continue; // never used, nothing to watch
      out.push({ id, label: SERVICES[id]?.label ?? id, unit: SERVICES[id]?.unit ?? 'requests', last24h: day, hourly, limit: this.limitStatus(id), ...this.state.get(id) });
    }
    return out.sort((a, b) => (b.limit?.pct ?? -1) - (a.limit?.pct ?? -1) || b.last24h.n - a.last24h.n);
  }

  /** Persist hourly bins + state (exact events are not needed across restarts). */
  flush() {
    if (!this.dirty || !this.save) return;
    this.save({
      hours: Object.fromEntries([...this.hours].map(([k, v]) => [k, [...v]])),
      state: Object.fromEntries(this.state),
    });
    this.dirty = false;
  }
}

/**
 * Wrap fetch so every upstream call is counted. Calls to the relay itself (loopback) are ignored.
 */
export function instrumentFetch(usage, baseFetch = globalThis.fetch) {
  return async function countedFetch(input, init) {
    const url = String(input instanceof Request ? input.url : input);
    if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) return baseFetch(input, init);
    try {
      const res = await baseFetch(input, init);
      usage.record(url, res.status);
      // Some providers report what's left of the budget (OpenSky credits, GFW daily requests):
      // that's the ground truth, including use we didn't see.
      const svc = classify(url);
      const header = SERVICES[svc]?.remainingHeader;
      const left = header ? res.headers?.get?.(header) : null;
      if (left != null && left !== '') usage.note(svc, { remaining: Number(left) });
      return res;
    } catch (err) {
      usage.record(url, 0, err.message);
      throw err;
    }
  };
}
