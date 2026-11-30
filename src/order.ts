// User-chosen draw order of layers. Orders are lists of layer ids, bottom → top.

/**
 * Merge a saved order with the current default order. Ids the saved order doesn't know (layers
 * added since) go in at their default place: just above the nearest layer below them by default.
 * Ids that no longer exist are dropped.
 */
export function mergeOrder(saved: readonly string[] | undefined, defaults: readonly string[]): string[] {
  const known = new Set(defaults);
  const out = (saved ?? []).filter((id, i, a) => known.has(id) && a.indexOf(id) === i);
  const have = new Set(out);
  defaults.forEach((id, i) => {
    if (have.has(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.indexOf(defaults[j]);
      if (k >= 0) { at = k + 1; break; }
    }
    out.splice(at, 0, id);
    have.add(id);
  });
  return out;
}

/**
 * Apply a new top → bottom sequence of the visible layers (the legend) to the full order. The
 * visible layers keep the same slots in the full list, refilled in the new sequence, so hidden
 * layers stay where they were relative to everything else.
 */
export function applyVisibleOrder(order: readonly string[], topToBottom: readonly string[]): string[] {
  const visible = new Set(topToBottom);
  const bottomUp = [...topToBottom].reverse();
  let k = 0;
  return order.map((id) => (visible.has(id) ? bottomUp[k++] : id));
}

/** Move one visible layer up (+1) or down (-1) among the visible ones, top → bottom. */
export function nudge(topToBottom: readonly string[], id: string, dir: 1 | -1): string[] {
  const out = [...topToBottom];
  const i = out.indexOf(id), j = i - dir;
  if (i < 0 || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
