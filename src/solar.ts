/** Point on Earth where the Sun is straight overhead (good to ~0.01°). */
export function subsolar(d: Date) {
  const rad = Math.PI / 180;
  const n = d.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = (357.528 + 0.9856003 * n) * rad;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  let lon = (ra / rad - gmst) % 360;
  if (lon < -180) lon += 360;
  if (lon > 180) lon -= 360;
  return { lat: dec / rad, lon };
}
