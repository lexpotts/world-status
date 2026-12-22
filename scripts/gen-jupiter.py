"""Builds public/jupiter/*.jpg and src/jupiter.gen.ts: Jupiter's dated cloud maps, magnetic field
coefficients, deep heat, upper-atmosphere temperatures and the Galileo probe's readings.

Run:  python -I scripts/gen-jupiter.py <folder for downloads>    (needs Pillow and numpy)
Add a line to OPAL when Hubble publishes a new year.

Everything comes out the same way: left edge 180 W, east to the right, planetocentric latitude,
System III longitude. The sources differ, and it matters (docs/NOTES.md, "Jupiter"):
 - Hubble's maps start at 0 E and use planetographic latitude (up to 3.8 degrees different).
 - The Cassini map as served by USGS is labelled 180 degrees off: the Great Red Spot, which drifts
   steadily and is in every map, only lines up with its known positions when shifted.
"""
import base64, json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DL = Path(sys.argv[1]).resolve(); DL.mkdir(parents=True, exist_ok=True)
OUT = ROOT / 'public' / 'jupiter'; OUT.mkdir(parents=True, exist_ok=True)
A, C = 71492.0, 66854.0  # equatorial and polar radius, km

OPAL_URL = 'https://archive.stsci.edu/hlsps/opal/cycle{c}/jupiter/hlsp_opal_hst_wfc3-uvis_jupiter-{r}_{f}_v1_globalmap.tif'
RGB, RGB24 = 'f395n-f502n-f631n', 'f395n-f502n-f658n'
# (cycle, rotation, filters, start of the first exposure). One rotation per cycle; 2022b because 2022a has a gap.
OPAL = [(22, '2015a', RGB, '2015-01-19'), (23, '2016a', RGB, '2016-02-09'), (24, '2017a', RGB, '2017-04-03'), (25, '2018a', RGB, '2018-04-17'),
        (26, '2019a', RGB, '2019-06-26'), (27, '2020a', RGB, '2020-08-24'), (28, '2021a', RGB, '2021-09-04'), (29, '2022b', RGB, '2022-11-12'),
        (30, '2024a', RGB24, '2024-01-05'), (31, '2024c', RGB, '2024-11-19'), (32, '2025a', RGB, '2025-12-11')]
CASSINI = ('https://planetarymaps.usgs.gov/cgi-bin/mapserv?map=/maps/jupiter/jupiter_simp_cyl.map&SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap'
           '&LAYERS=CASSINI&STYLES=&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=3600&HEIGHT=1800&FORMAT=image/jpeg')
JRM33 = 'https://raw.githubusercontent.com/mattkjames7/libinternalfield/HEAD/data/coeffs/jupiter/jrm33.dat'
MWR = 'https://zenodo.org/api/records/24273635/files/data_2deg.csv/content'
H3P = 'https://zenodo.org/api/records/14061030/files/H3p_fits_jan25_2x2_Tactual.sav/content'
ASI = 'https://atmos.nmsu.edu/PDS/data/gp_0001/data/asi/'


def get(name, url):
    p = DL / name
    if not p.exists():
        with urllib.request.urlopen(url, timeout=180) as r:
            data = r.read()
        p.write_bytes(data)
    return p


jobs = [('cassini.jpg', CASSINI), ('jrm33.dat', JRM33), ('mwr.csv', MWR), ('h3p.sav', H3P), ('upperatm.tab', ASI + 'upperatm.tab'), ('descent.tab', ASI + 'descent.tab')]
jobs += [(f'{r}.tif', OPAL_URL.format(c=c, r=r, f=f)) for c, r, f, _ in OPAL]
with ThreadPoolExecutor(4) as ex:
    files = dict(zip([n for n, _ in jobs], ex.map(lambda j: get(*j), jobs)))


def red_spot(a):
    """Center of the Great Red Spot: the reddest blob near 20 S. a = equirectangular RGB, west edge 180 W."""
    s = np.asarray(Image.fromarray(a).resize((1440, 720), Image.BOX)).astype(float)
    red = (s[:, :, 0] - s[:, :, 2]) / (s.sum(2) + 1)
    band = red[425:460]; band = band - np.median(band, axis=1, keepdims=True)
    k = np.ones(52) / 52
    x = int(np.convolve(np.tile(band.sum(0), 3), k, 'same')[1440:2880].argmax())
    w = np.roll(red, 720 - x, axis=1)[415:470, 660:780]
    ys, xs = np.nonzero(w > np.percentile(w, 75))
    lon = (x + np.median(xs) - 60 + .5) / 4 - 180
    return float(round((lon + 180) % 360 - 180, 1)), float(round(90 - (415 + np.median(ys) + .5) / 4, 1))


def bake(name, img, graphic):
    a = np.roll(np.asarray(img.convert('RGB')), 1800, axis=1)
    if graphic:  # row for each planetocentric latitude, from the planetographic original
        lat = np.radians(90 - (np.arange(1800) + .5) / 10)
        g = np.degrees(np.arctan(np.tan(lat) * (A / C) ** 2))
        a = a[np.clip(((90 - g) * 10).astype(int), 0, 1799)]
        # Each color was cut off at a slightly different latitude: blank the fringe where one is missing.
        gone = Image.fromarray(((a.min(2) < 16) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(17))
        a = np.where((np.asarray(gone) > 0)[:, :, None] & (np.abs(np.degrees(lat)) > 60)[:, None, None], 0, a).astype(np.uint8)
    Image.fromarray(a).save(OUT / f'{name}.jpg', quality=80, optimize=True, progressive=True)
    return red_spot(a)


maps = [dict(id='cassini', date='2000-12-11', grs=bake('cassini', Image.open(files['cassini.jpg']), False))]
for c, r, f, date in OPAL:
    img = Image.open(files[f'{r}.tif'])
    assert img.size == (3600, 1800), r
    maps.append(dict(id=f'opal-{r}', date=date, grs=bake(f'opal-{r}', img, True)))

rows = [l.split() for l in files['jrm33.dat'].read_text().splitlines()]
coef = [(k, int(n), int(m), float(v)) for k, n, m, v in (r for r in rows if len(r) == 4 and r[0] in 'gh') if int(n) <= 13]
assert len([c for c in coef if c[3] or c[0] == 'g']) >= 100

mwr = [l.split(',') for l in files['mwr.csv'].read_text().strip().splitlines()]
head = [h.strip() for h in mwr[0]]
heat = [(round(float(r[head.index('lat_center_deg')]), 1), round(float(r[head.index('tb_K')]), 1)) for r in mwr[1:]]
assert len(heat) == 60 and heat[0][0] == -59 and all(700 < t < 950 for _, t in heat), head

# IDL save file: one 360x180 big-endian double array. Columns run from 360 W (= 0 E) eastward; cells are 2x2 degrees.
raw = files['h3p.sav'].read_bytes()
grid = np.frombuffer(raw[1164:1164 + 360 * 180 * 8], '>f8').reshape(180, 360)[::2, ::2]
grid = np.roll(grid, 90, axis=1)
ok = (grid > 300) & (grid < 2000)
code = np.where(ok, np.clip(1 + np.round((np.where(ok, grid, 500) - 500) / 4), 1, 255), 0).astype(np.uint8)
print('upper atmosphere', ok.mean().round(3), grid[ok].min().round(), grid[ok].max().round())

num = lambda p: [[float(x) for x in l.split()] for l in p.read_text().splitlines() if l.strip()]
up, down = num(files['upperatm.tab']), num(files['descent.tab'])
sig = lambda v: float(f'{v:.3g}')
probe = [(round(r[1], 1), sig(r[2] / 1000), round(r[3], 1), sig(r[4])) for r in up[::max(1, len(up) // 80)] + up[-1:]]
probe += [(round(r[1], 1), sig(r[2]), round(r[3], 1), sig(r[4])) for r in down[::6] + down[-1:]]
probe = sorted({r[0]: r for r in probe}.values(), reverse=True)

j = json.dumps
(ROOT / 'src' / 'jupiter.gen.ts').write_text(f"""// Generated by scripts/gen-jupiter.py. Sources, credits and conventions are described there and in src/jupiter.ts.
/** Dated cloud maps in public/jupiter, oldest first, with the Great Red Spot's center in each (lon, lat). */
export const CLOUD_MAPS: {{ id: string; date: string; grs: [number, number] }}[] = [
{chr(10).join(f"  {{ id: '{m['id']}', date: '{m['date']}', grs: {j([float(x) for x in m['grs']])} }}," for m in maps)}
];
/** JRM33 (Connerney et al. 2022) to degree 13: [g or h, degree, order, nT]. */
export const JRM33_ROWS: ['g' | 'h', number, number, number][] = {j(coef, separators=(',', ':'))};
/** Juno microwave radiometer, 0.6 GHz, average by planetocentric latitude: [center latitude, brightness temperature K]. */
export const DEEP_HEAT: [number, number][] = {j(heat, separators=(',', ':'))};
/** H3+ temperature, 180 x 90 cells of 2 degrees from 180 W, 90 S: base64 bytes, 0 = not measured, else 500 + 4 (b - 1) K. */
export const UPPER_TEMP = '{base64.b64encode(code.tobytes()).decode()}';
/** Galileo probe: [height above the 1-bar level km, pressure bar, temperature K, density kg/m3], top first. */
export const PROBE: [number, number, number, number][] = {j(probe, separators=(',', ':'))};
""", encoding='utf-8', newline='\n')
for m in maps: print(m)
print(len(coef), 'coefficients;', len(probe), 'probe rows;', probe[0], probe[-1], head)
