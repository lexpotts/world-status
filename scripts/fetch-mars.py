"""Fetches the slices of the OpenMARS weather archive that gen-mars.py needs (about 400 MB read out of 73 GB), in a few minutes.

Run:  python scripts/fetch-mars.py <folder for downloads>    (needs numpy, pyfive; a venv is fine)

Source: OpenMARS continuous MY28-35 standard database (CC BY 4.0), doi:10.21954/ou.rd.24573205. Each file holds 30 Mars days,
every 2 hours, on a 5 degree grid, uncompressed, so single maps can be read straight off the server.
 - every file: the dust map every 5 Mars days                      -> dust.npz
 - the files of Mars year 32 (2013 to 2015, no planet-wide storm): ground temperature, air pressure, frost, whole  -> year32.npz
Finished files are kept, so a second run only fetches what is missing.
"""
import io, json, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, pyfive

DL = Path(sys.argv[1]).resolve() / 'openmars'; DL.mkdir(parents=True, exist_ok=True)
AGENT = {'User-Agent': 'data-fetch'}

class Remote(io.RawIOBase):
    """A web file, read in pieces."""
    def __init__(s, url, block=1 << 16):
        super().__init__()
        with urllib.request.urlopen(urllib.request.Request(url, headers={**AGENT, 'Range': 'bytes=0-0'}), timeout=60) as r:
            s.url, s.size = r.url, int(r.headers['Content-Range'].split('/')[1])
        s.pos, s.block, s.kept = 0, block, {}
    def get(s, a, b):
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(s.url, headers={**AGENT, 'Range': f'bytes={a}-{b - 1}'}), timeout=90) as r: d = r.read()
                if len(d) == b - a: return d
            except OSError:
                if attempt == 3: raise
        raise OSError('short read')
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.pos
    def seek(s, o, w=0): s.pos = o if w == 0 else s.pos + o if w == 1 else s.size + o; return s.pos
    def read(s, n=-1):
        a, b = s.pos, s.size if n < 0 else min(s.size, s.pos + n); s.pos = b; out = b''
        while a < b:
            k = a // s.block
            if k not in s.kept: s.kept[k] = s.get(k * s.block, min(s.size, (k + 1) * s.block))
            e = min(b, (k + 1) * s.block); out += s.kept[k][a - k * s.block:e - k * s.block]; a = e
        return out
    def readinto(s, b): d = s.read(len(b)); b[:len(d)] = d; return len(d)

def one(f):
    out = DL / (f['name'][:-3] + '.npz')
    if out.exists(): return
    r = Remote(f"https://ndownloader.figshare.com/files/{f['id']}"); h = pyfive.File(r)
    def whole(name, first=0, last=None):  # maps first..last, straight from where the variable starts in the file
        d = h[name]; size = 4 * int(np.prod(d.shape[1:], dtype=int)); last = last or d.shape[0]; at = d.id.data_offset if hasattr(d.id, 'data_offset') else d.id.get_chunk_info(0).byte_offset
        return np.frombuffer(r.get(at + first * size, at + last * size), d.dtype).reshape((last - first, *d.shape[1:]))
    keep = {k: np.array(h[k][:]) for k in ('time', 'Ls', 'MY', 'lat', 'lon')}
    keep['at'] = np.arange(0, len(keep['time']), 60); keep['dust'] = np.stack([whole('dustcol', i, i + 1)[0] for i in keep['at']])
    if (keep['MY'] == 32).any():
        for k in ('tsurf', 'ps', 'co2ice'): keep[k] = whole(k)
    np.savez_compressed(out, **keep)

with urllib.request.urlopen(urllib.request.Request('https://api.figshare.com/v2/articles/24573205/files?page_size=300', headers=AGENT), timeout=60) as r: files = [f for f in json.load(r) if re.match(r'openmars_my', f['name'])]
if len(sys.argv) > 2: files = [f for f in files if sys.argv[2] in f['name']]
with ThreadPoolExecutor(5) as pool: list(pool.map(one, files))
print(len(list(DL.glob('*.npz'))), 'of', len(files))
