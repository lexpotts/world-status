// Lines around a giant planet's magnetic bubble and the shock ahead of it. Sizes and shapes: saturn.ts and uranus.ts.
import { add, cross, fromLonLat, outline, toLonLatAlt, unit, type Vec } from './geomagnetic';
import type { Drawing, LL } from './giants';

type RGBA4 = [number, number, number, number];
const EDGE: RGBA4 = [90, 180, 255, 190], SHOCK: RGBA4 = [255, 170, 90, 80];
export const BUBBLE_LEGEND = '<span><i style="background:rgb(90,180,255)"></i>edge of the magnetic bubble</span><span><i style="background:rgb(255,170,90)"></i>bow shock</span>';
/** `edge` and `shock` give the distance (planet radii) at an angle from the sun; `sun` is where it's overhead; `tail` is where to stop behind the planet. */
export function bubbleDrawing(edge: (theta: number) => number, shock: (theta: number) => number, sun: LL, tail: number): Drawing {
  const x = fromLonLat(...sun), e1 = unit(cross([0, 0, 1], x)), e2 = cross(x, e1);
  const at = (a: number, rho: number, az: number): Vec => toLonLatAlt(add(add([x[0] * a, x[1] * a, x[2] * a], e1, rho * Math.cos(az)), e2, rho * Math.sin(az)));
  const space: NonNullable<Drawing['space']> = [];
  const shell = (o: LL[], color: RGBA4, ribs: number, width: number) => {
    for (let i = 0; i < ribs; i++) space.push({ path: o.map(([a, r]) => at(a, r, (i / ribs) * 2 * Math.PI)), color, width });
    for (let i = 10; i < o.length; i += 10) space.push({ path: Array.from({ length: 49 }, (_, k) => at(...o[i], (k / 48) * 2 * Math.PI)), color, width: width * 0.8 });
  };
  shell(outline(edge, tail), EDGE, 12, 1.5);
  shell(outline(shock, tail), SHOCK, 8, 1);
  return { space };
}
