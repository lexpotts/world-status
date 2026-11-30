import type { LayerDef } from './types';

/**
 * Why a layer can't show the selected moment, or null if it can.
 * `time` is the selected historical time (null = live); `now` is injectable for tests.
 */
export function unavailableAt(def: LayerDef, time: Date | null, now = Date.now()): string | null {
  if (!time) return null;
  if (def.liveOnly) return 'live only';
  if (def.historyLimitMs && now - time.getTime() > def.historyLimitMs) return 'no data this far back';
  if (def.historyStart && time.getTime() < Date.parse(def.historyStart)) return `no data before ${def.historyStart.slice(0, 10)}`;
  return null;
}
