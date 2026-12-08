import { describe, expect, it } from 'vitest';
import {
  buildSchedule,
  cycleOrder,
  emptyState,
  slotEnd,
  uploadOrder,
  type ScheduleInput,
} from '../../src/lib/schedule';
import type { Slot, StationConfig } from '../../src/lib/types';

const station: StationConfig = {
  id: 'all',
  freq: '88.5',
  label: { en: 'All', te: 'అన్ని' },
  short: { en: 'ALL', te: 'అన్ని' },
  match: {},
};
const rules = { horizonHours: 6, lockMinutes: 10, newUploadWindowDays: 7 };
const NOW = Date.UTC(2026, 10, 19, 12, 0, 0);
const OLD = new Date(0).toISOString();
const HOUR = 3_600_000;

const song = (id: string, dur = 200, extra: Partial<ScheduleInput> = {}): ScheduleInput => ({
  id,
  channelId: 'UCx',
  durationSec: dur,
  publishedAt: '2026-01-01T00:00:00.000Z',
  firstSeenAt: OLD,
  eligible: true,
  ...extra,
});
const catalog = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => song(id, 180 + i * 17));

function expectContiguous(slots: Slot[]) {
  for (let i = 1; i < slots.length; i++) {
    expect(slots[i]!.start).toBe(slotEnd(slots[i - 1]!));
  }
}

describe('buildSchedule', () => {
  it('produces contiguous slots that cover now..horizon', () => {
    const { slots } = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    expectContiguous(slots);
    expect(slots[0]!.start).toBeLessThanOrEqual(NOW);
    expect(slotEnd(slots[slots.length - 1]!)).toBeGreaterThanOrEqual(NOW + 6 * 3_600_000);
  });

  it('plays each song exactly once per cycle and shuffles the next cycle differently', () => {
    const { slots } = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const n = catalog.length;
    const c1 = slots.slice(0, n).map((s) => s.id);
    const c2 = slots.slice(n, 2 * n).map((s) => s.id);
    expect(new Set(c1).size).toBe(n);
    expect(new Set(c2).size).toBe(n);
    expect(c2).not.toEqual(c1);
  });

  it('never repeats a song back-to-back across cycle boundaries', () => {
    const { slots } = buildSchedule(station, catalog, [], emptyState(), NOW, {
      ...rules,
      horizonHours: 200,
    });
    for (let i = 1; i < slots.length; i++) expect(slots[i]!.id).not.toBe(slots[i - 1]!.id);
  });

  it('is deterministic for the same inputs', () => {
    const a = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const b = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    expect(a).toEqual(b);
    expect(cycleOrder('all', 3, ['x', 'y', 'z'])).toEqual(cycleOrder('all', 3, ['z', 'y', 'x']));
  });

  it('is stable when re-run later: slots before lockUntil never change', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const later = NOW + 30 * 60_000;
    const second = buildSchedule(station, catalog, first.slots, first.state, later, rules);
    const lockUntil = later + 10 * 60_000;
    const before = first.slots.filter((s) => s.start < lockUntil && slotEnd(s) > later - 3_600_000);
    for (const s of before) expect(second.slots).toContainEqual(s);
    expectContiguous(second.slots);
    // re-running at the same time is a no-op
    const third = buildSchedule(station, catalog, second.slots, second.state, later, rules);
    expect(third.slots).toEqual(second.slots);
  });

  it('inserts a new upload right after the locked window without touching locked slots', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const later = NOW + 5 * 60_000;
    const fresh = song('NEW', 240, {
      firstSeenAt: new Date(later).toISOString(),
      publishedAt: new Date(later).toISOString(),
    });
    const second = buildSchedule(
      station,
      [...catalog, fresh],
      first.slots,
      first.state,
      later,
      rules,
    );
    const lockUntil = later + 10 * 60_000;
    const locked = second.slots.filter((s) => s.start < lockUntil);
    for (const s of locked) expect(first.slots).toContainEqual(s);
    const firstPostLock = second.slots.find((s) => s.start >= lockUntil);
    expect(firstPostLock?.id).toBe('NEW');
    expectContiguous(second.slots);
    // ...and it doesn't come round again for at least half a pass
    const idx = second.slots.findIndex((s) => s.id === 'NEW');
    const rest = second.slots.slice(idx + 1, idx + 1 + Math.floor((catalog.length + 1) / 2));
    expect(rest.map((s) => s.id)).not.toContain('NEW');
  });

  it('drops ineligible videos from future slots and re-packs the gap', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const victim = first.slots.find((s) => s.start > NOW + 3_600_000)!.id;
    const cat2 = catalog.map((c) => (c.id === victim ? { ...c, eligible: false } : c));
    const later = NOW + 60_000;
    const second = buildSchedule(station, cat2, first.slots, first.state, later, rules);
    expect(second.slots.filter((s) => s.start >= later).map((s) => s.id)).not.toContain(victim);
    expectContiguous(second.slots.filter((s) => s.start >= later));
  });

  it('has no slots (coming soon) once nothing is eligible any more', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const res = buildSchedule(station, [], first.slots, first.state, NOW, rules);
    expect(res.slots).toEqual([]);
  });

  it('a new upload joins the current pass, not the one after the planned two days', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const later = NOW + HOUR;
    // published long ago (no queue-jump), first seen now: it must still come round soon
    const added = [...catalog, song('new1', 200, { publishedAt: '2020-01-01T00:00:00Z' })];
    const res = buildSchedule(station, added, first.slots, first.state, later, rules);
    const firstPlay = res.slots.find((s) => s.id === 'new1');
    expect(firstPlay).toBeDefined();
    expect(firstPlay!.start - later).toBeLessThan(2 * HOUR);
    // and the slots before the lock are untouched
    const lock = later + rules.lockMinutes * 60_000;
    expect(res.slots.filter((s) => s.start < lock)).toEqual(
      first.slots.filter((s) => s.start < lock && s.start + s.dur * 1000 > later - HOUR),
    );
  });

  it('a new story on an oldest-first station plays in this pass, after the one on air', () => {
    const serial: StationConfig = { ...station, id: 'st', order: 'oldest-first' };
    const eps = ['e1', 'e2', 'e3'].map((id, i) =>
      song(id, 600, { publishedAt: `2024-01-0${i + 1}T00:00:00Z` }),
    );
    const first = buildSchedule(serial, eps, [], emptyState(), NOW, rules);
    const later = NOW + 5 * 60_000; // e1 is on air
    const e4 = song('e4', 600, { publishedAt: '2024-01-04T00:00:00Z' });
    const res = buildSchedule(serial, [...eps, e4], first.slots, first.state, later, rules);
    const ids = res.slots.map((s) => s.id);
    expect(ids.slice(0, 5)).toEqual(['e1', 'e2', 'e3', 'e4', 'e1']);
  });

  it('later passes are shuffled afresh (not the same halves every time)', () => {
    const { slots } = buildSchedule(station, catalog, [], emptyState(), NOW, {
      ...rules,
      horizonHours: 48,
    });
    const n = catalog.length;
    const halves = new Set<string>();
    for (let k = 0; (k + 1) * n <= slots.length && k < 20; k++)
      halves.add(
        slots
          .slice(k * n, k * n + n / 2)
          .map((s) => s.id)
          .sort()
          .join(),
      );
    expect(halves.size).toBeGreaterThan(3);
  });

  it('a re-planned pass does not repeat a song that was just played', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const later = NOW + HOUR;
    const added = [...catalog, song('new2', 200, { publishedAt: '2020-01-01T00:00:00Z' })];
    const res = buildSchedule(station, added, first.slots, first.state, later, rules);
    const n = added.length;
    // the songs around the re-plan: what was on air or locked, then the first re-planned pass
    const lock = later + rules.lockMinutes * 60_000;
    const firstNew = res.slots.findIndex((s) => s.start >= lock);
    const onAir = res.slots.findIndex((s) => s.start + s.dur * 1000 > later);
    for (let i = onAir; i < firstNew; i++) {
      const id = res.slots[i]!.id;
      const again = res.slots.findIndex((s, j) => j > i && s.id === id);
      if (again > 0) expect(again - i, id).toBeGreaterThanOrEqual(Math.floor(n / 2));
    }
  });

  it('respects station channel filters', () => {
    const st: StationConfig = { ...station, id: 'ch2', match: { channels: ['UCother'] } };
    const res = buildSchedule(
      st,
      [...catalog, song('o1', 200, { channelId: 'UCother' })],
      [],
      emptyState(),
      NOW,
      rules,
    );
    expect(new Set(res.slots.map((s) => s.id))).toEqual(new Set(['o1']));
  });

  it('only schedules what matches the station (kind, language, category)', () => {
    const st: StationConfig = {
      ...station,
      id: 'bhakti',
      match: { kind: 'song', category: 'bhakti' },
    };
    const mixed = [
      song('b1', 200, { category: 'bhakti', lang: 'te' }),
      song('b2', 200, { category: 'bhakti', lang: 'en' }),
      song('g1', 200, { category: 'general' }),
      song('k1', 200, { kind: 'katha', category: 'bhakti' }),
    ];
    const res = buildSchedule(st, mixed, [], emptyState(), NOW, rules);
    expect(new Set(res.slots.map((s) => s.id))).toEqual(new Set(['b1', 'b2']));
  });

  it('a newly found OLD upload does not jump the queue', () => {
    const first = buildSchedule(station, catalog, [], emptyState(), NOW, rules);
    const later = NOW + 5 * 60_000;
    // first seen now (e.g. an old Short the radio could not see before), but published long ago
    const backfill = song('OLDSHORT', 120, { firstSeenAt: new Date(later).toISOString() });
    const second = buildSchedule(
      station,
      [...catalog, backfill],
      first.slots,
      first.state,
      later,
      rules,
    );
    const firstPostLock = second.slots.find((s) => s.start >= later + 10 * 60_000);
    expect(firstPostLock?.id).not.toBe('OLDSHORT');
  });
});

describe('oldest-first stations (serials)', () => {
  const katha: StationConfig = {
    ...station,
    id: 'katha',
    match: { kind: 'katha' },
    order: 'oldest-first',
  };
  const eps = [3, 1, 4, 2].map((n) =>
    song(`ep${n}`, 300, {
      kind: 'katha',
      publishedAt: `2026-0${n}-01T00:00:00.000Z`,
      firstSeenAt: new Date(NOW).toISOString(), // new uploads still play in order
    }),
  );

  it('plays episodes in the order she uploaded them, then starts again', () => {
    expect(uploadOrder(eps)).toEqual(['ep1', 'ep2', 'ep3', 'ep4']);
    const { slots } = buildSchedule(katha, eps, [], emptyState(), NOW, {
      ...rules,
      horizonHours: 1,
    });
    expect(slots.slice(0, 8).map((s) => s.id)).toEqual([
      'ep1',
      'ep2',
      'ep3',
      'ep4',
      'ep1',
      'ep2',
      'ep3',
      'ep4',
    ]);
    expectContiguous(slots);
  });
});
