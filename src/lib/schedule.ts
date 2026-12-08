import { hashString, seededShuffle } from './shuffle';
import type {
  Category,
  Kind,
  LangCode,
  Rules,
  Slot,
  StationConfig,
  StationState,
  VideoId,
} from './types';

export interface ScheduleInput {
  id: VideoId;
  channelId: string;
  kind?: Kind;
  lang?: LangCode;
  category?: Category;
  durationSec: number;
  publishedAt: string;
  firstSeenAt: string;
  eligible: boolean;
}

export type ScheduleRules = Pick<Rules, 'horizonHours' | 'lockMinutes' | 'newUploadWindowDays'>;

export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export const emptyState = (): StationState => ({ cycleIndex: 0, remaining: [], aired: [] });

type StationItem = Pick<ScheduleInput, 'channelId' | 'kind' | 'lang' | 'category'>;

/** Does this video belong on this station? Every field the station's `match` sets must agree. */
export function stationIncludes(station: Pick<StationConfig, 'match'>, item: StationItem): boolean {
  const m = station.match;
  if (m.channels && !m.channels.includes(item.channelId)) return false;
  if (m.kind && (item.kind ?? 'song') !== m.kind) return false;
  if (m.lang && item.lang !== m.lang) return false;
  if (m.category && (item.category ?? 'general') !== m.category) return false;
  return true;
}

export const slotEnd = (s: Slot): number => s.start + s.dur * 1000;

/** What a station plays: its match rules and order (key order doesn't matter). */
export function stationSignature(station: Pick<StationConfig, 'match' | 'order'>): string {
  const m = station.match;
  return JSON.stringify({
    kind: m.kind ?? null,
    lang: m.lang ?? null,
    category: m.category ?? null,
    channels: m.channels ? [...m.channels].sort() : null,
    order: station.order ?? 'shuffle',
  });
}

export function cycleOrder(
  stationId: string,
  cycleIndex: number,
  ids: readonly VideoId[],
): VideoId[] {
  return seededShuffle([...ids].sort(), hashString(`${stationId}:${cycleIndex}`));
}

/** Serials: oldest upload first, so episodes play in the order she published them. */
export function uploadOrder(
  items: readonly Pick<ScheduleInput, 'id' | 'publishedAt'>[],
): VideoId[] {
  return [...items]
    .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt) || a.id.localeCompare(b.id))
    .map((v) => v.id);
}

export function fallbackOrderFor(stationId: string, ids: readonly VideoId[]): VideoId[] {
  return seededShuffle([...ids].sort(), hashString(`${stationId}:fallback`));
}

/**
 * Extend a station's absolute-time schedule up to now + horizon.
 * Pure: never mutates its inputs.
 *
 * - Slots that already started (or start before now + lockMinutes) are never rewritten,
 *   so adding songs never changes what is playing now.
 * - Kept slots whose video became ineligible are dropped and the following future
 *   slots are re-packed so the schedule stays contiguous.
 * - New uploads (published and first seen within newUploadWindowDays, not yet aired this cycle)
 *   jump the queue.
 * - Otherwise each cycle is a seeded shuffle of all eligible songs (same for everyone), or, for
 *   `order: "oldest-first"` stations (serials), the upload order.
 * - If the station's definition changed (config edit: other languages, other order), everything
 *   after the locked window is planned afresh from the new song list.
 */
export function buildSchedule(
  station: StationConfig,
  catalog: readonly ScheduleInput[],
  prevSlots: readonly Slot[],
  prevState: StationState,
  now: number,
  rules: ScheduleRules,
): { slots: Slot[]; state: StationState } {
  const sig = stationSignature(station);
  const redefined = prevState.sig !== sig;
  const state: StationState = {
    cycleIndex: prevState.cycleIndex,
    remaining: redefined ? [] : [...prevState.remaining],
    aired: redefined ? [] : [...prevState.aired],
    sig,
  };
  const eligible = catalog.filter((v) => v.eligible && stationIncludes(station, v));
  const byId = new Map(eligible.map((v) => [v.id, v]));
  const historyFrom = now - HOUR;

  // Nothing to play (any more): no slots, so the station shows "coming soon".
  if (eligible.length === 0) return { slots: [], state };

  const lockUntil = now + rules.lockMinutes * 60_000;

  // 1) keep history + every still-eligible planned slot; re-pack future ones contiguously.
  //    (Future slots are kept, not regenerated, so per-cycle state stays consistent.)
  const keep: Slot[] = [];
  for (const s of prevSlots) {
    if (!(slotEnd(s) > historyFrom && byId.has(s.id))) continue;
    const prev = keep[keep.length - 1];
    if (prev && s.start >= now && s.start !== slotEnd(prev)) {
      keep.push({ ...s, start: slotEnd(prev) });
    } else {
      keep.push({ ...s });
    }
  }
  const locked = keep.filter((s) => s.start < lockUntil);
  const ordered = station.order === 'oldest-first';
  const serialOrder = ordered ? uploadOrder(eligible) : [];

  // Clean state of ids that are no longer eligible.
  state.remaining = state.remaining.filter((id) => byId.has(id));

  // Something new to play (an upload, or a song that is playable again) that the plan doesn't
  // know about yet: re-plan after the lock, so it joins this pass instead of waiting until the
  // planned two days have run out. A redefined station is re-planned the same way.
  const known = new Set([...keep.map((s) => s.id), ...state.remaining, ...state.aired]);
  const grown = eligible.some((v) => !known.has(v.id));
  const replan = redefined || grown;
  const planned = replan ? [] : keep.filter((s) => s.start >= lockUntil);
  const keptIds = new Set([...locked, ...planned].map((s) => s.id));
  if (replan) {
    if (ordered) {
      // Carry on through the stories in upload order from the one on air.
      const last = locked[locked.length - 1];
      const at = last ? serialOrder.indexOf(last.id) : -1;
      state.aired = serialOrder.slice(0, at + 1);
      state.remaining = serialOrder.slice(at + 1);
    } else {
      // A fresh shuffled pass (songs heard just now go to its end; see below).
      state.remaining = [];
      state.aired = redefined ? [] : state.aired;
    }
  }

  // 2) priority queue: fresh uploads, newest first, inserted right after the locked window.
  const windowMs = rules.newUploadWindowDays * DAY;
  const newIds = eligible
    .filter(
      (v) =>
        !ordered &&
        // (on a re-plan only what is new to this plan: last week's uploads already had their turn)
        (!replan || !known.has(v.id)) &&
        now - Date.parse(v.firstSeenAt) < windowMs &&
        now - Date.parse(v.publishedAt) < windowMs &&
        !state.aired.includes(v.id) &&
        !keptIds.has(v.id),
    )
    .sort(
      (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.id.localeCompare(b.id),
    )
    .map((v) => v.id);

  const out: Slot[] = [...locked];
  const lastLocked = locked[locked.length - 1];
  let cursor = lastLocked ? slotEnd(lastLocked) : Math.floor(now / 1000) * 1000;
  for (const id of newIds) {
    const item = byId.get(id) as ScheduleInput;
    out.push({ id, start: cursor, dur: item.durationSec });
    cursor += item.durationSec * 1000;
    state.aired.push(id);
    state.remaining = state.remaining.filter((r) => r !== id);
  }
  for (const s of planned) {
    out.push({ ...s, start: cursor });
    cursor += s.dur * 1000;
  }

  const horizon = now + rules.horizonHours * HOUR;
  const eligibleIds = eligible.map((v) => v.id);
  let lastId = out[out.length - 1]?.id;
  let freshPass = replan && !ordered; // the first pass of a re-plan keeps just-heard songs back
  let guard = 0;

  // 3) cycle queue: seeded shuffle per cycle, extended up to the horizon.
  while (cursor < horizon) {
    if (++guard > 1_000_000) throw new Error('buildSchedule: runaway loop');
    if (state.remaining.length === 0) {
      state.cycleIndex += 1;
      const order = ordered
        ? [...serialOrder]
        : cycleOrder(station.id, state.cycleIndex, eligibleIds);
      if (freshPass) {
        state.remaining = recentLater(order, out);
        freshPass = false;
      } else {
        if (!ordered && order.length > 1 && order[0] === lastId) {
          [order[0], order[1]] = [order[1] as VideoId, order[0] as VideoId];
        }
        state.remaining = order;
      }
      state.aired = [];
    }
    const id = state.remaining.shift();
    const item = id ? byId.get(id) : undefined;
    if (!id || !item) continue;
    out.push({ id, start: cursor, dur: item.durationSec });
    state.aired.push(id);
    cursor += item.durationSec * 1000;
    lastId = id;
  }
  return { slots: out, state };
}

/**
 * The first pass after a re-plan shouldn't repeat what was just heard: the songs of the last few
 * slots (up to half the pass) go to its end, in their shuffled order. (Only after a re-plan:
 * doing it at every pass would freeze which songs are in which half.)
 */
function recentLater(order: VideoId[], before: readonly Slot[]): VideoId[] {
  const k = Math.floor(order.length / 2);
  const recent = new Set<VideoId>();
  for (let i = before.length - 1; i >= 0 && recent.size < k; i--) {
    const id = (before[i] as Slot).id;
    if (order.includes(id)) recent.add(id);
  }
  return [...order.filter((id) => !recent.has(id)), ...order.filter((id) => recent.has(id))];
}
