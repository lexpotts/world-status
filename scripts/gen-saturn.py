"""Builds src/saturn.gen.ts: what Cassini found around Saturn alone. The edge of its magnetic bubble, the charged
gas from Enceladus, and the dates of its lightning storms.

Run:  python -I scripts/gen-saturn.py <folder for downloads> [folder holding cdflib]    (needs numpy and cdflib)

Sources, all CC BY 4.0 on Zenodo:
 - 5913537   Jackman: every crossing of the bubble's edge (MP) and the bow shock (BS), 2004-2016, with Cassini's place in
             Saturn radii, X toward the sun. Rows with 0 0 0 have no place, and are left out.
 - 22658281  Electron density by field line (L, where the line crosses the equator, Saturn radii) and latitude.
 - 15130338  Fischer: every radio burst from lightning, a file per storm. Storms 0, A, B, C share a file and are split by the
             dates in Fischer et al. 2011 (arXiv 1111.4919), table 1.
"""
import datetime as dt, json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

if len(sys.argv) > 2: sys.path.insert(0, sys.argv[2])
import cdflib
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DL = Path(sys.argv[1]).resolve(); DL.mkdir(parents=True, exist_ok=True)
API = 'https://zenodo.org/api/records/'


def get(name, rec, file, span=None):
    """Download once. `span` takes part of a file: some storms are over 100 MB and only their first and last lines matter."""
    p = DL / name
    if not p.exists():
        r = urllib.request.Request(f'{API}{rec}/files/{file}/content', headers={'Range': f'bytes={span}'} if span else {})
        with urllib.request.urlopen(r, timeout=120) as f:
            assert not span or f.status == 206, name
            p.write_bytes(f.read())
    return p


SED = 'SEDs_HF12_storm'
ENDS = {'E': ('E', 'E'), 'F': ('F', 'F'), 'G': ('G', 'G'), 'H': ('H', 'H'), 'I': ('I', 'I'), 'J': ('J_December', 'J_JuneJulyAugust')}
jobs = [('crossings.txt', 5913537, 'Master_BS_MP_Crossing_List_04_16_incCMJcorr_revised_120821.txt'), ('density.cdf', 22658281, 'cas_electron_density_v30.cdf'),
        *[(f'sed{s}.dat', 15130338, f'{SED}{s}.dat') for s in ('0ABC', 'D', 'K')],
        *[(f'sed{s}.first', 15130338, f'{SED}{a}.dat', '0-2500') for s, (a, _) in ENDS.items()], *[(f'sed{s}.last', 15130338, f'{SED}{b}.dat', '-1200') for s, (_, b) in ENDS.items()]]
with ThreadPoolExecutor(6) as pool:
    files = {j[0]: p for j, p in zip(jobs, pool.map(lambda j: get(*j), jobs))}

# ---------------------------------------------------------------- the magnetic bubble
EPOCH = dt.date(2004, 1, 1)
rows = [l.split() for l in files['crossings.txt'].read_text(encoding='latin1').splitlines()[1:] if l.strip()]
rows = [r for r in rows if len(r) >= 9 and any(float(v) for v in r[6:9])]


def crossings(kind):
    sel = [r for r in rows if r[4] == kind]
    xyz = np.array([[float(v) for v in r[6:9]] for r in sel])
    day = np.array([(dt.date(int(r[0]), 1, 1) - EPOCH).days + int(r[1]) - 1 for r in sel])
    return day, xyz, np.linalg.norm(xyz, axis=1)


def daily(day, nose): return [[int(d), round(float(np.median(nose[day == d])), 1)] for d in np.unique(day)]
def dots(xyz): return sorted({(int(round(x)), int(round(float(np.hypot(y, z))))) for x, y, z in xyz})


ECC = 0.84  # Went et al. 2011: the shock is a conic of this eccentricity around Saturn
day, xyz, r = crossings('MP')
cos = xyz[:, 0] / r; th = np.degrees(np.arccos(cos))
# How fast the bubble flares away from its nose, in the usual form r = nose * (2 / (1 + cos))^flare: fitted to the middle
# distance in every 15 degrees, so that busy parts of the orbit don't outweigh the rest.
bins = [(th >= a) & (th < a + 15) for a in range(0, 135, 15)]
flare, nose0 = np.polyfit([np.log(2 / (1 + np.median(cos[b]))) for b in bins], [np.log(np.median(r[b])) for b in bins], 1)
mp = r / (2 / (1 + cos)) ** flare
bday, bxyz, br = crossings('BS')
bs = br * (1 + ECC * bxyz[:, 0] / br) / (1 + ECC)
pct = lambda a: [round(float(v), 1) for v in np.percentile(a, [10, 50, 90])]
print('edge', len(mp), 'flare', round(float(flare), 3), 'nose', pct(mp), '| shock', len(bs), 'nose', pct(bs))

# ---------------------------------------------------------------- charged gas
c = cdflib.CDF(str(files['density.cdf']))
L, lat, den = c.varget('L_shell'), c.varget('Lat'), c.varget('Density_L_Lat')[0]
ls = np.arange(2.4, 15.01, 0.2); las = np.arange(-60, 61, 3)
gas = [[int(round(100 * np.log10(den[np.argmin(abs(lat - a)), np.argmin(abs(L - x))]))) for x in ls] for a in las]

# ---------------------------------------------------------------- lightning storms
def bursts(p): return [dt.date(int(m[1]), 1, 1) + dt.timedelta(int(m[2]) - 1) for m in re.finditer(r'^ *\d+ +(20\d\d) +(\d+) +[\d.]+ ', p.read_text(encoding='latin1'), re.M)]


iso = lambda d: d.isoformat()
early = bursts(files['sed0ABC.dat'])
TABLE = {'0': ('2004-05-26', '2004-05-31'), 'A': ('2004-07-13', '2004-07-27'), 'B': ('2004-08-03', '2004-08-15'), 'C': ('2004-09-04', '2004-09-28')}
LAT = {'D': 0, 'J': 35, 'K': 50}
storms = {}
for s, (a, b) in TABLE.items():
    inside = [d for d in early if a <= iso(d) <= b]
    storms[s] = [[iso(min(inside)), iso(max(inside))]]
d = bursts(files['sedD.dat']); storms['D'] = [[iso(d[0]), iso(d[-1])]]
for s in ENDS: storms[s] = [[iso(bursts(files[f'sed{s}.first'])[0]), iso(bursts(files[f'sed{s}.last'])[-1])]]
# K came and went for three years: its spells are days with at least 20 readings, no more than 10 days apart.
k = bursts(files['sedK.dat']); busy = sorted(x for x in set(k) if k.count(x) >= 20) if len(k) < 5000 else None
if busy is None:
    u, n = np.unique(np.array(k, dtype='datetime64[D]'), return_counts=True); busy = [x.item() for x, m in zip(u, n) if m >= 20]
storms['K'] = [[busy[0], busy[0]]]
for x in busy[1:]:
    if (x - storms['K'][-1][1]).days <= 10: storms['K'][-1][1] = x
    else: storms['K'].append([x, x])
storms['K'] = [[iso(a), iso(b)] for a, b in storms['K']]
out = [[s, LAT.get(s, -35), storms[s]] for s in '0ABCDEFGHIJK']
for s in out: print(*s)

j = lambda v: json.dumps(v, separators=(',', ':'))
(ROOT / 'src' / 'saturn.gen.ts').write_text(f"""// Generated by scripts/gen-saturn.py. Sources are described there and in src/saturn.ts. Lengths in Saturn radii (60,268 km).
/** Shape of the bubble's edge: nose distance * (2 / (1 + cos angle)) ^ flare. */
export const FLARE = {float(flare):.3f};
/** Distance toward the sun, straight ahead: the 10th, 50th and 90th percentile of all crossings. */
export const EDGE_NOSE: [number, number, number] = [{', '.join(map(str, pct(mp)))}];
export const SHOCK_NOSE: [number, number, number] = [{', '.join(map(str, pct(bs)))}];
/** The same, day by day: [days since 1 Jan 2004, nose distance]. */
export const EDGE_DAYS: [number, number][] = {j(daily(day, mp))};
export const SHOCK_DAYS: [number, number][] = {j(daily(bday, bs))};
/** Where Cassini crossed: [toward the sun, distance from the line to the sun], rounded, no repeats. */
export const EDGE_DOTS: [number, number][] = {j(dots(xyz))};
export const SHOCK_DOTS: [number, number][] = {j(dots(bxyz))};
/** Electrons per cubic cm, as 100 * log10: a row for each latitude from 60 S up by 3, a column for each field line from 2.4 out by 0.2. */
export const GAS: number[][] = {j(gas)};
/** Lightning storms: [name, planetocentric latitude, [first day, last day] of each spell]. */
export const STORMS: [string, number, [string, string][]][] = {j(out)};
""", encoding='utf-8', newline='\n')
