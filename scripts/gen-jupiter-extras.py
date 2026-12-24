"""Builds src/jupiter-extras.gen.ts: Jupiter's winds, infrared warmth by latitude, polar cyclones, the tracks its moons' auroral
spots follow, and where spacecraft crossed the edge of its magnetic bubble.

Run:  python -I scripts/gen-jupiter-extras.py <folder for downloads>    (needs numpy)

What comes in and how it is turned (docs/NOTES.md, "Jupiter"):
 - Winds: Hubble 1995-1998 (Garcia-Melendo & Sanchez-Lavega 2001), planetographic latitude.
 - Warmth: Voyager 1 and 2's infrared spectrometer, read like the other giants' in gen-outer.py. Planetographic latitude in the files.
 - Cyclones: Mura et al. 2022 count longitude west: the numbers grow year by year, and the cyclones are known to drift west
   (Gavriel & Kaspi 2023). Excel swapped day and month in the dates it understood; they are swapped back here.
 - Moon footprints: Moirano et al. 2023 count longitude west too: checked against the measured points in posbound.zip (x, y, z).
"""
import datetime as dt, io, json, re, sys, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DL = Path(sys.argv[1]).resolve(); DL.mkdir(parents=True, exist_ok=True)
A, C = 71492.0, 66854.0
ZEN = 'https://zenodo.org/api/records/{}/files/{}/content'
IRIS = 'https://pds-rings.seti.org/holdings/volumes/VG_20xx/VG_2001/JUPITER/'
JOBS = {
    'hstimages.txt': 'https://atmos.nmsu.edu/planetary_datasets/hstimages.txt',
    'VG1_JUP.DAT': IRIS + 'VG1_JUP.DAT', 'VG2_JUP.DAT': IRIS + 'VG2_JUP.DAT',
    'cross.xlsx': ZEN.format(24207956, 'October%202026%20Jupiter%20Magnetopause%20and%20Bow%20Shock%20Crossings.xlsx'),
    'fit_sph.zip': ZEN.format(10303022, 'fit_sph.zip'), 'posbound.zip': ZEN.format(10303022, 'posbound.zip'),
    't1.xlsx': ZEN.format(6792465, 'table1.xlsx'), 't2.xlsx': ZEN.format(6792465, 'table2.xlsx'),
}


def get(job):
    p = DL / job[0]
    if not p.exists():
        with urllib.request.urlopen(job[1], timeout=180) as r:
            p.write_bytes(r.read())
    return p


with ThreadPoolExecutor(4) as ex:
    files = dict(zip(JOBS, ex.map(get, JOBS.items())))
lon180 = lambda x: (np.asarray(x) + 180) % 360 - 180
centric = lambda lat: np.degrees(np.arctan((C / A) ** 2 * np.tan(np.radians(lat))))


def sheet(p, n):
    """Rows of one sheet of an Excel file, as text."""
    z = zipfile.ZipFile(p); ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        ss = [''.join(re.findall(r'<t[^>]*>([^<]*)</t>', x)) for x in re.findall(r'<si>(.*?)</si>', z.read('xl/sharedStrings.xml').decode(), re.S)]
    out = []
    for r in re.findall(r'<row [^>]*>(.*?)</row>', z.read(f'xl/worksheets/sheet{n}.xml').decode(), re.S):
        row = []
        for a, v in re.findall(r'<c ([^>]*?)(?:/>|>(.*?)</c>)', r, re.S):
            m = re.search(r'<v>([^<]*)</v>', v or ''); x = m[1] if m else ''.join(re.findall(r'<t[^>]*>([^<]*)', v or ''))
            row.append(ss[int(x)] if 't="s"' in a and x else x)
        out.append(row)
    return out


# ---------------------------------------------------------------- winds
wind = [[float(x) for x in l.split()] for l in files['hstimages.txt'].read_text().splitlines() if re.match(r'\s*-?\d+\.\d+\s+-?\d', l)]
winds = [[round(float(centric(r[0])), 1), r[2]] for r in sorted(wind)]  # the file runs down printed columns, so its rows are out of order
assert len(winds) > 300 and np.median(np.abs([w[0] - r[1] for w, r in zip(winds, sorted(wind))])) < .06 and all(a[0] <= b[0] for a, b in zip(winds, winds[1:])) and max(b[0] - a[0] for a, b in zip(winds, winds[1:])) < 3


# ---------------------------------------------------------------- warmth by latitude (see gen-outer.py for the format)
def vax(b):
    w = np.frombuffer(b, '<u2').reshape(-1, 2).astype(np.uint32); u = (w[:, 0] << 16) | w[:, 1]; e = ((u >> 23) & 255).astype(int)
    return np.where(e == 0, 0, np.where(u >> 31, -1., 1.) * ((u & 0x7fffff) / 2 ** 24 + .5) * np.ldexp(1., e - 128))


NU = 150.175 + (801.63 - 150.175) / 302 * np.arange(303)
BAND = (NU >= 300) & (NU <= 400)
KELVIN = np.linspace(60, 220, 3201)
GLOW = [np.mean(1.191043e-12 * NU[BAND] ** 3 / np.expm1(1.438777 * NU[BAND] / k)) for k in KELVIN]


def warmth(names, width=5):
    a = np.concatenate([np.frombuffer(files[n].read_bytes(), np.uint8).reshape(-1, 4736) for n in names])
    F = lambda b: vax(a[:, b - 1:b + 3].tobytes()); I = lambda b: np.frombuffer(a[:, b - 1:b + 3].tobytes(), '<i4')
    glow = vax(a[:, 364:364 + 1212].tobytes()).reshape(-1, 303)[:, BAND].mean(1)
    lat, corners = F(25), np.stack([F(b) for b in (185, 193, 201, 209, 217, 225, 233, 241)], 1)
    good = (I(13) == 0) & (I(329) == 0) & (np.abs(lat) <= 90) & (np.abs(corners) <= 90).all(1) & (np.abs(corners - lat[:, None]).max(1) < 12) & (F(33) >= 0) & (F(33) < 60)
    c = centric(np.clip(lat, -89.9, 89.9)); out = []
    for mid in np.arange(-90 + width / 2, 90, width):
        x = glow[good & (np.abs(c - mid) < width / 2)]
        if len(x) < 10: continue
        m = np.median(x); err = 1.2533 * 1.4826 * np.median(np.abs(x - m)) / len(x) ** .5
        k, hi = np.interp([m, m + err], GLOW, KELVIN)
        if hi - k < .6: out.append((float(mid), round(float(k), 1), round(float(hi - k), 1), len(x)))
    return out


glow = warmth(['VG1_JUP.DAT', 'VG2_JUP.DAT'])
print('warmth', glow)
for n in ('VG1_JUP.DAT', 'VG2_JUP.DAT'): print(n, [(g[0], g[1]) for g in warmth([n])])

# ---------------------------------------------------------------- polar cyclones
EXCEL = dt.date(1899, 12, 30)
def date(s):
    if '/' in s: m, d, y = map(int, s.split('/')); return dt.date(y, m, d)
    x = EXCEL + dt.timedelta(int(s)); return dt.date(x.year, x.day, x.month)


num = lambda s: float(s) if s else None
south = {int(r[0]): (date(r[1]), [num(x) for x in r[2:8]], [num(x) for x in (r[8:14] + [''] * 6)[:6]]) for r in sheet(files['t1.xlsx'], 1)[1:] if r and r[0]}
days = [v[0] for v in south.values()]
assert all(40 < (b - a).days < 170 for a, b in zip(days, days[1:])), days  # Juno passes every 53 days
DATES = {p: v[0] for p, v in south.items()} | {10: dt.date(2017, 12, 16), 16: dt.date(2018, 10, 29)}
north = {int(r[0]): (DATES[int(r[0])], [num(x) for x in r[1:10]], [num(x) for x in (r[10:19] + [''] * 9)[:9]]) for r in sheet(files['t2.xlsx'], 1)[1:] if r and r[0]}
def passes(t, sign):
    """[date, [[which, east longitude, latitude], ...]]: the last one is the cyclone over the pole, numbered 0."""
    out = []
    for d, la, lo in t.values():
        n = len(la); out.append([d.isoformat(), [[(i + 1) % n, round(float(lon180(-lo[i])), 1), sign * la[i]] for i in range(n) if la[i] is not None and lo[i] is not None]])
    return out


cyclones = {'south': passes(south, -1), 'north': passes(north, 1)}
print('cyclones', {k: (len(v), v[0], v[-1][0]) for k, v in cyclones.items()})

# ---------------------------------------------------------------- the moons' spots in the auroras
fz, pz = zipfile.ZipFile(files['fit_sph.zip']), zipfile.ZipFile(files['posbound.zip']); tracks = {}
for moon in ('Io', 'Europa', 'Ganymede'):
    tracks[moon] = {}
    for h in 'NS':
        a = np.genfromtxt(io.BytesIO(fz.read(f'fit_sph_{moon}_{h}.txt')), skip_header=1); a = a[~np.isnan(a).any(1)]
        r = [l.split() for l in pz.read(f'posbound_{moon}_{h}.txt').decode().splitlines()[1:] if l.strip()]
        x, y, z = np.array([[float(v) for v in q[7:10]] for q in r]).T
        w = (-np.degrees(np.arctan2(y, x))) % 360; lat = np.degrees(np.arctan2(z, np.hypot(x, y))); i = np.argsort(a[:, 2])
        off = np.median(np.abs(np.interp(w, a[i, 2], a[i, 3], period=360) - lat))
        assert off < .5, (moon, h, off)
        # every 5 degrees of the moon's own longitude, where the track was seen
        rows = []
        for e in range(-180, 180, 5):
            d = np.abs((a[:, 0] + e + 180) % 360 - 180); k = int(d.argmin())
            if d[k] < 1.5: rows.append([e, round(float(lon180(-a[k, 2])), 1), round(float(a[k, 3]), 1)])
        tracks[moon][h] = rows; print(moon, h, len(rows), 'of 72; measured points off by', round(float(off), 2))

# ---------------------------------------------------------------- the magnetic bubble
EPOCH = dt.datetime(1970, 1, 1)
def crossings(n):
    s = [r for r in sheet(files['cross.xlsx'], n)[1:] if r and re.match(r'\d{4}-', r[0])]
    day = np.array([(dt.datetime.strptime(r[0][:17], '%Y-%jT%H:%M:%S') - EPOCH).days for r in s])
    return day, np.array([[float(v) for v in r[8:11]] for r in s])


day, xyz = crossings(3); r = np.linalg.norm(xyz, axis=1); cos = xyz[:, 0] / r; th = np.degrees(np.arccos(cos))
bins = [b for b in ((th >= a) & (th < a + 15) for a in range(0, 135, 15)) if b.sum() > 4]
flare, _ = np.polyfit([np.log(2 / (1 + np.median(cos[b]))) for b in bins], [np.log(np.median(r[b])) for b in bins], 1)
nose = r / (2 / (1 + cos)) ** flare
pct = [round(float(v), 1) for v in np.percentile(nose, [10, 50, 90])]
bday, bxyz = crossings(4)
print('edge', len(day), 'flare', round(float(flare), 3), 'nose', pct, 'shock', len(bday))
daily = [[int(d), round(float(np.median(nose[day == d])), 1)] for d in np.unique(day)]
dots = lambda p: sorted({(2 * int(round(x / 2)), 2 * int(round(float(np.hypot(y, z)) / 2))) for x, y, z in p})

j = lambda v: json.dumps(v, separators=(',', ':'))
(ROOT / 'src' / 'jupiter-extras.gen.ts').write_text(f"""// Generated by scripts/gen-jupiter-extras.py. Sources, credits and conventions are described there and in src/jupiter-extras.ts.
/** Wind along the planet's spin: [planetocentric latitude, m/s]. */
export const WIND: [number, number][] = {j(winds)};
/** Heat glow (25-33 microns) seen by the Voyagers, middle of each latitude band: [planetocentric latitude, K, uncertainty K]. */
export const WARMTH: [number, number, number][] = {j([x[:3] for x in glow])};
/** Each pass of Juno that saw them: [date, [cyclone number (0: the one over the pole), east longitude, latitude][]]. */
export const CYCLONES: Record<'north' | 'south', [string, [number, number, number][]][]> = {{
  north: {j(cyclones['north'])},
  south: {j(cyclones['south'])},
}};
/** Where a moon's auroral spot is when the moon is over a longitude: [moon's east longitude, spot's east longitude, latitude]. */
export const SPOTS: Record<string, Record<'N' | 'S', [number, number, number][]>> = {j(tracks)};
/** Shape of the bubble's edge: nose distance * (2 / (1 + cos angle)) ^ flare. */
export const FLARE = {float(flare):.3f};
/** Distance of the edge toward the sun, Jupiter radii, in 10, 50 and 90 of every 100 crossings. */
export const EDGE_NOSE: [number, number, number] = {j(pct)};
/** The same, day by day: [days since 1 Jan 1970, nose distance]. */
export const EDGE_DAYS: [number, number][] = {j(daily)};
/** Every crossing, seen from the side: [toward the sun, away from that line], Jupiter radii. */
export const EDGE_DOTS: [number, number][] = {j(dots(xyz))};
export const SHOCK_DOTS: [number, number][] = {j(dots(bxyz))};
""", encoding='utf-8')
