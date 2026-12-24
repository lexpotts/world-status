"""Builds src/mercury.gen.ts, public/mercury/maps.bin and public/mercury/heat.bin: what MESSENGER measured at Mercury, and a model of its temperature.

Run:  python scripts/fetch-mercury.py <folder>  first, then  python scripts/gen-mercury.py <folder>    (needs numpy, pyfive)
Sources: see fetch-mercury.py.

maps.bin, bytes from 180 W and north first: gravity, crust, magnesium, aluminum, sulfur, each 360x180; then where ice could last: 720x160, rows of a
quarter degree from 90 N to 70 N and from 70 S to 90 S (filled beyond 75). Byte 0: nothing measured.
heat.bin: smooth ground's temperature: 88 days (from the sun's closest pass over longitude 0) x 46 latitudes (0 to 90, by 2) x 180 longitudes (0 to 358 E, by 2).
The next 88 days are the same with east and west halves swapped, and the south is the same as the north. Scales: see src/mercury.ts.
"""
import csv, io, json, struct, sys, zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np, pyfive

RAD = np.pi / 180; ROOT = Path(__file__).resolve().parent.parent; DL = Path(sys.argv[1]).resolve(); OUT = ROOT / 'public' / 'mercury'; OUT.mkdir(parents=True, exist_ok=True)
lat1 = 89.5 - np.arange(180); lon1 = -179.5 + np.arange(360); gen = {}; R = 2439.4
byte = lambda a: np.round(np.clip(a, 1, 255)).astype(np.uint8)

def legendre(n, x):
    P = np.zeros((n + 1, n + 1)); s = np.sqrt(1 - x * x); P[0, 0] = 1
    for m in range(1, n + 1): P[m, m] = P[m - 1, m - 1] * s * np.sqrt((2 * m + 1) / (2 * m) * (2 if m == 1 else 1))
    for m in range(n): P[m + 1, m] = np.sqrt(2 * m + 3) * x * P[m, m]
    for l in range(2, n + 1):
        m = np.arange(l - 1); a = np.sqrt((4 * l * l - 1) / (l * l - m * m)); b = np.sqrt(((l - 1) ** 2 - m * m) / (4 * (l - 1) ** 2 - 1)); P[l, m] = a * (x * P[l - 1, m] - b * P[l - 2, m])
    return P
def gravity(n=50):
    """Up to degree 50: finer detail is noise in the south, where MESSENGER flew high."""
    with open(DL / 'grav.tab') as f:
        h = [float(x) for x in next(f).split(',')[:2]]; C, S = np.zeros((n + 1, n + 1)), np.zeros((n + 1, n + 1))
        for line in f:
            p = line.split(',')
            if int(p[0]) > n: break
            C[int(p[0]), int(p[1])], S[int(p[0]), int(p[1])] = float(p[2]), float(p[3])
    C[2, 0] = 0; l = np.arange(n + 1)[:, None]; w = (l + 1) * (h[0] / R) ** l * h[1] / R ** 2 * 1e8; m = np.arange(n + 1); c, s = np.cos(np.outer(m, lon1 * RAD)), np.sin(np.outer(m, lon1 * RAD))
    g = np.array([(P * C * w).sum(0) @ c + (P * S * w).sum(0) @ s for P in (legendre(n, np.sin(a * RAD)) for a in lat1)]); print('gravity mGal', g.min().round(), g.max().round(), 'Caloris', g[59, 342].round(), 'average pull m/s2', h[1] / R ** 2 * 1e3); return g
def crust():
    f = pyfive.File(DL / 'crust.nc'); la, lo, a = (np.array(f[k][...]) for k in ('lat', 'lon', 'data')); k = a[[abs(la - y).argmin() for y in lat1]][:, [abs(lo - x % 360).argmin() for x in lon1]]
    w = np.cos(lat1 * RAD)[:, None]; print('crust km', k.min(), k.max(), 'mean', (k * w).sum() / w.sum() / 360, 'Caloris', k[59, 342]); return k
def elements():
    out = []
    for e, top in (('mg', .782055), ('al', .352960), ('s_', .147)):
        a = np.fromfile(DL / f'xrs_{e}.img', 'u1').reshape(720, 1440).astype(float); a[a == 0] = np.nan
        q = a.reshape(180, 4, 360, 4); n = np.isfinite(q).sum((1, 3)); b = np.where(n >= 8, np.nansum(q, (1, 3)) / np.maximum(n, 1), np.nan) * (top / 255)
        print('element', e, 'missing', np.isnan(b).mean().round(3), np.nanpercentile(b, [0, 1, 50, 99, 100]).round(3)); out.append(b)
    return out

def ice():
    """Share of the ground (%) whose average stays below 110 K, where ice under a little soil lasts for billions of years."""
    z = zipfile.ZipFile(DL / 'south.zip'); base = 'BepiColombo_south_pole_prediction/results/'; cr = list(csv.DictReader(io.StringIO(z.read(base + 'polar_craters.csv').decode()))); out = []; low = 999
    for name, sign in (('thermal_N500', 1), ('thermal_S500_filled', -1)):
        q = np.load(io.BytesIO(z.read(base + name + '.npz'))); T, M, x0, y0, dx = q['Tmax'], q['Tmean_rad'], float(q['x0']), float(q['y0']), float(q['dx']); ny, nx = T.shape
        i, j = np.mgrid[:ny, :nx]; x, y = (x0 + j * dx) / 1000, (y0 - i * dx) / 1000; la = 90 - 2 * np.arctan(np.hypot(x, y) / (2 * R)) / RAD; lo = np.arctan2(x, -sign * y) / RAD % 360; cold = M < 110
        near = lambda turn, flip: np.mean([cold[(abs(la - abs(float(c['lat']))) < .3) & (np.cos((lo * flip + turn - float(c['lon_east'])) * RAD) > 1 - (.3 * RAD / np.cos(float(c['lat']) * RAD)) ** 2 / 2)].mean() for c in cr if float(c['lat']) * sign > 78 and abs(float(c['lat'])) < 88])
        print('ice', name, 'cold inside named craters, as read here:', near(0, 1).round(3), 'turned or mirrored:', [round(float(near(t, f)), 3) for t, f in ((90, 1), (180, 1), (270, 1), (0, -1), (180, -1))], 'km2 under 110 K on average', cold.sum() * .25, 'never above 110 K', (T < 110).sum() * .25)
        ok = la > 75.25  # the northern map's edge
        k = np.floor((90 - la[ok]) * 4).astype(int) * 720 + np.floor(((lo[ok] + 180) % 360) * 2).astype(int); n = np.bincount(k, minlength=80 * 720); hit = np.bincount(k, cold[ok], 80 * 720)
        a = np.where(n > 0, hit / np.maximum(n, 1), np.nan).reshape(80, 720)
        for r in range(59):  # cells near the pole are narrower than a pixel: take the nearest pixel
            for c in np.flatnonzero(np.isnan(a[r])):
                d, t = 2 * R * np.tan((r + .5) / 8 * RAD), (c / 2 - 179.75) * RAD; a[r, c] = cold[int(round((y0 / 1000 + sign * d * np.cos(t)) / dx * 1000)), int(round((d * np.sin(t) - x0 / 1000) / dx * 1000))]
        low = min(low, float(np.nanmin(T))); out.append(a if sign > 0 else a[::-1])
    return np.concatenate(out), low

# ---------------------------------------------------------------- the ground's temperature
def warm(lat, lon, day, orbit, spins, ecc, au, albedo, steps, cycles=9):
    """Temperature (K) of smooth ground over one solar day (days x sites), with the soil Diviner found on the Moon (Hayne et al. 2017; low sun as in
    Vasavada et al. 2012, which fits the Moon better at 60 and 85 degrees): heat flows down and back up."""
    M = 2 * np.pi * np.arange(steps) / steps * day / orbit; E = M.copy()
    for _ in range(50): E -= (E - ecc * np.sin(E) - M) / (1 - ecc * np.cos(E))
    nu = 2 * np.arctan2(np.sqrt(1 + ecc) * np.sin(E / 2), np.sqrt(1 - ecc) * np.cos(E / 2)); r = au * (1 - ecc * np.cos(E)); sun = nu - spins * M
    d = np.linspace(-.95, .95, 11); weight = np.sqrt(1 - d * d); weight /= weight.sum(); disk = np.arcsin(.0046505 / r)
    def light(k):
        up = np.arcsin(np.clip(np.cos(lat * RAD) * np.cos(lon * RAD - sun[k]), -1, 1)); s = np.clip(np.sin(up[:, None] + d * disk[k]), 0, None) @ weight; z = np.degrees(np.arccos(np.clip(np.sin(up), 0, 1)))
        return 1361 / r[k] ** 2 * s * (1 - np.clip(albedo + .045 * (z / 45) ** 3 + .14 * (z / 90) ** 8, 0, 1))
    F = np.array([light(k) for k in range(steps)]); dt = day * 86400 / steps
    dz = .004 * 1.17 ** np.arange(26); z = np.concatenate([[0], np.cumsum(dz)]); rho = 1800 - 700 * np.exp(-z / .07); kc = 3.4e-3 - (3.4e-3 - 7.4e-4) * (1800 - rho) / 700; eps, sig = .95, 5.670374e-8
    heat = lambda T: np.maximum(-3.6125 + 2.7431 * T + 2.3616e-3 * T ** 2 - 1.2340e-5 * T ** 3 + 8.9093e-9 * T ** 4, 20)
    width = np.concatenate([[dz[0] / 2], (dz[1:] + dz[:-1]) / 2, [dz[-1] / 2]]); T = np.repeat(((F.mean(0) / eps / sig) ** .25)[:, None], len(z), 1) * .95; keep = np.zeros((steps, len(lat)), 'f4')
    for cycle in range(cycles):
        net = np.zeros(len(lat))
        for k in range(steps):
            cond = kc * (1 + 2.7 * (T / 350) ** 3); g = (cond[:, 1:] + cond[:, :-1]) / 2 / dz; cap = rho * heat(T) * width / dt; hot = 4 * eps * sig * T[:, 0] ** 3
            a = np.zeros_like(T); c = np.zeros_like(T); a[:, 1:] = -g; c[:, :-1] = -g; b = cap - a - c; rhs = cap * T; b[:, 0] += hot; rhs[:, 0] += F[k] + 3 * eps * sig * T[:, 0] ** 4
            for i in range(1, T.shape[1]): w = a[:, i] / b[:, i - 1]; b[:, i] = b[:, i] - w * c[:, i - 1]; rhs[:, i] = rhs[:, i] - w * rhs[:, i - 1]
            T[:, -1] = rhs[:, -1] / b[:, -1]
            for i in range(T.shape[1] - 2, -1, -1): T[:, i] = (rhs[:, i] - c[:, i] * T[:, i + 1]) / b[:, i]
            net += F[k] - eps * sig * T[:, 0] ** 4; keep[k] = T[:, 0]
        net /= steps
        if cycle < cycles - 2: T += np.clip(net / (4 * eps * sig * np.maximum(T[:, -1], 60) ** 3), -40, 40)[:, None] * np.clip(z / .15, 0, 1)
    return keep, abs(net).max()
def moon_check():
    """The same model run for the Moon, against what Diviner measured there (src/moon.gen.ts)."""
    text = (ROOT / 'src/moon.gen.ts').read_text(encoding='utf8'); real = json.loads(text.split('DAY_CURVES: Record<string, number[]> = ')[1].split(';')[0]); worst = 0
    T, off = warm(np.array([0., 30, 60, 85]), np.zeros(4), 29.5306, 365.25, 365.25 / 29.5306 + 1, 0, 1, .12, 2 * 709)
    for s, la in enumerate((0, 30, 60, 85)):
        r = np.array(real[str(la)]); m = np.array([T[int(((h + .5) / 96 * 24 - 12) % 24 / 24 * len(T)), s] for h in range(96)]) - 273.15; d = m - r; worst = max(worst, abs(d[[8, 48, 88]]).max())
        print(f'moon check {la} deg: noon model {m[48]:.0f} measured {r[48]}, midnight {m[0]:.0f} / {r[0]}, before dawn {m[20]:.0f} / {r[20]}; typical difference {np.median(abs(d)):.1f} C')
    print('largest difference at noon and at night', worst.round(1), 'C, left over W/m2', off.round(3))
def heat_part(lats):
    la, lo = np.meshgrid(lats, np.arange(0, 180, 2.), indexing='ij'); T, off = warm(la.ravel(), lo.ravel(), 175.938, 87.969, 1.5, .20563, .387098, .07, 176 * 8); return T[::8].reshape(176, len(lats), 90), off
def heat(parts):
    T = np.concatenate([p[0] for p in parts], 1); off = max(p[1] for p in parts); H = np.concatenate([T, np.roll(T, 88, 0)], 2); print('heat: left over W/m2', off.round(2), 'hot pole', H[:, 0, 0].max(), 'warm pole', H[:, 0, 45].max(), 'coldest at the equator', H[:, 0].min(), 'pole', H[:, 45].min(), H[:, 45].max())
    curves = {k: [round(float(x) - 273.15) for x in H[:, i, j]] for k, i, j in (('hot', 0, 0), ('mid', 0, 22), ('warm', 0, 45), ('sixty', 30, 0), ('polar', 42, 0))}; print({k: (min(v), max(v)) for k, v in curves.items()})
    assert abs(np.roll(H, 88, 0) - np.roll(H, 90, 2)).max() < .1; return H[:88], curves

def hollows():
    z = zipfile.ZipFile(DL / 'hollow.zip'); r = list(csv.DictReader(io.StringIO(z.read(next(n for n in z.namelist() if n.endswith('/inputs/hollows.csv'))).decode()))); cells = {}
    for h in r: k = (round(float(h['lat'])), round((float(h['lon']) + 180) % 360 - 180)); cells.setdefault(k, []).append(h)
    gen['HOLLOWS'] = sorted([[round(sum(float(h['lat']) for h in v) / len(v), 2), round(sum((float(h['lon']) + 180) % 360 - 180 for h in v) / len(v), 2), len(v)] for v in cells.values()]); print('hollows', len(r), 'groups', len(cells), 'largest', max(len(v) for v in cells.values()))
def vents():
    """Outlines of bright volcanic deposits, thinned out."""
    z = zipfile.ZipFile(DL / 'vents.zip'); out = []
    for n in sorted(z.namelist()):
        if not n.endswith('_deposit.shp'): continue
        b = z.read(n); parts, count = struct.unpack('<2i', b[144:152]); first = list(struct.unpack(f'<{parts}i', b[152:152 + 4 * parts])) + [count]; p = np.frombuffer(b, '<f8', count * 2, 152 + 4 * parts).reshape(-1, 2)
        ring = max((p[a:c] for a, c in zip(first, first[1:])), key=len); lo, la = (ring[:, 0].min() + ring[:, 0].max()) / 2, (ring[:, 1].min() + ring[:, 1].max()) / 2
        x, y = (ring[:, 0] - lo) * np.cos(ring[:, 1] * RAD), ring[:, 1]; km2 = abs(np.sum(x[:-1] * y[1:] - x[1:] * y[:-1])) / 2 * (R * RAD) ** 2; t = ring[::max(1, len(ring) // 36)]
        out.append([round(float(la), 2), round(float((lo + 180) % 360 - 180), 2), round(float(km2)), [[round(float((a + 180) % 360 - 180), 2), round(float(c), 2)] for a, c in np.vstack([t, t[:1]])]])
    gen['VENTS'] = sorted(out, key=lambda v: -v[2]); print('deposits', len(out), 'largest km2', [v[:3] for v in gen['VENTS'][:3]])
def sodium():
    """How bright sodium glows by place in the year: averages by 15 degrees of the orbit, as a share of the brightest."""
    out = {}; tops = []
    for k in ('06', '12', '18'):
        a = np.loadtxt(DL / f'na/Fig2_LT{k}_MASCS.txt', comments='#'); a = a[a[:, 2] > 0]; j = np.floor(a[:, 0] % 360 / 15).astype(int); out[k] = [float(np.median(a[j == q, 2])) if (j == q).sum() >= 2 else None for q in range(24)]; print('sodium', k, len(a), 'readings, bins', sum(v is not None for v in out[k]))
    top = max(v for c in out.values() for v in c if v); gen['SODIUM'] = {k: [None if v is None else round(100 * v / top) for v in c] for k, c in out.items()}; print(gen['SODIUM'])

def main():
    with ProcessPoolExecutor(6) as ex:
        check, hot, polar = ex.submit(moon_check), [ex.submit(heat_part, a) for a in np.array_split(np.arange(0, 91, 2.), 8)], ex.submit(ice)
        hollows(); vents(); sodium(); G, K = gravity(), crust(); mg, al, su = elements(); check.result(); I, coldest = polar.result(); H, gen['DAY_CURVES'] = heat([h.result() for h in hot])
    fill = lambda a, s: np.where(np.isnan(a), 0, byte(np.nan_to_num(a) * s + 1)).astype(np.uint8).tobytes()
    (OUT / 'maps.bin').write_bytes(byte((G + 300) / 2.4 + 1).tobytes() + byte(K * 4 + 1).tobytes() + fill(mg, 300) + fill(al, 700) + fill(su, 1200) + fill(I, 200))
    (OUT / 'heat.bin').write_bytes(byte(H / 2.9).tobytes())
    gen['COLDEST'] = round(coldest - 273.15)
    notes = {'HOLLOWS': ('[number, number, number][]', 'Hollows, gathered by square degree: latitude, longitude, how many'), 'VENTS': ('[number, number, number, [number, number][]][]', 'Bright volcanic deposits: latitude, longitude, square km, outline (longitude, latitude)'),
             'SODIUM': ('Record<string, (number | null)[]>', 'Sodium over sunrise (06), noon (12) and sunset (18) by 15 degrees of the orbit from closest to the sun, percent of the brightest'),
             'DAY_CURVES': ('Record<string, number[]>', 'Modeled ground temperature (C) for each Earth day of a Mercury day, from the sun\'s closest pass over longitude 0'), 'COLDEST': ('number', 'The lowest yearly high of any crater floor near the poles, C')}
    f = ROOT / 'src/mercury.gen.ts'; f.write_text('// Generated by scripts/gen-mercury.py: do not edit. Sources are listed in scripts/fetch-mercury.py.\n' + ''.join(f'/** {d}. */\nexport const {k}: {t} = {json.dumps(gen[k], separators=(",", ":"))};\n' for k, (t, d) in notes.items()), encoding='utf8', newline='\n')
    print('ts', f.stat().st_size // 1024, 'KB, bins', [p.stat().st_size // 1024 for p in sorted(OUT.glob('*.bin'))])
if __name__ == '__main__': main()
