"""Fetches what gen-venus.py needs into a folder. Cloud pictures: about 5 GB pass through (the server only sends whole files), 0.5 GB is kept.

Run:  python scripts/fetch-venus.py <folder for downloads> [how many orbits, to try it out]    (needs numpy, scipy, pyfive; a venv is fine)

Sources
 - Akatsuki cloud maps, one ultraviolet (365 nm) and one infrared (10 micron) picture per orbit of about 11 days, Dec 2015 to 2024:
   UVI doi:10.17597/isas.darts/vco-00016, LIR vco-00019. Cloud winds: vco-00020. JAXA, ISAS data policy (compatible with CC BY 4.0).
 - Heights: VenusTopo719, Zenodo 3870926. Crust: Zenodo 14064036. Volcanoes: Hahn & Byrne 2022, doi:10.7936/77ps-1s85. All CC BY 4.0.
 - Probes and balloons: Pioneer Venus and Vega, NASA PDS Atmospheres node (public).
Finished files are kept, so a second run only fetches what is missing.
"""
import io, json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import numpy as np, pyfive
from scipy.io import netcdf_file

DL = Path(sys.argv[1]).resolve(); LIMIT = int(sys.argv[2]) if len(sys.argv) > 2 else None
PUB = 'https://data.darts.isas.jaxa.jp/pub/pds3/extras/'; PDS = 'https://atmos.nmsu.edu/PDS/data/'
def get(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'data-fetch'}), timeout=120) as r: return r.read()
        except Exception as e:
            if attempt == 3 or getattr(e, 'code', 0) in (403, 404): raise
def keep(name, url):
    f = DL / name; f.parent.mkdir(parents=True, exist_ok=True)
    if not f.exists(): d = get(url); t = f.with_suffix('.part'); t.write_bytes(d); t.replace(f)
    return f
keep('topo/shape.gz', 'https://zenodo.org/api/records/3870926/files/VenusTopo719.shape.gz/content')
keep('crust/models.zip', 'https://zenodo.org/api/records/14064036/files/Venus-Litho-Models.zip/content')
keep('volcano/hahn.zip', 'https://data.library.wustl.edu/record/94/files/doi10793677ps1s85_hahn_dip.zip')
keep('probes/pv_sed.tgz', PDS + 'PDS4/pv_sed_bundle.tar.gz')
for p in ('day', 'large', 'night', 'north'): keep(f'probes/dlbi_{p}.tab', f'{PDS}PDS4/pvmp_dlbi/data/dlbi_{p}_atm_vel.tab')
for p in ('vg2lr.dat', 'vg1bl_rdr.dat', 'vg2bl_rdr.dat'): keep('vega/' + p, f'{PDS}vega_5001/data/{p}')
wind = netcdf_file(keep('wind/daily365.nc', PUB + 'vco_cmv_v1.3/data/uvi_20231118_201512_202305/daily_uvi_nmin3_365_eps20_pp0hvlen2.0_LT.nc'), mmap=False)
T0 = datetime(2000, 1, 1, tzinfo=timezone.utc)
seen = {(T0 + timedelta(hours=float(t))).strftime('%Y%m%d'): int((abs(u) < 1e3).sum()) for t, u in zip(wind.variables['time'][:], wind.variables['U'][:])}  # places with a wind that day: how good the sunlit view was

links = lambda url: re.findall(r'href="([^"?/]+/?)"', get(url).decode('utf8', 'replace'))
def listing(kind, level):
    saved = DL / f'list-{kind}.json'
    if saved.exists(): return json.loads(saved.read_text())
    base = f'{PUB}vco_{kind}_l3_v1.1/'; out = []
    dirs = [f'{base}{v}data/{level}/netcdf/' for v in links(base) if re.fullmatch(rf'vco{kind}_\d+/', v)]
    with ThreadPoolExecutor(4) as pool:
        orbits = [d + o for d, os in zip(dirs, pool.map(links, dirs)) for o in os if re.fullmatch(r'r\d+/', o)]
        for o, files in zip(orbits, pool.map(links, orbits)): out.append((int(re.search(r'r(\d+)/$', o)[1]), o, [f for f in files if f.endswith('.nc')]))
    saved.write_text(json.dumps(sorted(out))); return sorted(out)
stamp = lambda f: datetime.strptime(re.search(r'_(\d{8}_\d{6})_', f)[1], '%Y%m%d_%H%M%S').replace(tzinfo=timezone.utc)
def small(a, n):  # average n x n cells, leaving out the empty ones
    h, w = a.shape; b = a.reshape(h // n, n, w // n, n); ok = np.isfinite(b)
    return np.where(ok.mean((1, 3)) > .5, np.where(ok, b, 0).sum((1, 3)) / np.maximum(ok.sum((1, 3)), 1), np.nan)
def field(h, k):
    v = h[k]; a = np.asarray(v[0], float); at = dict(v.attrs)
    for m in ('_FillValue', 'missing_value'):
        if m in at: a[a == float(np.ravel(at[m])[0])] = np.nan
    return a * float(np.ravel(at.get('scale_factor', 1))[0]) + float(np.ravel(at.get('add_offset', 0))[0])
def picture(job):
    kind, name, url = job; out = DL / 'clouds' / f'{name[:-3]}.npz'
    if out.exists(): return
    h = pyfive.File(io.BytesIO(get(url))); lon = np.asarray(h['longitude'][...]); lat = np.asarray(h['latitude'][...])
    assert lon[0] < 1 and lat[0] < 0, name  # 0 to 360 east, south first
    n = len(lat) // 360 if kind == 'uvi' else len(lat) // 180
    v, i, e = (small(field(h, k), n)[::-1].astype('f4') for k in (('radiance' if kind == 'uvi' else 'btemp'), 'inangle', 'emangle'))
    hours = float(h['time'][0])
    half = v.shape[1] // 2; t = out.with_suffix('.part.npz')
    np.savez_compressed(t, v=np.roll(v, half, 1), i=np.roll(i, half, 1).astype('f2'), e=np.roll(e, half, 1).astype('f2'), hours=hours); t.replace(out)  # from 180 W, north first

(DL / 'clouds').mkdir(exist_ok=True)
uv, ir = listing('uvi', 'l3b'), listing('lir', 'l3d'); jobs = []
warm = sorted((stamp(f), o + f, f) for _, o, fs in ir for f in fs)
times = np.array([w[0].timestamp() for w in warm])
for orbit, o, files in uv[:LIMIT]:
    blue = [f for f in files if '_365_' in f]
    if not blue: continue
    days = sorted({f[4:12] for f in blue}); best = max(days, key=lambda d: (seen.get(d, 0), -abs(days.index(d) - len(days) / 2))); same = [f for f in blue if f[4:12] == best]; f = same[len(same) // 2]
    jobs.append(('uvi', f, o + f))
    k = int(np.argmin(abs(times - stamp(f).timestamp())))
    if abs(times[k] - stamp(f).timestamp()) < 3 * 86400: jobs.append(('lir', warm[k][2], warm[k][1]))
print(len(uv), 'ultraviolet orbits,', len(warm), 'infrared pictures listed;', len(jobs), 'to fetch', flush=True)
with ThreadPoolExecutor(4) as pool:
    for n, _ in enumerate(pool.map(picture, jobs), 1):
        if n % 20 == 0: print(n, 'done', flush=True)
