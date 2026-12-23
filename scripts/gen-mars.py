"""Builds src/mars.gen.ts, public/mars/maps.bin and public/mars/weather.bin: what orbiters, landers and models know of Mars.

Run:  python scripts/fetch-mars.py <folder>  first, then  python scripts/gen-mars.py <folder>    (needs numpy, pyfive)

Sources
 - Magnetic field: Morschhauser et al. 2014, spherical harmonics to degree 110 from Mars Global Surveyor, Zenodo 3876495 (CC BY 4.0).
 - Water in the top meter of soil: FREND on the Trace Gas Orbiter, Malakhov et al. 2022, Zenodo 6282972 (CC BY 4.0).
 - Crust thickness: Broquet et al. 2025, Zenodo 16751835 (CC BY 4.0).
 - Ground temperature, air pressure, dry-ice frost and dust: OpenMARS (CC BY 4.0), see fetch-mars.py.
 - Air on the way down: Viking 1 and 2, Pathfinder, Phoenix and Curiosity, NASA PDS Atmospheres node.
Quakes are typed into src/mars.ts from the papers' tables.

maps.bin: field, water, crust, each 360x180 bytes from 180 W, north first.   weather.bin: see LAYOUT in the generated file.
"""
import gzip, json, sys, urllib.request
from pathlib import Path
import numpy as np, pyfive

ROOT = Path(__file__).resolve().parent.parent
DL = Path(sys.argv[1]).resolve()
OUT = ROOT / 'public/mars'; OUT.mkdir(parents=True, exist_ok=True)
def get(name, url):
    p = DL / name
    if not p.exists():
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'data-fetch'}), timeout=120) as r: p.write_bytes(r.read())
    return p.read_bytes()
Z = 'https://zenodo.org/api/records'
RAD, RM = np.pi / 180, 3393.5
gen = {}

# ---------------------------------------------------------------- magnetic field
rows = [l.split() for l in gzip.decompress(get('morsch.gz', f'{Z}/3876495/files/Morschhauser2014.txt.gz/content')).decode().split('\n') if l and not l.lstrip().startswith(('#', 'd'))]
N = 110; G = np.zeros((N + 1, N + 1)); H = np.zeros((N + 1, N + 1))
for l, m, v in rows:
    l, m = int(l), int(m)
    (G if m >= 0 else H)[l, abs(m)] = float(v)
def field(lon, lat, r):
    """East, north, up in nT at arrays of points (degrees, km from the center). Schmidt semi-normalized."""
    ph, th = lon * RAD, (90 - lat) * RAD; ct, st = np.cos(th), np.maximum(np.sin(th), 1e-6); q = RM / r
    be = np.zeros_like(ct); bn = np.zeros_like(ct); bu = np.zeros_like(ct)
    pmm = np.ones_like(ct); dmm = np.zeros_like(ct)
    for m in range(N + 1):
        if m: k = 1.0 if m == 1 else np.sqrt((2 * m - 1) / (2 * m)); pmm, dmm = k * st * pmm, k * (st * dmm + ct * pmm)
        c, s = np.cos(m * ph), np.sin(m * ph); p1, d1, p2, d2 = pmm, dmm, 0 * ct, 0 * ct
        for n in range(m, N + 1):
            if n > m:
                a, b = (2 * n - 1) / np.sqrt(n * n - m * m), np.sqrt(((n - 1) ** 2 - m * m) / (n * n - m * m)) if n > m + 1 else 0
                p0 = a * ct * p1 - b * p2; d0 = a * (ct * d1 - st * p1) - b * d2
                p2, d2, p1, d1 = p1, d1, p0, d0
            if n == 0: continue
            f = q ** (n + 2); w = G[n, m] * c + H[n, m] * s
            bu += (n + 1) * f * w * p1; bn += f * w * d1  # -dV/dtheta is south, so north is +
            if m: be += f * m * (G[n, m] * s - H[n, m] * c) * p1 / st
    return be, bn, bu
lon, lat = np.meshgrid(np.arange(-179.5, 180), np.arange(89.5, -90, -1))
B = np.sqrt(sum(b * b for b in field(lon.ravel(), lat.ravel(), np.full(lon.size, 3389.5)))).reshape(lon.shape)
FMAX = 16000
print('field at the ground, nT: median %.0f, 99%% %.0f, most %.0f; at InSight %.0f' % (np.median(B), np.percentile(B, 99), B.max(), B[int(90 - 4.5), int(135.6 + 180)]))
maps = [np.round(255 * np.sqrt(np.minimum(B, FMAX) / FMAX)).astype(np.uint8)]

# Loops of field: start above the strongest patches, 150 km up, and follow the field down both ways.
br = field(lon.ravel(), lat.ravel(), np.full(lon.size, 3389.5 + 150))[2].reshape(lon.shape)
order = np.argsort(-np.abs(br).ravel()); seeds = []
unit = np.stack([np.cos(lat * RAD) * np.cos(lon * RAD), np.cos(lat * RAD) * np.sin(lon * RAD), np.sin(lat * RAD)], -1).reshape(-1, 3)
for i in order:
    if abs(br.ravel()[i]) < 25 or len(seeds) >= 420: break
    if all(unit[i] @ unit[j] < np.cos(4.5 * RAD) for j in seeds): seeds.append(i)
def follow(p, sign, step=20.0, most=400):
    p = p.copy(); path = [p.copy()]; alive = np.ones(len(p), bool)
    def way(p):
        r = np.linalg.norm(p, axis=1); la, lo = np.arcsin(p[:, 2] / r) / RAD, np.arctan2(p[:, 1], p[:, 0]) / RAD
        e, n, u = field(lo, la, r); sl, cl, so, co = np.sin(la * RAD), np.cos(la * RAD), np.sin(lo * RAD), np.cos(lo * RAD)
        v = np.stack([-so * e - sl * co * n + cl * co * u, co * e - sl * so * n + cl * so * u, cl * n + sl * u], 1)
        return sign * v / np.linalg.norm(v, axis=1, keepdims=True)
    for _ in range(most):
        i = np.flatnonzero(alive)
        if not len(i): break
        mid = p[i] + way(p[i]) * step / 2; p[i] += way(mid) * step
        path.append(np.where(alive[:, None], p, np.nan)); r = np.linalg.norm(p, axis=1)
        alive &= (r > 3389.5) & (r < 3389.5 + 2500)
    return np.stack(path), np.linalg.norm(p, axis=1)
start = unit[seeds] * (3389.5 + 150)
fw, bw = follow(start, 1), follow(start, -1)
loops = []; ends = []
for k in range(len(seeds)):
    if fw[1][k] > 3389.5 or bw[1][k] > 3389.5: continue  # opens to space
    p = np.concatenate([bw[0][::-1, k], fw[0][1:, k]]); p = p[~np.isnan(p[:, 0])]; r = np.linalg.norm(p, axis=1); top = r.max() - 3389.5
    if top < 160: continue
    u = p / r[:, None]; a, b = u[0], u[-1]
    if any((a @ c > .9995 and b @ d > .9995) or (a @ d > .9995 and b @ c > .9995) for c, d in ends): continue
    ends.append((a, b)); pick = np.unique(np.linspace(0, len(p) - 1, min(len(p), 18)).round().astype(int))
    loops.append([[round(float(np.arctan2(u[i, 1], u[i, 0]) / RAD), 1), round(float(np.arcsin(u[i, 2]) / RAD), 1), max(0, round(float(r[i] - 3389.5)))] for i in pick])
gen['LOOPS'] = loops
tops = [max(q[2] for q in l) for l in loops]; print(len(loops), 'loops, tops', np.percentile(tops, [0, 25, 50, 75, 100]).round())

# ---------------------------------------------------------------- water in the ground; crust
w = np.full((180, 360), 0, np.uint8)
for l in get('weh.txt', f'{Z}/6282972/files/WEHMaps.txt/content').decode().split('\n')[1:]:
    c = l.split()
    if len(c) == 5 and float(c[3]) >= 0: w[int(89.5 - float(c[1])), int(float(c[0]) + 179.5)] = 1 + min(254, round(float(c[3]) * 5))
print('water %', (w[w > 0].min() - 1) / 5, (w.max() - 1) / 5, 'cells', (w > 0).sum()); maps.append(w)
get('crust.nc', f'{Z}/16751835/files/Mars_CrustThickness_c60_rhoc2900.nc/content')
h = pyfive.File(str(DL / 'crust.nc')); cl, co, cd = h['lat'][:], h['lon'][:], np.array(h['data'][:])
c = cd[np.abs(cl[:, None] - np.arange(89.5, -90, -1)).argmin(0)][:, np.abs(co[:, None] - (np.arange(-179.5, 180) % 360)).argmin(0)]
print('crust km', c.min(), c.max(), 'Hellas', c[int(90 + 42), int(70 + 180)], 'Tharsis', c[90, int(-110 + 180)]); maps.append(np.clip(np.round(c * 2), 0, 255).astype(np.uint8))
(OUT / 'maps.bin').write_bytes(b''.join(m.tobytes() for m in maps))

# ---------------------------------------------------------------- weather
Zs = [np.load(p) for p in sorted((DL / 'openmars').glob('*.npz'))]
Zs.sort(key=lambda z: z['time'][0]); mla, mlo = Zs[0]['lat'], Zs[0]['lon']
flip = mla[0] < mla[-1]
north = lambda a: a[..., ::-1, :] if flip else a
la = np.sort(mla)[::-1]
S = 24
T = np.concatenate([z['tsurf'] for z in Zs if 'tsurf' in z]); P = np.concatenate([z['ps'] for z in Zs if 'tsurf' in z]); C = np.concatenate([z['co2ice'] for z in Zs if 'tsurf' in z])
tt = np.concatenate([z['time'].astype(float) for z in Zs if 'tsurf' in z]); ls = np.concatenate([z['Ls'] for z in Zs if 'tsurf' in z]); my = np.concatenate([z['MY'] for z in Zs if 'tsurf' in z])
ok = my == 32; T, P, C, tt, ls = north(T[ok]), north(P[ok]), north(C[ok]), tt[ok], ls[ok]
# The model's sun keeps an even clock (its equator warms fastest at the same clock time all year), so these hours are hours by the sun.
temp = np.zeros((S, 12, 36, 72)); press = np.zeros((S, 36, 72)); ice = np.zeros((S, 36, 72))
for s in range(S):
    x = s * 15.0; w = np.clip(1 - np.abs((ls - x + 180) % 360 - 180) / 15, 0, None)
    press[s] = np.tensordot(w / w.sum(), P, 1); ice[s] = np.tensordot(w / w.sum(), C, 1)
    six = np.round((tt * 12)).astype(int) % 12; by = np.stack([np.tensordot(w[six == q] / w[six == q].sum(), T[six == q], 1) for q in range(12)])  # at 12 clock times on the prime meridian
    for i in range(72):
        for hh in range(12):
            at = (hh * 2 - mlo[i] / 15) / 2 % 12; a = int(at); temp[s, hh, :, i] = by[a % 12, :, i] * (1 - at + a) + by[(a + 1) % 12, :, i] * (at - a)
print('temperature K', temp.min(), temp.max(), 'equator noon and dawn at Ls 0:', temp[0, 6, 17].mean(), temp[0, 3, 17].mean(), 'pressure', press.min(), press.max())
# Edge of the dry-ice frost around each pole: farthest latitude it reaches without a gap, for every longitude.
edge = np.zeros((S, 2, 72))
for s in range(S):
    for hemi in (0, 1):
        g = ice[s] if hemi == 0 else ice[s, ::-1]
        for i in range(72):
            col = g[:, i]; k = 0
            while k < 18 and col[k] > 3: k += 1
            edge[s, hemi, i] = 90 if k == 0 else (87.5 - 5 * (k - 1)) - (5 * (np.log(col[k - 1] / 3) / np.log(col[k - 1] / max(col[k], .01))) if k < 18 else 0)
print('frost edge by season, north:', edge[:, 0].mean(1).round(), 'south:', edge[:, 1].mean(1).round())
# Dust: every 5 Mars days since the Mars Climate Sounder began (MY 28, Ls 111, 24 Sep 2006), half the longitudes.
d = np.concatenate([north(z['dust']) for z in Zs]); dt = np.concatenate([z['time'][z['at']].astype(float) for z in Zs]); dl = np.concatenate([z['Ls'][z['at']] for z in Zs]); dm = np.concatenate([z['MY'][z['at']] for z in Zs])
k = (dm > 28) | ((dm == 28) & (dl >= 111)); d, dt, dl, dm = d[k], dt[k], dl[k], dm[k]
print('dust', d.shape, d.min(), d.max(), 'steps', np.unique(np.diff(dt).round(1), return_counts=True))
half = (d[..., ::2] + d[..., 1::2]) / 2
DMAX = 6
enc = lambda a: np.round(255 * np.sqrt(np.clip(a, 0, DMAX) / DMAX)).astype(np.uint8)
usual = np.zeros((S, 36, 36))
for s in range(S):
    w = np.clip(1 - np.abs((dl - s * 15 + 180) % 360 - 180) / 15, 0, None) * ((dm != 28) & (dm != 34)); usual[s] = np.tensordot(w / w.sum(), half, 1)
area = np.cos(la * RAD); mean = (half.mean(2) * area).sum(1) / area.sum()
gen['DUST_SOLS'] = [round(float(x), 1) for x in dt]; gen['DUST_MEAN'] = [round(float(x), 2) for x in mean]; gen['DUST_LS'] = [round(float(x)) for x in dl]
gen['DUST_USUAL'] = [round(float((u.mean(1) * area).sum() / area.sum()), 2) for u in usual]
parts = [('temp', np.clip(np.round((temp - 140) / .7), 0, 255)), ('press', np.clip(np.round(press / 5), 0, 255)), ('frost', np.round(edge * 2)), ('usual', enc(usual)), ('dust', enc(half))]
layout, at = {}, 0
for n, a in parts: layout[n] = at; at += a.size
(OUT / 'weather.bin').write_bytes(b''.join(a.astype(np.uint8).tobytes() for _, a in parts))
gen['LAYOUT'] = layout

# ---------------------------------------------------------------- on the way down
A = 'https://atmos.nmsu.edu/PDS/data'; V = 'https://atmos.nmsu.edu/data_and_services/atmospheres_data/MARS/viking/logs'
def num(text, cols, scale=1.0):  # height km, temperature K, pressure Pa, density
    out = []
    for l in text.split('\n'):
        c = l.replace(',', ' ').split()
        try: v = [float(c[i]) for i in cols]
        except (ValueError, IndexError): continue
        out.append([v[0], v[1], v[2] * scale, v[3]])
    return np.array(out)
def viking(text):
    out = []
    for l in text.split('\n')[1:]:
        if '*' in l: break  # below: guesses down to the ground, then the parachute readings in another layout
        c = l.split()
        try: c = [float(x) for x in c]
        except ValueError: continue
        if len(c) >= 6: out.append([c[2], c[5], c[4] * 100, c[3]])
    return np.array(out)
prof = {
    'viking1': viking(get('vl1.txt', f'{V}/VL1_entry_profile.txt').decode('latin1')), 'viking2': viking(get('vl2.txt', f'{V}/VL2_entry_profile.txt').decode('latin1')),
    'pathfinder': num(get('mpf.tab', f'{A}/mpam_0001/edl_ddr/edl_ddr.tab').decode(), (2, 7, 6, 5), 100),
    'phoenix': num(get('phx.tab', f'{A}/PDS4/PHX/ase_bundle/data/PHXCOMPACT.TAB').decode(), (2, 8, 6, 4)),
    'curiosity': num(get('msl.tab', f'{A}/PDS4/msledl_bundle/data/BU_PDS_EDLdata.tab').decode(), (2, 9, 7, 5)),
}
for k, a in prof.items():
    a = a[(a[:, 1:] > 0).all(1) & (a[:, 0] <= 120)]; out = []
    for z in range(int(np.floor(a[:, 0].max())), int(np.ceil(a[:, 0].min())) - 1, -2):
        near = a[np.abs(a[:, 0] - z) <= 1]
        if len(near): out.append([z, round(float(near[:, 1].mean())), float('%.2e' % np.exp(np.log(near[:, 2]).mean())), float('%.2e' % np.exp(np.log(near[:, 3]).mean()))])
    prof[k] = out; print(k, len(out), out[0], out[-1])
gen['PROFILES'] = prof

ts = "// Generated by scripts/gen-mars.py; don't edit by hand. Sources and layout are described there and in docs/NOTES.md.\n"
note = {'LOOPS': 'Magnetic loops: [longitude, latitude, km above the ground]', 'LAYOUT': 'Where each part of public/mars/weather.bin starts', 'PROFILES': '[km, K, Pa, kg/m3]',
        'DUST_SOLS': 'Mars days since 14 July 1998 (the start of Mars year 24) of each dust map', 'DUST_MEAN': 'Dust over the whole planet, each map', 'DUST_LS': 'Season of each map', 'DUST_USUAL': 'The same in a year without a planet-wide storm, every 15 degrees of season'}
types = {'LOOPS': '[number, number, number][][]', 'PROFILES': 'Record<string, [number, number, number, number][]>', 'LAYOUT': 'Record<string, number>'}
for k, v in gen.items(): ts += f"/** {note[k]}. */\nexport const {k}: {types.get(k, 'number[]')} = {json.dumps(v, separators=(',', ':'))};\n"
(ROOT / 'src/mars.gen.ts').write_text(ts, encoding='utf8', newline='\n')
print('ts', len(ts) // 1000, 'KB; weather', at // 1000, 'KB')
