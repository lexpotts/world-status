"""Builds src/venus.gen.ts, public/venus/maps.bin and public/venus/clouds/*.webp: what orbiters and probes know of Venus.

Run:  python scripts/fetch-venus.py <folder>  first, then  python scripts/gen-venus.py <folder> [ground|clouds]    (needs numpy, scipy, pillow)
Sources: see fetch-venus.py. Eruption places and the solar wind boundary are typed into src/venus.ts.

maps.bin: height, crust, volcanoes, each 360x180 bytes from 180 W, north first; then the cloud-top wind, 24 local hours x 36 latitudes.
clouds/u_*.webp (ultraviolet, 720x360) and i_*.webp (cloud-top temperature, 360x180): gray pictures from 180 W, north first. Under 12: not seen.
"""
import csv, gzip, io, json, re, sys, tarfile, warnings, zipfile
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.io import netcdf_file
from scipy.spatial import cKDTree

warnings.simplefilter('ignore'); RAD = np.pi / 180
ROOT = Path(__file__).resolve().parent.parent; DL = Path(sys.argv[1]).resolve(); PART = sys.argv[2] if len(sys.argv) > 2 else 'all'
OUT = ROOT / 'public' / 'venus'; (OUT / 'clouds').mkdir(parents=True, exist_ok=True)
GEN = ROOT / 'src' / 'venus.gen.ts'
gen = {k: json.loads(v) for k, v in re.findall(r'^export const (\w+)[^=]*= (.*);$', GEN.read_text(encoding='utf8'), re.M)} if GEN.exists() else {}
lat1 = 89.5 - np.arange(180); lon1 = -179.5 + np.arange(360)

def legendre(n, x):
    """Normalised Legendre functions up to degree n (sum over the sphere of each harmonic squared = 4 pi), [degree, order]."""
    P = np.zeros((n + 1, n + 1)); s = np.sqrt(1 - x * x); P[0, 0] = 1
    for m in range(1, n + 1): P[m, m] = P[m - 1, m - 1] * s * np.sqrt((2 * m + 1) / (2 * m) * (2 if m == 1 else 1))
    for m in range(n): P[m + 1, m] = np.sqrt(2 * m + 3) * x * P[m, m]
    for l in range(2, n + 1):
        m = np.arange(l - 1); a = np.sqrt((4 * l * l - 1) / (l * l - m * m)); b = np.sqrt(((l - 1) ** 2 - m * m) / (4 * (l - 1) ** 2 - 1)); P[l, m] = a * (x * P[l - 1, m] - b * P[l - 2, m])
    return P
def heights(points=None, n=180):
    """Height in km above 6,051.8 km: the 1 degree map, or at given (lat, lon)."""
    C = np.zeros((n + 1, n + 1)); S = np.zeros((n + 1, n + 1))
    with gzip.open(DL / 'topo/shape.gz', 'rt') as f:
        for line in f:
            l, m, c, s = line.replace(',', ' ').split()[:4]
            if int(l) > n: break
            C[int(l), int(m)], S[int(l), int(m)] = float(c), float(s)
    at = lambda la, lo: (lambda P, k: (P * C).sum(0) @ np.cos(np.outer(k, np.atleast_1d(lo) * RAD)) + (P * S).sum(0) @ np.sin(np.outer(k, np.atleast_1d(lo) * RAD)))(legendre(n, np.sin(la * RAD)), np.arange(n + 1))
    return [float(at(la, lo)[0]) / 1000 - 6051.8 for la, lo in points] if points else np.array([at(la, lon1) for la in lat1]) / 1000 - 6051.8

def ground():
    H = heights(); print('height km', H.min(), H.max(), 'highest at', [(lat1[y], lon1[x]) for y, x in [np.unravel_index(H.argmax(), H.shape)]])
    z = zipfile.ZipFile(DL / 'crust/models.zip'); x = np.loadtxt(io.StringIO(z.read(next(n for n in z.namelist() if n.endswith('Crustal_Thickness.xyz'))).decode()))
    c = np.full((361, 721), np.nan); c[np.round((90 - x[:, 1]) * 2).astype(int), np.round((x[:, 0] % 360) * 2).astype(int)] = x[:, 2]; c[:, 720] = c[:, 0]
    c = np.roll((c[:-1, :-1] + c[1:, :-1] + c[:-1, 1:] + c[1:, 1:])[::2, ::2] / 4, 180, 1)  # cell corners to cell centers, then from 180 W
    print('crust km', np.nanmin(c), np.nanmax(c), 'mean', np.nansum(c * np.cos(lat1 * RAD)[:, None]) / np.cos(lat1 * RAD).sum() / 360, 'missing', np.isnan(c).sum(), 'agrees with heights', np.corrcoef(c.ravel(), H.ravel())[0, 1])
    z = zipfile.ZipFile(DL / 'volcano/hahn.zip'); rows = lambda k: list(csv.DictReader(io.StringIO(z.read(next(n for n in z.namelist() if f'/{k}_' in n and n.endswith('.csv'))).decode('utf-8-sig'))))
    pts = [(float(r.get('Lat') or r['Lat_Center']), float(r.get('Long') or r['Lon_Center'])) for k in ('01', '02', '03', '04', '05', '06') for r in rows(k)]
    v3 = lambda la, lo: np.stack([np.cos(la * RAD) * np.cos(lo * RAD), np.cos(la * RAD) * np.sin(lo * RAD), np.sin(la * RAD)], -1)
    A = 250 / 6051.8; tree = cKDTree(v3(*np.array(pts).T)); LA, LO = np.meshgrid(lat1, lon1, indexing='ij')
    n = tree.query_ball_point(v3(LA, LO).reshape(-1, 3), 2 * np.sin(A / 2), return_length=True).reshape(180, 360) / (2 * np.pi * 6051.8 ** 2 * (1 - np.cos(A))) * 1e5
    print(len(pts), 'volcanoes; per 100,000 sq km: middle', np.median(n), '99%', np.percentile(n, 99), 'most', n.max())
    big = sorted([[round(float(r['Lat_Center']), 1), round(float(r['Lon_Center']), 1), round(float(r['Diam_Geo'])), round(float(r['Height_km']), 1)] for k in ('05', '06') for r in rows(k)], key=lambda r: -r[2])
    gen['VOLCANOES'] = big; gen['VOLCANO_COUNT'] = len(pts); print(len(big), 'over 100 km', big[:3])
    # Winds at the cloud tops: average by latitude and time of day, 2015-2023, and by year near the equator.
    h = netcdf_file(DL / 'wind/daily365.nc', mmap=False); lt, la, tm, u = (np.array(h.variables[k][:], float) for k in ('LT', 'latitude', 'time', 'U')); u[abs(u) > 1e3] = np.nan
    W = np.zeros((36, 24), np.uint8)
    for i in range(36):
        for k in range(24):
            q = u[:, abs(la - (87.5 - 5 * i)) <= 2.5][:, :, abs(lt - k - .5) <= .5]; q = q[np.isfinite(q)]
            if len(q) > 2000: W[i, k] = round(min(254, -q.mean() * 2) + 1)
    print('wind m/s by latitude at noon', [int(x) // 2 for x in W[:, 12]], 'hours seen', np.where(W[17])[0])
    day = (tm / 24 + (datetime(2000, 1, 1) - datetime(1970, 1, 1)).days); m = [np.nanmean(x[(abs(la) <= 20)][:, abs(lt - 12) <= 3]) if np.isfinite(x[abs(la) <= 20][:, abs(lt - 12) <= 3]).sum() > 150 else np.nan for x in u]; m = np.array(m); ser = []
    for d in np.arange(np.floor(day.min()), day.max(), 60):
        q = m[(day >= d) & (day < d + 60) & np.isfinite(m)]
        if len(q) >= 4: ser.append([int(d + 30), round(-float(q.mean()), 1), round(float(q.std()), 1)])
    gen['WIND_YEARS'] = ser; print(len(ser), 'periods', ser[0], ser[-1], min(s[1] for s in ser), max(s[1] for s in ser))
    (OUT / 'maps.bin').write_bytes(np.round(np.clip((H + 3) * 16, 0, 255)).astype(np.uint8).tobytes() + np.round(np.clip(np.nan_to_num(c) * 2.5, 0, 255)).astype(np.uint8).tobytes() + np.round(np.clip(np.sqrt(n / 400) * 255, 0, 255)).astype(np.uint8).tobytes() + W.tobytes())
    probes()

SITES = {'vega2': (-7.14, 177.67), 'large': (4.4, -56), 'north': (59.3, 4.8), 'day': (-31.3, -42), 'night': (-28.7, 56.7)}
def probes():
    t = tarfile.open(DL / 'probes/pv_sed.tgz'); read = lambda n: [[float(x) if re.fullmatch(r'[-+.\dEe]+', x) else x for x in l.strip().rstrip(',').split(',')] for l in t.extractfile('pv_sed_bundle/data_atm_struct/' + n).read().decode().splitlines() if l.strip()]
    floor = dict(zip(SITES, heights(list(SITES.values())))); print('landing heights km', floor); out = {}; clock = {}
    for k, f in {'large': 'las', 'north': 'sas_north', 'day': 'sas_day', 'night': 'sas_night'}.items():
        rows = [r for r in read(f'descent_low_atm/{f}_low_atm_state.csv')]; clock[k] = np.array([[r[1], r[2]] for r in rows]); out[k] = np.array([[r[2], r[4], r[3], r[5]] for r in rows])  # km, K, bar, kg/m3
        print(k, 'lowest', out[k][-1], 'time', clock[k][0], clock[k][-1])
    v = np.array([[float(x) for x in l.split()] for l in (DL / 'vega/vg2lr.dat').read_text().splitlines() if len(l.split()) == 5]); out['vega2'] = np.stack([v[:, 4] / 1000, v[:, 3], v[:, 2], v[:, 2] * 1e5 / (191.4 * v[:, 3])], 1)
    near = lambda a: a[sorted({int(np.argmin(abs(a[:, 0] - z))) for z in np.arange(0, 66, 1.0) if abs(a[:, 0] - z).min() < 1.5}, key=lambda i: -a[i, 0])]  # about one row per km, top first
    gen['PROBES'] = {k: [[round(float(x), n) for x, n in zip(r, (1, 0, 3, 2))] for r in near(a)] for k, a in out.items()}
    winds = {}
    for k in ('large', 'north', 'day', 'night'):
        a = np.array([[float(x) for x in l.split()] for l in (DL / f'probes/dlbi_{k}.tab').read_text().splitlines() if len(l.split()) >= 5]); c = clock[k]; z = np.interp(a[:, 0], c[:, 0], c[:, 1], left=np.nan, right=np.nan)
        a, z = a[np.isfinite(z)], z[np.isfinite(z)]; print(k, 'wind to the west', [(round(z[i], 1), a[i, 2]) for i in range(0, len(z), max(1, len(z) // 7))]); winds[k] = [[round(float(z[i]), 1), round(float(a[i, 2]), 1)] for i in range(len(z)) if i % max(1, len(z) // 70) == 0]
    gen['PROBE_WINDS'] = winds
    # Air by height above 6,051.8 km. Pressure: three Pioneer Venus probes, placed by their landing heights. Temperature at each pressure: the
    # Vega 2 lander, the only one whose thermometer worked all the way down.
    low = {k: a[(a[:, 0] < 13)] for k, a in out.items()}; zp = np.concatenate([np.stack([low[k][:, 0] + floor[k], np.log(low[k][:, 2])], 1) for k in ('large', 'day', 'night')])
    fitP = np.polyfit(zp[:, 0], zp[:, 1], 2); fitT = np.polyfit(np.log(low['vega2'][:, 2]), low['vega2'][:, 1], 2); T = lambda q: np.polyval(fitT, np.polyval(fitP, q))
    gen['AIR'] = {'kelvin': [round(float(x), 4) for x in fitT], 'lnbar': [round(float(x), 6) for x in fitP]}; print('at -2, 0, 5, 10 km:', [(round(T(q), 1), round(float(np.exp(np.polyval(fitP, q))), 1)) for q in (-2, 0, 5, 10)])
    for k in low: print(' check', k, 'biggest miss K', abs(np.polyval(fitT, np.log(low[k][:, 2])) - low[k][:, 1]).max().round(1))
    # Vega balloons: placed by radio telescopes. Angles in radians, east positive.
    tracks = []
    for b, start in ((1, '1985-06-11'), (2, '1985-06-15')):
        r = [l.split() for l in (DL / f'vega/vg{b}bl_rdr.dat').read_text().splitlines()]; q = [x for x in r if float(x[9]) > 1000 and int(x[12]) >= 3]; print('balloon', b, len(q), q[0][:1] + q[0][9:18]); tracks.append([[int(float(x[0])), round(float(x[13]) / RAD, 2), round(float(x[11]) / RAD, 2), round(float(x[3]) - 273.15) if int(x[4]) else None, -float(x[15])] for x in q])
    gen['BALLOONS'] = tracks

def clouds():
    area = np.cos(lat1 * RAD)
    def load(kind):
        for f in sorted((DL / 'clouds').glob(kind + '_*.npz')):
            z = np.load(f); yield f, z['v'].astype(float), np.cos(z['i'].astype(float) * RAD), np.cos(z['e'].astype(float) * RAD), round(float(z['hours']) * 60 + 946684800 / 60)
    for old in (OUT / 'clouds').glob('*.webp'): old.unlink()
    times, dropped = [], 0  # ultraviolet: even out the light (Minnaert's law, fitted to each picture), then stretch
    for f, v, m0, m, t in load('uvi'):
        ok = np.isfinite(v) & (m0 > np.cos(82 * RAD)) & (m > np.cos(78 * RAD)) & (v > 0); w = np.repeat(area, 2)[:, None] if v.shape[0] == 360 else area[:, None]
        if (ok * w).sum() / (w.sum() * v.shape[1]) < .12: dropped += 1; continue
        k, c = np.polyfit(np.log(m0[ok] * m[ok]), np.log(v[ok] * m[ok]), 1); a = v * m / (np.clip(m0 * m, 1e-3, 1) ** k * np.exp(c)); lo, hi = np.percentile(a[ok], [1, 99])
        Image.fromarray(np.where(ok, 20 + 235 * np.clip((a - lo) / (hi - lo), 0, 1), 0).astype(np.uint8)).convert('RGB').save(OUT / f'clouds/u_{len(times)}.webp', quality=88, method=6); times.append(t)
    gen['UV_TIMES'] = times; print('ultraviolet', len(times), 'kept,', dropped, 'too narrow')
    pics = [(v, m, t, np.isfinite(v) & (m > np.cos(78 * RAD))) for _, v, _, m, t in load('lir')]; pics = [p for p in pics if (p[3] * area[:, None]).sum() / area.sum() / 360 >= .2]
    q = np.median([np.polyfit(1 - m[ok], v[ok], 2) for v, m, _, ok in pics], 0); times = []; print('infrared', len(pics), 'edge cooling', q)  # looking at a slant sees higher, colder air: one correction for all
    for v, m, t, ok in pics:
        a = v - q[0] * (1 - m) ** 2 - q[1] * (1 - m); Image.fromarray(np.where(ok, 20 + 235 * np.clip((a - 205) / 50, 0, 1), 0).astype(np.uint8)).convert('RGB').save(OUT / f'clouds/i_{len(times)}.webp', quality=90, method=6); times.append(t)
        if len(times) % 60 == 1: print(' K', np.percentile(a[ok], [1, 50, 99]).round(1))
    gen['IR_TIMES'] = times; print('MB', sum(f.stat().st_size for f in (OUT / 'clouds').iterdir()) / 1e6)
if PART in ('all', 'ground'): ground()
if PART in ('all', 'clouds'): clouds()
notes = {'VOLCANOES': 'Volcanoes over 100 km wide: latitude, longitude, km wide, km high', 'VOLCANO_COUNT': 'All volcanoes in the catalog', 'WIND_YEARS': 'Cloud-top wind near the equator around noon, 60 days at a time: days since 1970, m/s to the west, day-to-day spread',
         'PROBES': 'Air by height above the landing site: km, K, bar, kg/m3', 'PROBE_WINDS': 'Wind by height: km, m/s to the west', 'AIR': 'Fits, highest power first: the natural logarithm of pressure in bar by km above 6,051.8 km, and temperature in K by that logarithm', 'BALLOONS': 'Vega 1 and 2 balloons: seconds since midnight UTC on their first day, longitude, latitude, degrees C, m/s to the west',
         'UV_TIMES': 'When each ultraviolet picture was taken (minutes since 1970)', 'IR_TIMES': 'When each infrared picture was taken (minutes since 1970)'}
types = {'VOLCANOES': 'number[][]', 'VOLCANO_COUNT': 'number', 'WIND_YEARS': 'number[][]', 'PROBES': 'Record<string, number[][]>', 'PROBE_WINDS': 'Record<string, number[][]>', 'AIR': '{ kelvin: number[]; lnbar: number[] }', 'BALLOONS': '(number | null)[][][]', 'UV_TIMES': 'number[]', 'IR_TIMES': 'number[]'}
GEN.write_text('// Generated by scripts/gen-venus.py: do not edit. Sources are listed in scripts/fetch-venus.py.\n' + ''.join(f'/** {notes[k]}. */\nexport const {k}: {types[k]} = {json.dumps(gen[k], separators=(",", ":"))};\n' for k in notes if k in gen), encoding='utf8', newline='\n')
print('ts', GEN.stat().st_size // 1024, 'KB')
