// Depth handling for deck.gl layers drawn interleaved with MapLibre (see notes in docs/NOTES.md).
/**
 * Stop z-fighting. Two separate causes:
 *  1. Overlay vs overlay: in interleaved mode every deck layer writes depth with "less-or-equal",
 *     so things lying exactly on the surface (fires, quakes, night shading, icons, overlapping
 *     circles within one layer) fight pixel by pixel. Surface layers therefore don't write depth
 *     and stack in draw order instead.
 *  2. Overlay vs globe: MapLibre and deck.gl each compute the surface depth in 32-bit floats along
 *     different math paths, so a point "on" the ground lands a hair in front of or behind the globe,
 *     flipping as the camera moves. deck's own polygon offset would fix this, but its MapLibre bridge
 *     resets it (depthBias: 0). We set a GPU depth bias instead: the constant term is in units of the
 *     depth buffer's resolution and the slope term grows at grazing angles (globe edge, tilted views),
 *     so it adapts to the precision available. Measured: flicker drops to the no-depth-test floor
 *     (tilted view ~28k → ~1.3k changing pixels per 0.02° rotation) without the far side showing.
 *  3. Marker shape: see stackFlat (screen-sized circles drawn as billboards).
 * Satellites are genuinely at altitude and keep normal depth.
 */
export const IN_3D = /^(sat-(?!trails)|sun-plane|field-lines:space|planet-field:space|planet-moon[\w-]*:space|planet-extra[\w-]*:space|magnetosphere)/; // satellites; the Sun's image sheet; field lines; moons; Saturn's bubble and gas
export const FLAT_PARAMS = { depthWriteEnabled: false, depthBias: -128, depthBiasSlopeScale: -4 };
export function stackFlat<T extends { id: string; props: any; clone: (p: any) => T }>(layers: T[]): T[] {
  return layers.map((l) => {
    if (IN_3D.test(l.id)) return l;
    const extra: Record<string, unknown> = { parameters: { ...(l.props.parameters ?? {}), ...FLAT_PARAMS } };
    // Screen-sized circles in deck's default (flat) mode offset their corners along the globe's 3D
    // axes, not the curved surface, so away from the view center they slice into the sphere and get
    // half-hidden — the worst flicker (quakes). Billboard mode pins the marker's depth to the surface
    // in front of it and hides far-side markers with an exact ray-vs-sphere test instead.
    if ((l.constructor as any)?.layerName === 'ScatterplotLayer') extra.billboard = true;
    return l.clone(extra);
  });
}
