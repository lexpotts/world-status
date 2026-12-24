// Asteroids passing close to Earth, from JPL's close-approach service (free, no key).
const DAY = 86400_000, AU_LD = 149_597_870.7 / 384_400;
export const passesUrl = (t) => `https://ssd-api.jpl.nasa.gov/cad.api?date-min=${new Date(t - 7 * DAY).toISOString().slice(0, 10)}&date-max=${new Date(t + 30 * DAY).toISOString().slice(0, 10)}&dist-max=0.01285&sort=date&fullname=true&diameter=true`;
/** Size in meters from brightness H, if it reflects a quarter or a twentieth of the light: the usual span. */
export const sizeFromH = (h) => [0.25, 0.05].map((p) => +((1329e3 / Math.sqrt(p)) * 10 ** (-h / 5)).toPrecision(2));
export function parsePasses(j) {
  if (!j?.signature) throw new Error('JPL close approaches: unexpected answer');
  const f = j.fields ?? [], at = (r, k) => r[f.indexOf(k)];
  return (j.data ?? []).map((r) => {
    const km = parseFloat(at(r, 'diameter')), h = parseFloat(at(r, 'h')), t = Date.parse(`${at(r, 'cd').replace(/-/g, ' ')} UTC`);
    return { name: (at(r, 'fullname') ?? at(r, 'des')).trim().replace(/^\((.*)\)$/, '$1'), t, ld: +(at(r, 'dist') * AU_LD).toFixed(3), kms: +(+at(r, 'v_rel')).toFixed(1),
      sizeM: km > 0 ? [Math.round(km * 1000), Math.round(km * 1000)] : Number.isFinite(h) ? sizeFromH(h) : null };
  }).filter((r) => Number.isFinite(r.t) && r.sizeM);
}
