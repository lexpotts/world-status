"""Builds public/{saturn,uranus,neptune}/*.jpg and src/outer.gen.ts: dated Hubble cloud maps, magnetic
field coefficients, winds, temperatures by latitude and depth, upper-atmosphere temperatures and Saturn's rings.

Run:  python -I scripts/gen-outer.py <folder for downloads>    (needs Pillow and numpy)
Add a line to OPAL when Hubble publishes a new year.

Everything comes out like Jupiter's (scripts/gen-jupiter.py): left edge 180 W, east to the right,
planetocentric latitude, IAU north up, longitudes as JPL Horizons gives them. What the sources do instead
(checked in docs/NOTES.md, "Saturn, Uranus and Neptune"):
 - Hubble's maps start at 0 E and use planetographic latitude, on all three planets.
 - Uranus's field models have +z along the spin, which is IAU *south*, and their own zero longitude.
 - Neptune's field models have their own zero longitude too.
 - Voyager's infrared files call the pole Uranus spins around counterclockwise north, which is IAU *south*.
"""
import base64, json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DL = Path(sys.argv[1]).resolve(); DL.mkdir(parents=True, exist_ok=True)
RADII = {'saturn': (60268.0, 54364.0), 'uranus': (25559.0, 24973.0), 'neptune': (24764.0, 24341.0)}  # equatorial, polar, km

S, B8, B7, R7 = 'f395n-f502n-f631n', 'f467m-f547m-f658n', 'f467m-f547m-f657n', 'f657n-f547m-f467m'
# (cycle, rotation, filters, start of the first exposure). One rotation per visit: the one with the fewest gaps.
OPAL = {
    'saturn': [(25, '2018a', S, '2018-06-06'), (26, '2019a', S, '2019-06-19'), (27, '2020a', S, '2020-07-04'), (28, '2021b', S, '2021-09-12'),
               (29, '2022a', S, '2022-09-21'), (30, '2023a', S, '2023-10-22'), (31, '2024a', S, '2024-08-22'), (32, '2025a', S, '2025-08-29'), (33, '2026a', S, '2026-09-14')],
    'uranus': [(22, '2014a', B8, '2014-11-08'), (23, '2015b', B7, '2015-09-13'), (24, '2016b', B7, '2016-09-30'), (25, '2017a', B7, '2017-10-25'),
               (26, '2018b', B7, '2018-11-17'), (27, '2019b', B7, '2019-11-19'), (28, '2020a', B7, '2020-10-08'), (29, '2021b', B7, '2021-12-08'),
               (30, '2022a', B7, '2022-11-09'), (31, '2023a', B7, '2023-09-17'), (32, '2024a', R7, '2024-11-09'), (33, '2025a', R7, '2025-10-23')],
    'neptune': [(22, '2015a', B7, '2015-09-18'), (23, '2016b', B7, '2016-10-03'), (24, '2017b', B7, '2017-10-06'), (25, '2018c', B7, '2018-11-05'),
                (26, '2019b', B7, '2019-09-29'), (27, '2020a', B7, '2020-08-19'), (28, '2021b', B7, '2021-09-07'), (29, '2022b', B7, '2022-09-19'),
                (30, '2023b', B7, '2023-09-23'), (31, '2025a', B7, '2025-06-28'), (32, '2025b', B7, '2025-08-24'), (33, '2026b', B7, '2026-09-01')],
}
# Neptune's dark spots, read off the maps (east longitude, planetographic latitude).
DARK = {'2018c': (260.5, 22), '2019b': (115, 18.5), '2020a': (46, 17), '2021b': (258, 14)}
COEF = 'https://raw.githubusercontent.com/mattkjames7/libinternalfield/HEAD/data/coeffs/'
WINDS = 'https://zenodo.org/api/records/18362806/files/ds01_2018-2025_F631N_F763M_HST_1Dcorr_winds.dat/content'
JWST = 'https://zenodo.org/api/records/17036023/files/results_lon_{}.fits/content'
RINGS = 'https://pds-rings.seti.org/holdings/volumes/VG_28xx/VG_2801/EASYDATA/KM050/PS1P01.TAB'
IRIS = 'https://pds-rings.seti.org/holdings/volumes/VG_20xx/VG_2001/'
RADIO = 'https://atmos.nmsu.edu/planetary_datasets/'


def get(name, url):
    p = DL / name
    if not p.exists():
        with urllib.request.urlopen(url, timeout=180) as r:
            data = r.read()
        p.write_bytes(data)
    return p


jobs = [('cassini11.dat', COEF + 'saturn/cassini11.dat'), ('gsfcq3full.dat', COEF + 'uranus/gsfcq3full.dat'), ('gsfco8full.dat', COEF + 'neptune/gsfco8full.dat'),
        ('winds.dat', WINDS), ('PS1P01.TAB', RINGS)]
jobs += [(f, IRIS + d + '/' + f) for d, f in [('SATURN', 'VG1_SAT.DAT'), ('SATURN', 'VG2_SAT.DAT'), ('URANUS', 'VG2_URA.DAT'), ('NEPTUNE', 'VG2_NEP.DAT')]]
jobs += [(f, RADIO + f) for f in ('saturntemppres.txt', 'uranustemppres.txt', 'neptunetempprestable.txt')]
jobs += [(f'results_lon_{l}.fits', JWST.format(l)) for l in range(5, 360, 10)]
jobs += [(f'{p}-{r}.tif', f'https://archive.stsci.edu/hlsps/opal/cycle{c}/{p}/hlsp_opal_hst_wfc3-uvis_{p}-{r}_{f}_v1_globalmap.tif') for p, l in OPAL.items() for c, r, f, _ in l]
with ThreadPoolExecutor(4) as ex:
    files = dict(zip([n for n, _ in jobs], ex.map(lambda j: get(*j), jobs)))

centric = lambda p, lat: np.degrees(np.arctan((RADII[p][1] / RADII[p][0]) ** 2 * np.tan(np.radians(lat))))
graphic = lambda p, lat: np.degrees(np.arctan((RADII[p][0] / RADII[p][1]) ** 2 * np.tan(np.radians(lat))))


# ---------------------------------------------------------------- cloud maps
def trim(p, a):
    """Blank the edge of the view. Colors were cut off at slightly different places there, leaving fringes."""
    if p == 'saturn':
        gone = Image.fromarray(((a.min(2) < 24) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9))
        return np.where((np.asarray(gone) > 0)[:, :, None], 0, a).astype(np.uint8)
    h, w, _ = a.shape
    lat = 90 - (np.arange(h) + .5) * 180 / h
    dark = -1 if p == 'uranus' else 1  # the pole turned away: south on Uranus, north on Neptune
    ref = np.median(a[(lat * dark < 0) & (lat * dark > -35)].reshape(-1, 3), axis=0)
    v = a / ref  # a fringe has lost one color; plain dimming toward the edge, and bright storms, are real
    bad = ((v.min(2) < .68 * np.minimum(v.max(2), 1.05)) | (v.max(2) < .3)) & ((lat * dark) > 5)[:, None]
    d = (lat * dark)[:, None]
    edge = np.where(bad, d, 99).min(0)                       # where each column first goes wrong...
    k = w // 60
    edge = np.min([np.roll(edge, s) for s in range(-k, k + 1)], axis=0) - 3.5  # ...and its neighbors
    return np.where((d > edge[None, :])[:, :, None], 0, a).astype(np.uint8)


def bake(p, r):
    im = np.asarray(Image.open(files[f'{p}-{r}.tif']).convert('RGB'))
    if im.shape[1] == 721:  # 0 and 360 are both there, and often half missing
        im = im[:, :720].copy(); im[:, [719, 0, 1]] = ((im[:, 2].astype(int) + im[:, 718]) // 2)[:, None]
    h, w = (900, 1800) if p == 'saturn' else (720, 1440)
    g = graphic(p, 90 - (np.arange(h) + .5) * 180 / h)
    if p == 'saturn':
        a = im[np.clip(((90 - g) * 5).astype(int), 0, 899)]
    else:  # samples sit on whole and half degrees, poles included: blend between them
        a = np.asarray(Image.fromarray(np.concatenate([im, im[:, :1]], 1)).resize((w + 2, im.shape[0]), Image.BILINEAR))[:, :w].astype(float)
        y = (90 - g) * 2; y0 = np.clip(y.astype(int), 0, 359); f = (y - y0)[:, None, None]
        a = (a[y0] * (1 - f) + a[y0 + 1] * f).astype(np.uint8)
    a = np.roll(trim(p, a), w // 2, axis=1)
    out = ROOT / 'public' / p; out.mkdir(parents=True, exist_ok=True)
    Image.fromarray(a).save(out / f'opal-{r}.jpg', quality=85, optimize=True, progressive=True)


maps = {}
for p, l in OPAL.items():
    maps[p] = []
    for _, r, _, date in l:
        bake(p, r)
        m = dict(id=f'opal-{r}', date=date)
        if p == 'neptune' and r in DARK:
            m['dark'] = [float((DARK[r][0] + 180) % 360 - 180), round(float(centric(p, DARK[r][1])), 1)]
        maps[p].append(m)


# ---------------------------------------------------------------- magnetic fields
def field(name, nmax, radius, req, flip=False, east=0.0):
    """Schmidt coefficients turned into the maps' frame. `flip`: turn the model upside down (lat -> -lat, lon -> -lon);
    then map longitude = model longitude + `east`. `radius`: the model's unit, km."""
    c = {}
    for l in files[name].read_text().splitlines():
        s = l.split()
        if len(s) == 4 and s[0] in 'gh' and int(s[1]) <= nmax: c[s[0], int(s[1]), int(s[2])] = float(s[3])
    out = []
    for n in range(1, nmax + 1):
        for m in range(n + 1):
            g, h = c.get(('g', n, m), 0.0), c.get(('h', n, m), 0.0)
            if flip: g, h = g * (-1) ** (n + m), -h * (-1) ** (n + m)
            a = np.radians(m * east)
            g, h = g * np.cos(a) - h * np.sin(a), g * np.sin(a) + h * np.cos(a)
            k = (radius / req) ** (n + 2)
            out.append(('g', n, m, round(float(g * k), 1)))
            if m: out.append(('h', n, m, round(float(h * k), 1)))
    return [x for x in out if x[3]]


# Zero longitudes measured by matching the models to Voyager 2's magnetometer along its Horizons path (docs/NOTES.md).
fields = {'saturn': field('cassini11.dat', 11, 60268, 60268), 'uranus': field('gsfcq3full.dat', 3, 25600, 25559, True, 226.0),
          'neptune': field('gsfco8full.dat', 3, 24765, 24764, False, -92.3)}

# ---------------------------------------------------------------- winds: [planetocentric latitude, m/s in the direction the planet spins]
rows = [[float(x) for x in l.split()[:2]] for l in files['winds.dat'].read_text().splitlines()[1:] if l.strip()]
la, u = np.array(sorted(rows)).T
saturn_wind = [(float(b), round(float(np.interp(graphic('saturn', b), la, u)), 0)) for b in np.arange(-90, 91, 1.0)
               if la[0] <= graphic('saturn', b) <= la[-1] and np.abs(la - graphic('saturn', b)).min() < 1]
# Uranus: Sromovsky et al. 2015, table 5, fit 1 (even Legendre terms, degrees of longitude per hour) and their equation 3.
C = [-1.245225, -3.582487, -0.118185, 0.848593, 0.315199, -0.188857, -0.263077, -0.026728, 0.104192, 0.059944]
def uranus_wind(b):
    g = np.radians(graphic('uranus', b)); a, c = RADII['uranus']
    leg = np.zeros(20); leg[::2] = C
    return -4.8481e-3 * a / np.sqrt(1 + (c / a) ** 2 * np.tan(g) ** 2) * np.polynomial.legendre.legval(np.sin(g), leg)
uranus = [(float(b), round(float(uranus_wind(b)), 0)) for b in np.arange(-46, 90, 1.0)]
# Neptune: Sromovsky et al. 1993 fit to Voyager 2's cloud tracking, coefficients as in Tollefson et al. 2018.
neptune = [(float(b), round(float(-398 + .188 * graphic('neptune', b) ** 2 - 1.2e-5 * graphic('neptune', b) ** 4), 0)) for b in np.arange(-70, 71, 1.0)]

# ---------------------------------------------------------------- Saturn: Cassini UVIS star occultations (Brown et al. 2020, supplementary table 1)
UVIS = '''2016-01-14 25.2 -19.4 470|2016-02-14 4.4 76.5 411|2016-02-14 1.5 50.7 361|2016-02-15 65.6 29.0 526|2016-04-03 0.5 23.1 371|2016-10-22 14.3 44.7 399
2016-12-04 -6.2 -54.5 401|2016-12-18 -6.0 -171.4 403|2017-01-09 -13.1 67.3 391|2017-03-28 -5.0 173.6 385|2017-06-24 -70.8 -111.5 478|2017-06-24 -82.1 -166.6 450
2017-07-01 -85.6 157.6 373|2017-07-01 31.8 -64.9 340|2017-07-02 42.6 159.1 478|2017-07-04 38.9 156.0 516|2017-07-07 -71.7 5.4 452|2017-07-07 -62.3 -85.0 510
2017-07-11 53.4 -91.3 547|2017-07-13 -34.2 -78.5 465|2017-07-14 73.7 -16.8 476|2017-07-14 -55.4 156.2 478|2017-07-14 -45.3 47.8 487|2017-07-14 68.9 151.6 499
2017-07-17 66.4 63.1 586|2017-07-20 -27.8 143.8 394|2017-07-21 85.7 -127.7 437|2017-07-21 75.3 63.6 454|2017-07-21 -79.8 107.2 439|2017-07-24 72.8 -92.4 455
2017-07-28 -60.7 -142.3 513|2017-07-29 61.4 121.6 523|2017-08-04 80.6 -74.0 457'''
uvis = [(float(b), float(c), int(d)) for _, b, c, d in (x.split() for x in re.split(r'[|\n]', UVIS))]
assert len(uvis) == 33


# ---------------------------------------------------------------- Uranus: JWST limb scans (Tiranti et al. 2026)
def images(b):
    o, out = 0, {}
    while o < len(b):
        cards = []
        while not any(c.startswith('END     ') for c in cards):
            blk = b[o:o + 2880].decode('latin1'); o += 2880; cards += [blk[i:i + 80] for i in range(0, 2880, 80)]
        h = {c[:8].strip(): c[10:].split('/')[0].strip().strip("'").strip() for c in cards if c[8:9] == '='}
        n = [int(h[f'NAXIS{i + 1}']) for i in range(int(h['NAXIS']))]
        size = abs(int(h['BITPIX'])) // 8 * int(np.prod(n)) if n else 0
        if len(n) == 1 and n[0] and h['BITPIX'] == '-64': out[h.get('EXTNAME')] = np.frombuffer(b[o:o + size], '>f8')
        o += -(-size // 2880) * 2880
    return out


acc = {}
for l in range(5, 360, 10):
    r = images(files[f'results_lon_{l}.fits'].read_bytes())
    for a, t, d in zip(r['ALTITUDES'], r['TEMPERATURE_PROFILES'], r['DENSITY_PROFILES']): acc.setdefault(int(a), []).append((t, d))
prof = {a: np.array(v) for a, v in acc.items() if a <= 5100}
top = max(np.median(v[:, 1]) for v in prof.values())
jwst = [(a, *[round(float(x)) for x in np.percentile(prof[a][:, 0], [50, 10, 90])], round(float(np.median(prof[a][:, 1]) / top), 2)) for a in sorted(prof)]

# ---------------------------------------------------------------- temperature by latitude: Voyager's infrared spectrometer (IRIS)
def vax(b):
    """VAX F_floating numbers."""
    w = np.frombuffer(b, '<u2').reshape(-1, 2).astype(np.uint32); u = (w[:, 0] << 16) | w[:, 1]; e = ((u >> 23) & 255).astype(int)
    return np.where(e == 0, 0, np.where(u >> 31, -1., 1.) * ((u & 0x7fffff) / 2 ** 24 + .5) * np.ldexp(1., e - 128))


NU = 150.175 + (801.63 - 150.175) / 302 * np.arange(303)  # wavenumbers, 1/cm
BAND = (NU >= 300) & (NU <= 400)  # 25-33 microns: reads the air near 0.1-0.2 bar, and barely changes with the angle it is seen at
KELVIN = np.linspace(30, 150, 2401)
GLOW = [np.mean(1.191043e-12 * NU[BAND] ** 3 / np.expm1(1.438777 * NU[BAND] / k)) for k in KELVIN]  # radiance of a black body in that band


def by_latitude(p, names, record, width, sign=1):
    """[planetocentric latitude, K, uncertainty K] in bands `width` degrees wide: the middle radiance of the spectra in each."""
    a = np.concatenate([np.frombuffer(files[n].read_bytes(), np.uint8).reshape(-1, record) for n in names])
    F = lambda b: vax(a[:, b - 1:b + 3].tobytes()); I = lambda b: np.frombuffer(a[:, b - 1:b + 3].tobytes(), '<i4')
    glow = vax(a[:, 364:364 + 1212].tobytes()).reshape(-1, 303)[:, BAND].mean(1)
    lat, corners = F(25), np.stack([F(b) for b in (185, 193, 201, 209, 217, 225, 233, 241)], 1)
    # The planet itself, spectrum not rejected, the whole field of view on the disk and not too wide, seen from above rather than at the edge.
    good = (I(13) == 0) & (I(329) == 0) & (np.abs(lat) <= 90) & (np.abs(corners) <= 90).all(1) & (np.abs(corners - lat[:, None]).max(1) < 12) & (F(33) >= 0) & (F(33) < 60)
    c = sign * centric(p, np.clip(lat, -89.9, 89.9)); out = []
    for mid in np.arange(-90 + width / 2, 90, width):
        x = glow[good & (np.abs(c - mid) < width / 2)]
        if len(x) < 10: continue
        m = np.median(x); err = 1.2533 * 1.4826 * np.median(np.abs(x - m)) / len(x) ** .5
        k, hi = np.interp([m, m + err], GLOW, KELVIN)
        if hi - k < .6: out.append((float(mid), round(float(k), 1), round(float(hi - k), 1), len(x)))
    return out


glow = {'saturn': by_latitude('saturn', ['VG1_SAT.DAT', 'VG2_SAT.DAT'], 4736, 5), 'uranus': by_latitude('uranus', ['VG2_URA.DAT'], 1576, 10, -1), 'neptune': by_latitude('neptune', ['VG2_NEP.DAT'], 1760, 10)}
for p, l in glow.items(): print(p, 'glow', l)

# ---------------------------------------------------------------- temperature by depth: Voyager 2's radio signal through each atmosphere (Lindal et al. 1985, 1987, 1990)
def depth(name, col):
    """[pressure in mbar, K]; `col`: which column the pressure is in."""
    rows = [l.split() for l in files[name].read_text(encoding='latin1').splitlines()]
    rows = [[float(x) for x in l] for l in rows if len(l) > col + 1 and all(re.fullmatch(r'-?[\d.]+', x) for x in l)]
    out = [(r[col], r[col + 1]) for r in rows]
    assert len(out) > 60 and all(a[0] < b[0] for a, b in zip(out, out[1:])), name
    return out


depths = {'saturn': depth('saturntemppres.txt', 1), 'uranus': depth('uranustemppres.txt', 1), 'neptune': depth('neptunetempprestable.txt', 0)}

# ---------------------------------------------------------------- Saturn's rings: how much starlight they blocked, every 50 km from 72,000 km
tau = np.array([float(l.split(',')[3]) for l in files['PS1P01.TAB'].read_text().splitlines() if l.strip()])
assert len(tau) == 1411
block = np.clip(np.round(255 * (1 - np.exp(-np.maximum(tau, 0)))), 0, 255).astype(np.uint8)

j = lambda v: json.dumps(v, separators=(',', ':'))
(ROOT / 'src' / 'outer.gen.ts').write_text(f"""// Generated by scripts/gen-outer.py. Sources, credits and conventions are described there and in src/outer.ts.
export interface CloudMap {{ id: string; date: string; /** A dark spot's center (lon, lat). */ dark?: [number, number] }}
/** Dated Hubble maps in public/<planet>, oldest first. */
export const OUTER_MAPS: Record<'saturn' | 'uranus' | 'neptune', CloudMap[]> = {{
{chr(10).join(f"  {p}: [{chr(10)}" + chr(10).join('    { ' + ', '.join(f"{k}: {json.dumps(v)}" if k == 'dark' else f"{k}: '{v}'" for k, v in m.items()) + ' },' for m in l) + chr(10) + '  ],' for p, l in maps.items())}
}};
/** Field models in the maps' frame, unit = equatorial radius: [g or h, degree, order, nT]. */
export const FIELD_ROWS: Record<'saturn' | 'uranus' | 'neptune', ['g' | 'h', number, number, number][]> = {{
{chr(10).join(f"  {p}: {j(f)}," for p, f in fields.items())}
}};
/** Wind along the planet's spin by planetocentric latitude: [latitude, m/s]. */
export const WINDS: Record<'saturn' | 'uranus' | 'neptune', [number, number][]> = {{
  saturn: {j(saturn_wind)},
  uranus: {j(uranus)},
  neptune: {j(neptune)},
}};
/** Heat glow (25-33 microns) seen by the Voyagers, middle of each latitude band: [planetocentric latitude, K, uncertainty K]. */
export const GLOW: Record<'saturn' | 'uranus' | 'neptune', [number, number, number][]> = {{
{chr(10).join(f"  {p}: {j([x[:3] for x in l])}," for p, l in glow.items())}
}};
/** Voyager 2's radio measurements: [pressure in mbar, K], from the top down. */
export const DEPTHS: Record<'saturn' | 'uranus' | 'neptune', [number, number][]> = {{
{chr(10).join(f"  {p}: {j(l)}," for p, l in depths.items())}
}};
/** Saturn's upper atmosphere where Cassini watched a star set: [latitude, longitude, K]. */
export const SATURN_UPPER: [number, number, number][] = {j(uvis)};
/** Uranus from JWST: [km up, median K, 10th and 90th percentile K around the planet, ion density as a share of its peak]. */
export const URANUS_PROFILE: [number, number, number, number, number][] = {j(jwst)};
/** Share of starlight Saturn's rings block (0-255), every 50 km from 72,000 km from the center: base64. */
export const SATURN_RINGS = '{base64.b64encode(block.tobytes()).decode()}';
""", encoding='utf-8', newline='\n')
for p in fields: print(p, len(maps[p]), 'maps;', len(fields[p]), 'coefficients')
print('saturn wind', saturn_wind[0], saturn_wind[-1], max(x[1] for x in saturn_wind), '| uranus', min(x[1] for x in uranus), max(x[1] for x in uranus), '| neptune', neptune[70], max(x[1] for x in neptune)); print(jwst)
