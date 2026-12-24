"""Builds src/moon.gen.ts, public/moon/maps.bin and public/moon/heat.bin: what orbiters and the Apollo stations measured on the Moon.

Run:  python scripts/fetch-moon.py <folder>  first, then  python scripts/gen-moon.py <folder>    (needs numpy, pypdf)
Sources: see fetch-moon.py.

maps.bin, all from 180 W and north first: magnetic strength 720x360 bytes; gravity, crust, iron, titanium, thorium, each 360x180;
then where ice could last: 720x160, rows of a quarter degree from 90 N to 70 N and from 70 S to 90 S.
heat.bin: ground temperature by local hour: 24 maps of 360x180. Bytes, 0: nothing measured. Scales: see src/moon.ts.
"""
import csv, gzip, json, re, sys, tarfile, warnings
from datetime import datetime, timedelta, timezone
from pathlib import Path
import numpy as np, pypdf

warnings.simplefilter('ignore'); RAD = np.pi / 180; ROOT = Path(__file__).resolve().parent.parent; DL = Path(sys.argv[1]).resolve(); OUT = ROOT / 'public' / 'moon'; OUT.mkdir(parents=True, exist_ok=True)
lat1 = 89.5 - np.arange(180); lon1 = -179.5 + np.arange(360); gen = {}
byte = lambda a: np.round(np.clip(a, 1, 255)).astype(np.uint8)
day = lambda d: (d - datetime(1970, 1, 1)).total_seconds() / 86400

def legendre(n, x):
    """Normalised Legendre functions (each harmonic squared sums to 4 pi), [degree, order]."""
    P = np.zeros((n + 1, n + 1)); s = np.sqrt(1 - x * x); P[0, 0] = 1
    for m in range(1, n + 1): P[m, m] = P[m - 1, m - 1] * s * np.sqrt((2 * m + 1) / (2 * m) * (2 if m == 1 else 1))
    for m in range(n): P[m + 1, m] = np.sqrt(2 * m + 3) * x * P[m, m]
    for l in range(2, n + 1):
        m = np.arange(l - 1); a = np.sqrt((4 * l * l - 1) / (l * l - m * m)); b = np.sqrt(((l - 1) ** 2 - m * m) / (4 * (l - 1) ** 2 - 1)); P[l, m] = a * (x * P[l - 1, m] - b * P[l - 2, m])
    return P
def coefficients(lines, n):
    C, S = np.zeros((n + 1, n + 1)), np.zeros((n + 1, n + 1))
    for line in lines:
        p = line.replace(',', ' ').split()
        if int(p[0]) > n: break
        C[int(p[0]), int(p[1])], S[int(p[0]), int(p[1])] = float(p[2]), float(p[3])
    return C, S

def magnetic(n=449):
    with gzip.open(DL / 'mag/t2015.gz', 'rt') as f: next(f); C, S = coefficients(f, n)
    l = np.arange(n + 1)[:, None]; k = np.sqrt(2 * l + 1); m = np.arange(n + 1); lon = (-179.75 + np.arange(720) / 2) * RAD; c, s = np.cos(np.outer(m, lon)), np.sin(np.outer(m, lon)); out = np.zeros((360, 720))
    for i in range(360):
        la = 89.75 - i / 2; x = np.cos((90 - la) * RAD); d = 1e-4; P = legendre(n, x) / k; dP = (legendre(n, np.cos((90 - la) * RAD + d)) - legendre(n, np.cos((90 - la) * RAD - d))) / k / (2 * d)
        r = ((l + 1) * P * C).sum(0) @ c + ((l + 1) * P * S).sum(0) @ s; t = -((dP * C).sum(0) @ c + (dP * S).sum(0) @ s); p = -(m * (P * S).sum(0) @ c - m * (P * C).sum(0) @ s) / np.sin((90 - la) * RAD)
        out[i] = np.sqrt(r * r + t * t + p * p) * 1e9
    y, x = np.unravel_index(out.argmax(), out.shape); print('magnetic nT: middle', np.median(out).round(2), '99%', np.percentile(out, 99).round(1), 'most', out.max().round(0), 'at', 89.75 - y / 2, -179.75 + x / 2, 'Reiner Gamma', out[162:168, 238:246].max().round(0)); return out
def gravity(n=180, R=1737.4):
    with open(DL / 'grav/head.tab') as f: h = [float(x) for x in next(f).split(',')[:2]]; C, S = coefficients(f, n)
    C[0, 0] = C[2, 0] = 0; C[1] = S[1] = 0; l = np.arange(n + 1)[:, None]; w = (l + 1) * (h[0] / R) ** l * h[1] / R ** 2 * 1e8; m = np.arange(n + 1); c, s = np.cos(np.outer(m, lon1 * RAD)), np.sin(np.outer(m, lon1 * RAD))
    g = np.array([(P * C * w).sum(0) @ c + (P * S * w).sum(0) @ s for P in (legendre(n, np.sin(a * RAD)) for a in lat1)]); print('gravity mGal', g.min().round(), g.max().round(), 'Imbrium', g[57, 162].round(), 'Orientale', g[109, 87].round()); return g
def crust():
    a = np.load(DL / 'crust/crust.npy').reshape(1803, 3605) / 1000; y = np.round((90 - lat1) / 180 * 1802).astype(int); x = np.round((lon1 % 360) / 360 * 3604).astype(int); k = a[y][:, x]
    w = np.cos(lat1 * RAD)[:, None]; near = abs(lon1) < 90; print('crust km', k.min(), k.max(), 'mean', (k * w).sum() / w.sum() / 360, 'near', (k[:, near] * w).sum() / w.sum() / 180, 'far', (k[:, ~near] * w).sum() / w.sum() / 180); return k
def elements():
    r = np.array([[float(x) for x in l.split()[:16]] for l in open(DL / 'elem/lpgrs_high1_elem_abundance_2deg.tab')]); out = []
    for col, k in ((12, 100), (11, 100), (14, 1)):  # iron oxide %, titanium oxide %, thorium parts per million
        a = np.full((180, 360), np.nan)
        for q in r: a[(lat1 >= q[1]) & (lat1 <= q[2]), :] = np.where((lon1 >= q[3] - .5) & (lon1 <= q[4] + .5), q[col] * k, a[(lat1 >= q[1]) & (lat1 <= q[2]), :])
        b = np.pad(a, ((1, 1), (0, 0)), 'edge'); b = (b[:-2] + 2 * b[1:-1] + b[2:]) / 4; a = (np.roll(b, 1, 1) + 2 * b + np.roll(b, -1, 1)) / 4  # evens out noise between squares
        print('element', col, 'missing', np.isnan(a).sum(), np.nanpercentile(a, [0, 1, 50, 99, 100]).round(2), 'Procellarum', a[75, 135].round(2), 'far highlands', a[80, 0].round(2)); out.append(a)
    return out
def ice():
    """Share of the ground (%) where ice within a meter of the surface would last a billion years, on 4 km squares around each pole."""
    out = []
    for pole, sign in (('north', 1), ('south', -1)):
        r = np.load(DL / f'ice/{pole}.npz')['r']; lon, la, avg, deep = r[:, 0] * RAD, abs(r[:, 1]), r[:, 3], r[:, 5]; d = (90 - la) * RAD * 1737.4
        N = 320; i, j = ((d * np.cos(lon) + 640) / 4).astype(int), ((d * np.sin(lon) + 640) / 4).astype(int); k = i * N + j; n = np.bincount(k, minlength=N * N); hit = np.bincount(k, (deep >= 0) & (deep <= 1), N * N)
        share = np.where(n > 0, hit / np.maximum(n, 1), np.nan).reshape(N, N)
        L = 90 - (np.arange(80) + .5) / 4; X, Y = np.meshgrid((-179.75 + np.arange(720) / 2) * RAD, (90 - L) * RAD * 1737.4); a = share[((Y * np.cos(X) + 640) / 4).astype(int), ((Y * np.sin(X) + 640) / 4).astype(int)]
        print('ice', pole, 'triangles', len(r), 'lat', la.min(), la.max(), 'share above 80:', ((deep >= 0) & (deep <= 1))[la > 80].mean().round(3), 'at the surface', (deep == 0)[la > 80].mean().round(3), 'coldest average', avg.min(), 'missing', np.isnan(a).mean().round(3)); gen[f'_{pole}'] = float(avg.min())
        out.append(a if sign > 0 else a[::-1])
    return np.concatenate(out)
def heat():
    T = np.full((360, 720, 96), np.nan, 'f4')
    for f in (DL / 'temp').glob('*.npz'): z = np.load(f); s = int((float(z['south']) + 90) * 2); T[s:s + 20] = z['t']
    T = T[::-1]; q = T.reshape(180, 2, 360, 2, 24, 4); H = np.nanmean(q, (1, 3, 5)); raw = np.isnan(H).mean()
    for _ in range(3):  # fill small gaps from the hours either side, then from neighbors
        a = np.nanmean(np.stack([np.roll(H, 1, 2), np.roll(H, -1, 2)]), 0); H = np.where(np.isnan(H), a, H)
    print('heat: gaps before', raw.round(4), 'after', np.isnan(H).mean().round(5), 'equator noon', np.nanmean(H[88:92, :, 12]).round(1), 'midnight', np.nanmean(H[88:92, :, 0]).round(1), 'before dawn', np.nanmean(H[88:92, :, 5]).round(1), 'range', np.nanmin(H), np.nanmax(H))
    curves = {}
    for la in (0, 30, 60, 85):
        i = [k for k in range(360) if abs(abs(89.75 - k / 2) - la) < 1]; c = np.nanmean(np.nanmean(T[i], 1), 0); curves[la] = [round(float(x) - 273.15) for x in c]
    gen['DAY_CURVES'] = curves; print({k: (min(v), max(v)) for k, v in curves.items()}); return H

def quakes():
    rows = lambda f: list(csv.DictReader(open(DL / f'quakes/{f}.csv', encoding='latin1'))); num = lambda x: float(x) if x.strip() else None
    gen['DEEP'] = [[num(r['Lat']), num(r['Long']), None if r['Assumed'] == 'Y' else num(r['Depth']), num(r['Lat_err']), num(r['Long_err'])] for r in rows('nakamura_2005_dm_locations') if num(r['Lat']) is not None and num(r['Long']) is not None]
    gen['SHALLOW'] = [[round(day(datetime(int(r['Year']), 1, 1) + timedelta(int(r['Day']) - 1, int(r['H']) * 3600 + int(r['M']) * 60)), 3), num(r['Lat']), num(r['Long']), num(r['Magnitude'])] for r in rows('nakamura_1979_sm_locations') if r['Lat'].strip() and r['Long'].strip()]
    months = {}
    for r in rows('levent.1008weber'):
        d = datetime(1900 + int(r['Y']), 1, 1) + timedelta(int(r['JD']) - 1); k = (d.year - 1969) * 12 + d.month - 7; t = r['T2'] or r['T1']; j = {'A': 0, 'M': 0, 'C': 1, 'H': 2}.get(t, 3); months.setdefault(k, [0, 0, 0, 0])[j] += 1
    gen['QUAKE_MONTHS'] = [months.get(k, [0, 0, 0, 0]) for k in range(max(months) + 1)]; print('deep nests', len(gen['DEEP']), 'shallow', len(gen['SHALLOW']), 'months', len(gen['QUAKE_MONTHS']), 'totals', np.sum(gen['QUAKE_MONTHS'], 0))
def flashes():
    text = '\n'.join(p.extract_text() for p in pypdf.PdfReader(DL / 'flash/nasa.pdf').pages); seen = {}; satellites = {int(m[1]) for m in re.finditer(r'^(\d+) .*Satellite', text, re.M)}
    for m in re.finditer(r'^(\d+)\s+(\d+-\w{3}-\d{4})\s+(\d\d:\d\d:\d\d)[\d.]*\s+(.+?)\s+([\d.]+)\s*([EW])\s+([\d.]+)\s*([NS])\b', text, re.M):
        n, d, t, kind, lo, ew, la, ns = m.groups()
        if int(n) not in satellites: seen.setdefault(int(n), [round(day(datetime.strptime(f'{d} {t}', '%d-%b-%Y %H:%M:%S')), 4), float(la) * (1 if ns == 'N' else -1), float(lo) * (1 if ew == 'E' else -1), kind.strip()])
    lost = sorted(set(range(1, 444)) - set(seen)); print('flashes', len(seen), 'without a place in the list, or a satellite', len(lost)); kinds = sorted({v[3] for v in seen.values()}); print(kinds)
    gen['FLASHES'] = sorted(seen.values())
def craters():
    gen['NEW_CRATERS'] = sorted([[round(float(r['latitude']), 3), round((float(r['longitude']) + 180) % 360 - 180, 3), round(float(r['diameter_m'])), r['formationDateMin'], r['formationDateMax']] for r in csv.DictReader(open(DL / 'craters/new.csv'))], key=lambda r: r[4]); print('new craters', len(gen['NEW_CRATERS']), gen['NEW_CRATERS'][-1])
def air():
    """Helium, neon and argon between 40 and 80 km up, within 23 degrees of the equator, by hour of the day (atoms per cubic cm)."""
    t = tarfile.open(DL / 'air/nms.tgz'); vals = {g: [] for g in ('he', 'ne', 'ar')}
    for m in t:
        k = re.search(r'nms_(he|ne|ar)_.*\.csv$', m.name)
        if k:
            for l in t.extractfile(m).read().decode().splitlines()[1:]:
                p = l.split(','); vals[k[1]].append((float(p[9]), float(p[12]), float(p[13]), float(p[14])))
    out = {}
    for g, v in vals.items():
        v = np.array(v); q = v[(v[:, 0] >= 40) & (v[:, 0] <= 80) & np.isfinite(v[:, 2]) & (v[:, 2] >= 0)]; h = np.floor(q[:, 1]).astype(int) % 24; out[g] = [round(float(np.mean(q[h == k, 2]))) if (h == k).sum() >= 200 else None for k in range(24)]; print(g, len(v), 'used', len(q), out[g], 'readings per hour from', np.bincount(h, minlength=24).min())
    gen['AIR'] = out

quakes(); flashes(); craters(); air(); H = heat()
fe, ti, th = elements(); B, G, K, I = magnetic(), gravity(), crust(), ice()
(OUT / 'maps.bin').write_bytes(byte(np.sqrt(B / 400) * 254 + 1).tobytes() + byte((G + 500) / 5 + 1).tobytes() + byte(K * 3 + 1).tobytes() + byte(fe * 8 + 1).tobytes() + byte(ti * 20 + 1).tobytes() + byte(th * 20 + 1).tobytes() + np.where(np.isnan(I), 0, byte(np.nan_to_num(I) * 200 + 1)).astype(np.uint8).tobytes())
(OUT / 'heat.bin').write_bytes(np.where(np.isnan(H), 0, byte(np.nan_to_num(H) / 1.6)).astype(np.uint8).transpose(2, 0, 1).tobytes())
gen['COLDEST'] = round(min(gen.pop('_north'), gen.pop('_south')) - 273.15)
notes = {'DEEP': ('(number | null)[][]', 'Places where deep moonquakes repeat: latitude, longitude, km deep (null: assumed), uncertainty of latitude and longitude in degrees'), 'SHALLOW': ('[number, number, number, number | null][]', 'Shallow moonquakes: days since 1970, latitude, longitude, magnitude'), 'QUAKE_MONTHS': ('number[][]', 'Events felt each month from July 1969: deep moonquakes, impacts, shallow moonquakes, not sorted'),
         'FLASHES': ('(number | string)[][]', 'Impact flashes: days since 1970, latitude, longitude, meteor shower'), 'NEW_CRATERS': ('(number | string)[][]', 'Craters that formed while LRO watched: latitude, longitude, meters wide, last picture without it, first picture with it'),
         'AIR': ('Record<string, (number | null)[]>', 'Atoms per cubic cm 40 to 80 km up, by hour of the day'), 'DAY_CURVES': ('Record<string, number[]>', 'Average ground temperature (C) every quarter hour of the Moon day, by latitude north and south'), 'COLDEST': ('number', 'Coldest yearly average near the poles, C')}
f = ROOT / 'src/moon.gen.ts'; f.write_text('// Generated by scripts/gen-moon.py: do not edit. Sources are listed in scripts/fetch-moon.py.\n' + ''.join(f'/** {d}. */\nexport const {k}: {t} = {json.dumps(gen[k], separators=(",", ":"))};\n' for k, (t, d) in notes.items()), encoding='utf8', newline='\n')
print('ts', f.stat().st_size // 1024, 'KB, bins', [p.stat().st_size // 1024 for p in sorted(OUT.glob('*.bin'))])
