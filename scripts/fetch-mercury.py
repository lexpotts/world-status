"""Downloads what gen-mercury.py needs about Mercury: about 140 MB.

Run:  python scripts/fetch-mercury.py <folder>
Sources
 - Gravity: ggmes_100v08, NASA PDS Geosciences (MESSENGER radio science; Mazarico et al. 2014 and later). Elements: X-ray spectrometer maps, PDS Geosciences
   (Weider et al. 2015, Nittler et al. 2018).
 - Crust: Broquet et al. 2024, Zenodo 13938934. Hollows: Phillips 2026, Zenodo 24121845, after Bickel et al. 2025 (doi:10.1029/2024JH000431).
   Volcanic deposits: Zenodo 8200052. Polar temperatures: Zenodo 24408420 (2026). Sodium: Suzuki et al. 2020, Zenodo 3975875. All CC BY 4.0.
Finished files are kept, so a second run only fetches what is missing.
"""
import sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DL = Path(sys.argv[1]).resolve(); GEO = 'https://pds-geosciences.wustl.edu/messenger/'; Z = 'https://zenodo.org/api/records/'
def keep(name, url):
    p = DL / name
    if p.exists(): return
    p.parent.mkdir(parents=True, exist_ok=True); tmp = p.with_name(p.name + '.part')
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (data script)'}), timeout=120) as r, open(tmp, 'wb') as f:
        while b := r.read(1 << 20): f.write(b)
    tmp.replace(p); print('got', name, p.stat().st_size // 1024, 'KB', flush=True)
jobs = [('grav.tab', GEO + 'mess-h-rss_mla-5-sdp-v1/messrs_1001/data/shadr/ggmes_100v08_sha.tab'), ('crust.nc', Z + '13938934/files/CrustalThickness_M1.netcdf/content'),
        ('hollow.zip', Z + '24121845/files/Michael-S-Phillips/mercury-crater-graph-v0.3.0.zip/content'), ('vents.zip', Z + '8200052/files/Shapefiles.zip/content'), ('south.zip', Z + '24408420/files/BepiColombo_south_pole_prediction.zip/content')]
jobs += [(f'xrs_{e}.img', f'{GEO}mess-h-xrs-3-rdr-maps-v1/messxrs_3001/data/maps/xrs_map_{e}_si_20150424.img') for e in ('mg', 'al', 's_')]
jobs += [(f'na/Fig2_LT{h}_MASCS.txt', f'{Z}3975875/files/Fig2_LT{h}_MASCS.txt/content') for h in ('06', '12', '18')]
with ThreadPoolExecutor(4) as ex:
    for f in [ex.submit(keep, *j) for j in jobs]: f.result()
print('done')
