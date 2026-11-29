// Minimal GRIB2 decoder for what NOAA's GFS files use on a regular lat/lon grid:
// grid template 3.0 and data templates 5.0 (simple packing) and 5.3 (complex
// packing with spatial differencing). Enough for wind; not a general decoder.

class Bits {
  constructor(buf, byteOffset) { this.b = buf; this.pos = byteOffset * 8; }
  read(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const p = this.pos++;
      v = v * 2 + ((this.b[p >> 3] >> (7 - (p & 7))) & 1);
    }
    return v;
  }
  align() { this.pos = Math.ceil(this.pos / 8) * 8; }
}
// GRIB2 signed integers are sign-magnitude, not two's complement.
const sm16 = (b, o) => { const v = b.readUInt16BE(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
const smN = (b, o, n) => {
  let v = 0;
  for (let i = 0; i < n; i++) v = v * 256 + b[o + i];
  const sign = 2 ** (8 * n - 1);
  return v >= sign ? -(v - sign) : v;
};

/** Returns [{ category, parameter, ni, nj, la1, lo1, dj, di, refTime, values: Float32Array }] */
export function decodeGrib2(buf) {
  const out = [];
  let o = 0;
  while (o + 16 <= buf.length && buf.toString('latin1', o, o + 4) === 'GRIB') {
    const total = Number(buf.readBigUInt64BE(o + 8));
    let s = o + 16;
    const msg = {};
    let sec5 = null;
    while (s < o + total - 4) {
      const len = buf.readUInt32BE(s);
      const num = buf[s + 4];
      if (num === 1) {
        msg.refTime = Date.UTC(buf.readUInt16BE(s + 12), buf[s + 14] - 1, buf[s + 15], buf[s + 16], buf[s + 17], buf[s + 18]);
      } else if (num === 3) {
        if (buf.readUInt16BE(s + 12) !== 0) throw new Error('only lat/lon grids supported');
        msg.ni = buf.readUInt32BE(s + 30);
        msg.nj = buf.readUInt32BE(s + 34);
        msg.la1 = buf.readInt32BE(s + 46) / 1e6;
        msg.lo1 = buf.readUInt32BE(s + 50) / 1e6;
        msg.di = buf.readUInt32BE(s + 63) / 1e6;
        msg.dj = buf.readUInt32BE(s + 67) / 1e6;
        msg.scan = buf[s + 71];
      } else if (num === 4) {
        msg.category = buf[s + 9];
        msg.parameter = buf[s + 10];
        msg.forecastHours = buf.readUInt32BE(s + 18);
      } else if (num === 5) {
        sec5 = { s, n: buf.readUInt32BE(s + 5), tmpl: buf.readUInt16BE(s + 9) };
      } else if (num === 6) {
        if (buf[s + 5] !== 255) throw new Error('bitmaps not supported');
      } else if (num === 7) {
        msg.values = unpack(buf, sec5, s + 5);
      }
      s += len;
    }
    out.push(msg);
    o += total;
  }
  return out;
}

function unpack(b, sec5, dataStart) {
  const s = sec5.s; // octet k of section 5 lives at b[s + k - 1]
  const R = b.readFloatBE(s + 11);
  const E = sm16(b, s + 15);
  const D = sm16(b, s + 17);
  const nbits = b[s + 19];
  const n = sec5.n;
  const scale = (x) => (R + x * 2 ** E) / 10 ** D;
  const out = new Float32Array(n);

  if (sec5.tmpl === 0) {
    const bits = new Bits(b, dataStart);
    for (let i = 0; i < n; i++) out[i] = scale(nbits ? bits.read(nbits) : 0);
    return out;
  }
  if (sec5.tmpl !== 3 && sec5.tmpl !== 2) throw new Error(`data template 5.${sec5.tmpl} not supported`);

  const missingMgmt = b[s + 22];
  if (missingMgmt !== 0) throw new Error('missing-value management not supported');
  const NG = b.readUInt32BE(s + 31);
  const widthRef = b[s + 35];
  const widthBits = b[s + 36];
  const lenRef = b.readUInt32BE(s + 37);
  const lenInc = b[s + 41];
  const lastLen = b.readUInt32BE(s + 42);
  const lenBits = b[s + 46];
  let order = 0, extra = 0;
  if (sec5.tmpl === 3) { order = b[s + 47]; extra = b[s + 48]; }

  let p = dataStart;
  let ival1 = 0, ival2 = 0, minsd = 0;
  if (order > 0) {
    ival1 = smN(b, p, extra); p += extra;
    if (order === 2) { ival2 = smN(b, p, extra); p += extra; }
    minsd = smN(b, p, extra); p += extra;
  }
  const bits = new Bits(b, p);
  const refs = new Array(NG), widths = new Array(NG), lens = new Array(NG);
  for (let g = 0; g < NG; g++) refs[g] = bits.read(nbits);
  bits.align();
  for (let g = 0; g < NG; g++) widths[g] = widthRef + bits.read(widthBits);
  bits.align();
  for (let g = 0; g < NG; g++) lens[g] = lenRef + bits.read(lenBits) * lenInc;
  lens[NG - 1] = lastLen;
  bits.align();

  const x = new Float64Array(n);
  let k = 0;
  for (let g = 0; g < NG; g++) {
    const w = widths[g], r = refs[g];
    for (let i = 0; i < lens[g] && k < n; i++) x[k++] = r + (w ? bits.read(w) : 0);
  }
  if (order === 1) {
    x[0] = ival1;
    for (let i = 1; i < n; i++) x[i] = x[i] + minsd + x[i - 1];
  } else if (order === 2) {
    x[0] = ival1; x[1] = ival2;
    for (let i = 2; i < n; i++) x[i] = x[i] + minsd + 2 * x[i - 1] - x[i - 2];
  }
  for (let i = 0; i < n; i++) out[i] = scale(x[i]);
  return out;
}
