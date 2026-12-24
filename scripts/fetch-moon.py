"""Downloads what gen-moon.py needs about the Moon. About 4.5 GB passes through; about 0.1 GB is kept.

Run:  python scripts/fetch-moon.py <folder>      (needs numpy)
Sources
 - Temperature by hour of the day: LRO Diviner global cumulative products, NASA PDS Geosciences (Williams et al. 2017, doi:10.1016/j.icarus.2016.08.012).
   Depth at which ice could last near the poles: Diviner polar resource products, same archive (Paige et al. 2010).
 - Gravity: GRAIL gggrx_1200l, PDS Geosciences. Elements: Lunar Prospector gamma rays, 2 and 5 degrees, PDS Geosciences.
 - Magnetic field: T2015_449, Zenodo 3873648 (after Tsunakawa et al. 2015). Crust: Kim et al. 2025, Zenodo 15632211. New craters: Powell et al. 2026,
   Zenodo 19472800. All CC BY 4.0.
 - Moonquakes: Apollo seismic event catalog, PDS Geosciences (Nakamura 1979, 2005 and others). Impact flashes: NASA Meteoroid Environment Office list.
 - Thin air: LADEE neutral mass spectrometer, derived data, NASA PDS Atmospheres.
Finished files are kept, so a second run only fetches what is missing.
"""
import sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np

DL = Path(sys.argv[1]).resolve(); GEO = 'https://pds-geosciences.wustl.edu/'; Z = 'https://zenodo.org/api/records/'
open_ = lambda url, **h: urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (data script)', **h}), timeout=120)
def keep(name, url, **h):
    p = DL / name
    if p.exists(): return
    p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name + '.part')
    with open_(url, **h) as r, open(tmp, 'wb') as f:
        while b := r.read(1 << 20): f.write(b)
    tmp.replace(p); print('got', name, p.stat().st_size // 1024, 'KB', flush=True)
def chunks(url, record, header):
    """Fixed-width records, a few MB at a time, without the header."""
    with open_(url) as r:
        r.read(header); rest = b''
        while b := r.read(1 << 23):
            b = rest + b; n = len(b) // record * record; rest = b[n:]
            if n: yield np.frombuffer(b[:n], 'S1').reshape(-1, record)
        assert not rest.strip(), url
number = lambda a, lo, hi: np.ascontiguousarray(a[:, lo:hi]).view(f'S{hi - lo}')[:, 0].astype(float)

def heat(band):
    """Ten degrees of latitude: bolometric temperature (K) by latitude, longitude and quarter hour of local time."""
    p = DL / f'temp/{band}.npz'
    if p.exists(): return
    out = np.full((20, 720, 96), np.nan, 'f4'); base = int(band[:2]) * (1 if band[2] == 'n' else -1); base = min(base, int(band[3:5]) * (1 if band[5] == 'n' else -1))
    for a in chunks(f'{GEO}lro/urn-nasa-pds-lro_diviner_derived1/data_derived_gcp/global_cumul_avg_cyl_{band}_002.tab', 113, 113):
        lon, la, t, v = number(a, 0, 7), number(a, 8, 15), number(a, 16, 23), number(a, 102, 111); ok = v > 0
        out[np.round((la - base - .25) * 2).astype(int)[ok], np.round((lon + 179.75) * 2).astype(int)[ok], np.floor(t * 4).astype(int)[ok]] = v[ok]
    p.parent.mkdir(parents=True, exist_ok=True); np.savez_compressed(p, t=out, south=base); print('heat', band, 'seen', np.isfinite(out).mean().round(3), flush=True)
def ice(pole):
    """Polar triangles of about 240 m: longitude, latitude, average and highest temperature, depth where ice could last (m)."""
    p = DL / f'ice/{pole}.npz'
    if p.exists(): return
    rows = [np.array(b''.join(a.tobytes() for a in [c[:, 126:]]).replace(b'\r\n', b',').replace(b'\n', b',').rstrip(b',').split(b','), dtype='f8').reshape(-1, 6) for c in chunks(f'{GEO}lro/urn-nasa-pds-lro_diviner_derived1/data_derived_prp/dlre_prp_{pole}.tab', 210, 210)]
    p.parent.mkdir(parents=True, exist_ok=True); r = np.concatenate(rows).astype('f4'); np.savez_compressed(p, r=r); print('ice', pole, r.shape, r.min(0), r.max(0), flush=True)
def crust():
    p = DL / 'crust/crust.npy'
    if p.exists(): return
    with open_(Z + '15632211/files/thick-0-38.5-9-3300.txt/content') as r: text = r.read()
    p.parent.mkdir(parents=True, exist_ok=True); (p.parent / 'head.txt').write_bytes(text[:600]); a = np.array(text.split(), dtype='f8'); np.save(p, a.astype('f4')); print('crust', a.size, a[:6], a[-6:], flush=True)

Q = GEO + 'lunar/urn-nasa-pds-apollo_seismic_event_catalog/data/'; E = GEO + 'lunar/lp-l-grs-5-elem-abundance-v1/lp_9001/data/'
bands = [f'{a:02}n{a + 10:02}n' for a in range(0, 90, 10)] + [f'{a + 10:02}s{a:02}s' for a in range(0, 90, 10)]
jobs = [(keep, f'quakes/{f}.csv', f'{Q}{f}.csv') for f in ('nakamura_1979_sm_locations', 'nakamura_2005_dm_locations', 'nakamura_1983_ai_locations', 'gagnepian_2006_catalog', 'lognonne_2003_catalog', 'levent.1008weber')]
jobs += [(keep, 'mag/t2015.gz', Z + '3873648/files/T2015_449.sh.gz/content'), (keep, 'craters/new.csv', Z + '19472800/files/newCraterColdSpotCatalog.csv/content'), (keep, 'air/nms.tgz', 'https://pds-atmospheres.nmsu.edu/PDS/data/PDS4/LADEE/nms_data_derived.tar.gz'),
         (keep, 'flash/nasa.pdf', 'https://www3.nasa.gov/sites/default/files/atoms/files/alamo_lunar_impact_observations443.pdf'), (keep, 'grav/head.tab', GEO + 'grail/grail-l-lgrs-5-rdr-v1/grail_1001/shadr/gggrx_1200l_sha.tab')]
jobs += [(keep, f'elem/{f}', E + f) for f in ('lpgrs_elem_abundance.fmt', 'lpgrs_high1_elem_abundance_2deg.tab', 'lpgrs_high1_elem_abundance_5deg.tab')] + [(crust,), (ice, 'south'), (ice, 'north')] + [(heat, b) for b in bands]
with ThreadPoolExecutor(5) as ex:
    for f in [ex.submit(*j) for j in jobs]: f.result()
print('done')
