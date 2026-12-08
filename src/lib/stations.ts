// The station lineup comes from config/stations.json; these helpers order and step through it.
import type { LangCode, StationConfig } from './types';

export const LANG_NATIVE: Record<LangCode, string> = {
  te: 'తెలుగు',
  hi: 'हिन्दी',
  en: 'English',
  es: 'Español',
  fr: 'Français',
};

/** The two halves of the dial: song stations, then story stations. */
export type Band = 'songs' | 'stories';
export const BANDS: readonly Band[] = ['songs', 'stories'];
export const bandOf = (s: Pick<StationConfig, 'match'>): Band =>
  s.match.kind === 'katha' ? 'stories' : 'songs';

/** The station with this id, or one that used to have it (saved choices, old shared links). */
export function findStation(
  stations: readonly StationConfig[],
  id: string | undefined,
): StationConfig | undefined {
  if (!id) return undefined;
  return stations.find((s) => s.id === id) ?? stations.find((s) => s.aliases?.includes(id));
}

/** Stations in dial (frequency) order. */
export function dialOrder(stations: readonly StationConfig[]): StationConfig[] {
  return [...stations].sort((a, b) => Number(a.freq) - Number(b.freq));
}

/**
 * Next station on the dial in direction `delta` (wraps around). Stations for which
 * `isEmpty` is true are skipped, unless every station is empty.
 */
export function stepStation(
  order: readonly StationConfig[],
  currentId: string | undefined,
  delta: number,
  isEmpty: (id: string) => boolean = () => false,
): StationConfig | undefined {
  const n = order.length;
  if (!n) return undefined;
  const dir = delta < 0 ? -1 : 1;
  const steps = Math.max(1, Math.abs(Math.trunc(delta)));
  let i = order.findIndex((s) => s.id === currentId);
  if (i < 0) i = dir > 0 ? -1 : 0;
  const anyFull = order.some((s) => !isEmpty(s.id));
  for (let k = 0; k < steps; k++) {
    for (let tries = 0; tries < n; tries++) {
      i = (((i + dir) % n) + n) % n;
      if (!anyFull || !isEmpty((order[i] as StationConfig).id)) break;
    }
  }
  return order[i];
}
