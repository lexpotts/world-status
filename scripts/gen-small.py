"""Bakes data for moons, dwarf planets and asteroids: official place names for every solid world (public/names), heights and rock makeup
(public/small), and small tables (src/small.gen.ts). Usage: python -I scripts/gen-small.py <download folder>

The folder needs:
  names/<BODY>.zip   https://planetarynames.wr.usgs.gov/GIS_Downloads (center points, one zip a world)
  pck11.tpc          https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc (how each world spins)
  Ceres_JPL_SPC_shape_719.bshc.gz (Zenodo 10812848), Vesta_DLR_SPG_shape_719.bshc.gz (10820681), Enceladus_JPL_SPC_shape_719.bshc.gz (10813481),
  Titan_shape_Corlies2017_unnorm.sh (10806604), jiram/**.dbf (7487894, unzipped), ocfb.txt (7096938, ..._modeled_surface_OCFB.txt)
  C_GRD_SMOOTHED_HYDROGEN_MAP.TAB, C_GRD_IRON_MAP.TAB, V_GRD_HYDROGEN_MAP.TAB   https://sbnarchive.psi.edu/pds3/dawn/grand (DWNCGRD_2, DWNVGRD_2)
  mercury.npy, mars.npy, moon.npy     the same with --planet-heights, about 200 MB of reads (they are gigabytes whole)
  pluto.npy, charon.npy, phobos.npy   USGS height maps, sampled by this script with --heights (reads only the rows it needs)
"""
import concurrent.futures as cf, glob, gzip, json, re, struct, sys, urllib.request, zipfile
from pathlib import Path
import numpy as np

SRC, ROOT = Path(sys.argv[1]), Path(__file__).resolve().parent.parent
BODIES = ['mercury', 'venus', 'moon', 'mars', 'phobos', 'deimos', 'ceres', 'vesta', 'io', 'europa', 'ganymede', 'callisto', 'mimas', 'enceladus', 'tethys', 'dione', 'rhea',
          'titan', 'hyperion', 'iapetus', 'phoebe', 'triton', 'pluto', 'charon']
lon180 = lambda x: (x + 180) % 360 - 180


# ---------------------------------------------------------------- heights from USGS (big files: only the rows needed)
def heights(name, rows, thick):
    url = 'https://planetarymaps.usgs.gov/mosaic/' + name
    def part(a, n):
        for left in (2, 1, 0):
            try: return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'personal-dashboard/1.0', 'Range': f'bytes={a}-{a + n - 1}'}), timeout=40).read()
            except OSError:
                if not left: raise
    h = part(0, 16); big = h[2] == 43; at, = struct.unpack('<Q', h[8:16]) if big else struct.unpack('<I', h[4:8])  # files over 4 GB count in longer numbers
    lead, size, form = (8, 20, '<HHQQ') if big else (2, 12, '<HHII'); d = part(at, lead + 30 * size); n = int.from_bytes(d[:lead], 'little'); one = '<u8' if big else '<u4'
    tag = {t[0]: t[1:] for t in (struct.unpack(form, d[lead + i * size:lead + (i + 1) * size]) for i in range(n))}
    w, h, per = (tag[k][2] & (0xffff if tag[k][0] == 3 else 0xffffffff) for k in (256, 257, 278))
    strips = np.frombuffer(part(tag[273][2], tag[273][1] * int(one[2])), one).astype('i8')
    def row(y):
        r = int((y + .5) / rows * h); n = min(thick, h - r)
        assert strips[r // per] == strips[0] + (r // per) * per * w * 2
        return np.frombuffer(part(int(strips[r // per]) + r % per * w * 2, n * w * 2), '<i2').reshape(n, w).astype('f4')
    with cf.ThreadPoolExecutor(12) as ex: got = list(ex.map(row, range(rows)))
    out = np.full((rows, rows * 2), np.nan, 'f4'); edge = (np.arange(rows * 2 + 1) * w / (rows * 2)).astype(int)
    for y, r in enumerate(got):
        r = np.where(r == -32768, np.nan, r)
        for x in range(rows * 2):
            c = r[:, edge[x]:edge[x + 1]]; ok = np.isfinite(c)
            if ok.mean() > .5: out[y, x] = c[ok].mean()
    return out


# ---------------------------------------------------------------- heights from spherical harmonics
def harmonics(C, S, L, h=360, w=720):
    """4-pi normalised, no Condon-Shortley phase. North first, longitude -180 to 180."""
    lat = np.radians(90 - (np.arange(h) + .5) * 180 / h); x, u = np.sin(lat), np.cos(lat); lon = np.radians(-180 + (np.arange(w) + .5) * 360 / w)
    out, diag = np.zeros((h, w)), np.ones(h)
    for m in range(L + 1):
        if m: diag = diag * u * (np.sqrt(3.) if m == 1 else np.sqrt((2 * m + 1) / (2 * m)))
        a, b, p0, p1 = C[m, m] * diag, S[m, m] * diag, diag * 0, diag
        for l in range(m + 1, L + 1):
            f = np.sqrt((2 * l + 1) / ((l - m) * (l + m))); g = np.sqrt((l + m - 1) * (l - m - 1) / (2 * l - 3)) if l > m + 1 else 0
            p0, p1 = p1, f * (np.sqrt(2 * l - 1) * x * p1 - g * p0); a = a + C[l, m] * p1; b = b + S[l, m] * p1
        out += np.outer(a, np.cos(m * lon)) + np.outer(b, np.sin(m * lon))
    return out
def shape(name):
    d = np.frombuffer(gzip.open(SRC / name).read(), '<f8')[1:]; L = int(d[0]); n = (L + 1) * (L + 2) // 2; i = np.tril_indices(L + 1)
    C, S = np.zeros((L + 1, L + 1)), np.zeros((L + 1, L + 1)); C[i], S[i] = d[1:1 + n], d[1 + n:1 + 2 * n]
    return harmonics(C, S, 240)
def ellipsoid(a, b, c, h=360, w=720):
    lat = np.radians(90 - (np.arange(h) + .5) * 180 / h)[:, None]; lon = np.radians(-180 + (np.arange(w) + .5) * 360 / w)[None]
    return 1 / np.sqrt((np.cos(lat) * np.cos(lon) / a) ** 2 + (np.cos(lat) * np.sin(lon) / b) ** 2 + (np.sin(lat) / c) ** 2)
def titan():
    """Coefficients without normalisation; sine terms come as negative orders."""
    from math import factorial, sqrt
    L = 8; C, S = np.zeros((L + 1, L + 1)), np.zeros((L + 1, L + 1))
    for line in open(SRC / 'Titan_shape_Corlies2017_unnorm.sh'):
        l, m, v, _ = line.split(','); l, m, v = int(l), int(m), float(v); k = abs(m)
        if l > L or l == 0: continue
        (S if m < 0 else C)[l, k] = v / sqrt((2 if k else 1) * (2 * l + 1) * factorial(l - k) / factorial(l + k))
    return harmonics(C, S, L, 180, 360)


def dbf(b):
    n, h, r = struct.unpack('<IHH', b[4:12]); fields, o = [], 32
    while b[o] != 13: fields.append((b[o:o + 11].split(b'\0')[0].decode('latin1'), b[o + 16])); o += 32
    for i in range(n):
        p, row = h + i * r + 1, {}
        for k, l in fields: row[k] = b[p:p + l].decode('utf8', 'replace').strip(); p += l
        yield row

def main():
    # ---- names: [name, lat, lon, km across, kind, where the name comes from], largest first
    out = ROOT / 'public/names'; out.mkdir(exist_ok=True); counts = {}
    for b in BODIES:
        z = zipfile.ZipFile(SRC / f'names/{b.upper()}.zip'); rows = []
        for r in dbf(z.read(next(x for x in z.namelist() if x.endswith('.dbf')))):
            if r['type'] == 'Satellite Feature': continue  # the Moon's 7,000 lettered craters ("Tycho A")
            rows.append([r['name'], round(float(r['center_lat']), 2), round(lon180(float(r['center_lon'])), 2), round(float(r['diameter'] or 0), 1), r['type'].split(',')[0], re.sub(r'\s+', ' ', r['origin'])])
        rows.sort(key=lambda r: -r[3]); counts[b] = len(rows)
        (out / f'{b}.json').write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    print(counts)

    # ---- maps: 16-bit whole numbers, north first, from 180 W; -32768 where nothing was measured
    small = ROOT / 'public/small'; small.mkdir(exist_ok=True)
    def save(name, g, scale=1.): (small / f'{name}.bin').write_bytes(np.where(np.isfinite(g), np.round(np.nan_to_num(g) * scale), -32768).astype('<i2').tobytes()); print(name, g.shape, np.nanpercentile(g, [0, 1, 50, 99, 100]).round(2))
    save('ceres', shape('Ceres_JPL_SPC_shape_719.bshc.gz') - ellipsoid(482e3, 482e3, 446e3))
    save('vesta', shape('Vesta_DLR_SPG_shape_719.bshc.gz') - ellipsoid(285e3, 285e3, 229e3))
    save('enceladus', shape('Enceladus_JPL_SPC_shape_719.bshc.gz') - ellipsoid(256.6e3, 251.4e3, 248.3e3))
    save('titan', titan())
    save('pluto', np.roll(np.load(SRC / 'pluto.npy'), 360, 1))  # its map starts at 0 E
    save('charon', np.load(SRC / 'charon.npy')); save('phobos', np.load(SRC / 'phobos.npy'))
    save('mercury', np.roll(np.load(SRC / 'mercury.npy'), 360, 1) * .5)  # starts at 0 E, counts in half meters
    save('mars', np.load(SRC / 'mars.npy')); save('moon', np.load(SRC / 'moon.npy'))
    def cells(f, val, shift=0):
        g = np.full((90, 180), np.nan)
        for line in open(SRC / f):
            c = [float(x) for x in line.split()]
            a, b, w, e = (c[1], c[2], c[3], c[4]) if val != 7 else (c[1], c[2], c[4], c[5])
            for y in range(round((90 - b) / 2), round((90 - a) / 2)):
                for x in range(round((w + 180) / 2), round((e + 180) / 2)): g[y, (x + shift // 2) % 180] = c[val]
        return g
    save('ceres-water', cells('C_GRD_SMOOTHED_HYDROGEN_MAP.TAB', 5), 10)
    save('ceres-iron', cells('C_GRD_IRON_MAP.TAB', 5), 10)
    save('vesta-hydrogen', cells('V_GRD_HYDROGEN_MAP.TAB', 7, 150))  # Dawn's Claudia longitudes to the IAU's: 150 degrees more

    # ---- how each world spins: pole and prime meridian, with the wobbles that matter (over 0.03 degrees)
    pck = open(SRC / 'pck11.tpc', encoding='latin1').read()
    data = ' '.join(re.findall(r'\\begindata(.*?)\\begintext', pck, re.S))
    def arr(k):
        m = re.findall(re.escape(k) + r'\s*\+?=\s*\(([^)]*)\)', data) or re.findall(re.escape(k) + r'\s*=\s*([-\d.E+]+)', data)
        return [float(x.replace('D', 'E')) for x in m[-1].split()] if m else []
    ID = dict(phobos=401, deimos=402, io=501, europa=502, ganymede=503, callisto=504, mimas=601, enceladus=602, tethys=603, dione=604, rhea=605, titan=606, iapetus=608, phoebe=609, triton=801,
              pluto=999, charon=901, ceres=2000001, vesta=2000004)
    spin = {}
    for b, i in ID.items():
        k = f'BODY{i}_'; ang = arr(f'BODY{i // 100}_NUT_PREC_ANGLES') if i < 1000 else []; step = int((arr(f'BODY{i // 100}_MAX_PHASE_DEGREE') or [1])[0]) + 1
        nut = [arr(k + 'NUT_PREC_' + q) for q in ('RA', 'DEC', 'PM')]; wob = []
        for j in range(max(map(len, nut))):
            v = [n[j] if j < len(n) else 0 for n in nut]
            if max(map(abs, v)) > .03: wob.append([*ang[j * step:j * step + 2], *v])
        spin[b] = dict(ra=arr(k + 'POLE_RA')[:2], dec=arr(k + 'POLE_DEC')[:2], pm=arr(k + 'PM')[:3], wob=wob)
    # ---- Io's hot spots seen by Juno, Ganymede's auroral edge
    f = next(iter(glob.glob(str(SRC / 'jiram/**/*.dbf'), recursive=True))); hot = []
    for r in dbf(open(f, 'rb').read()):
        name = r['USGS Name'].strip('-? '); name = '' if name.lower().startswith('unnamed') else name.split(',')[0]
        hot.append([round(float(r['Lat JIRAM']), 1), round(lon180(float(r['Lon JIRAM'])), 1), name, len([x for x in r['JR Orbit'].split(',') if x]), 1 if r['New JR HS'] == 'y' else 0])
    edge = [[-float(a), float(n), float(s)] for a, n, s in (l.split() for l in open(SRC / 'ocfb.txt'))][::10]
    J = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    (ROOT / 'src/small.gen.ts').write_text(f'''// Made by scripts/gen-small.py; don't edit.
/** How a world spins (IAU, NAIF pck00011): pole and prime meridian in degrees; `wob`: [angle, change a century, and its effect on ra, dec, pm]. */
export interface Spin {{ ra: number[]; dec: number[]; pm: number[]; wob: number[][] }}
export const SPIN: Record<string, Spin> = {J(spin)};
/** Named places on each world. */
export const NAME_COUNTS: Record<string, number> = {J(counts)};
/** Io's hot spots: latitude, longitude, name, orbits it was seen on, 1 if Juno found it. */
export const HOT_SPOTS: [number, number, string, number, number][] = {J(hot)};
/** Ganymede: longitude, then the latitudes where its own closed field ends, north and south. */
export const AURORA_EDGE: [number, number, number][] = {J(sorted(edge))};
''', encoding='utf8')
    print(len(hot), sum(h[4] for h in hot), spin['io'], spin['phobos'], spin['pluto'])

if '--heights' in sys.argv:
    np.save(SRC / 'pluto.npy', heights('Pluto_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif', 360, 2))
    np.save(SRC / 'charon.npy', heights('Charon_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif', 360, 2))
    np.save(SRC / 'phobos.npy', heights('Phobos_ME_HRSC_DEM_Global_2ppd.tif', 180, 1))
if '--planet-heights' in sys.argv:  # about 200 MB of reads
    for n, f, unit in (('mercury', 'Mercury_Messenger_USGS_DEM_Global_665m_v2.tif', 1), ('mars', 'Mars_MGS_MOLA_DEM_mosaic_global_463m.tif', 1), ('moon', 'Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif', .5)):
        if not (SRC / f'{n}.npy').exists(): np.save(SRC / f'{n}.npy', heights(f, 360, 1) * unit)
if '--only-heights' not in sys.argv: main()
