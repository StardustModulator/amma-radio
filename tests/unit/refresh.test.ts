import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refresh } from '../../scripts/refresh';
import { exportPublic } from '../../scripts/export-public';
import type { CatalogItem, HealthFile, ScheduleFile, StationsConfig } from '../../src/lib/types';

const fx = (name: string) => readFileSync(join(__dirname, '../fixtures', name), 'utf8');
const CH = 'UC6ygpyydpFHCJK_KiXRUVNQ';
const NOW = Date.UTC(2026, 10, 19, 12, 0, 0);
const HOUR = 3_600_000;
const STATION_IDS = [
  'bhakti',
  'telugu',
  'hindi',
  'english',
  'spanish',
  'french',
  'stories-te',
  'stories-hi',
  'stories-en',
  'stories-es',
  'stories-fr',
];

function makeRoot(channels: { id: string }[] = [{ id: CH }], edit?: (c: StationsConfig) => void) {
  const root = mkdtempSync(join(tmpdir(), 'radio-'));
  mkdirSync(join(root, 'config'));
  const base = JSON.parse(
    readFileSync(join(__dirname, '../../config/stations.json'), 'utf8'),
  ) as StationsConfig;
  base.channels = channels.map((c) => ({
    ...c,
    label: { en: 'X', te: 'ఎక్స్' },
    kind: 'song',
    language: 'auto',
    defaultLanguage: 'te',
  }));
  edit?.(base);
  writeFileSync(join(root, 'config/stations.json'), JSON.stringify(base));
  return root;
}

const res = (body: string, status = 200) => new Response(status === 200 ? body : null, { status });

interface MockOpts {
  oembed?: Record<string, number>;
  /** HEAD /shorts/<id>: 200 = Short, 303 = not, 'throw' = network error */
  shortsProbe?: number | 'throw';
  /** HTTP status of the UUSH (Shorts) playlist, default 200 */
  shortsPlaylist?: number;
}

function mockFetch(o: MockOpts = {}) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    if (url.includes('/feeds/videos.xml')) return res(fx('rss.xml'));
    if (url.includes('/oembed')) {
      const id = decodeURIComponent(url).split('v=')[1]?.split('&')[0] ?? '';
      return res('{}', o.oembed?.[id] ?? 200);
    }
    if (url.includes('/shorts/')) {
      if (o.shortsProbe === 'throw') throw new Error('network down');
      return res('', o.shortsProbe ?? 303);
    }
    if (url.includes('/playlistItems') && url.includes('playlistId=UUSH'))
      return res(fx('api-shorts.json'), o.shortsPlaylist ?? 200);
    if (url.includes('/playlistItems')) return res(fx('api-playlist.json'));
    if (url.includes('/videos?')) return res(fx('api-videos.json'));
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fn, calls };
}

/** yt-dlp: channel tabs, and per-video metadata for Shorts. */
const SHORT_INFO: Record<string, object> = {
  vidSHORT045: { id: 'vidSHORT045', title: 'a short', duration: 45, timestamp: 1763460000 },
  vidSHSONG01: {
    id: 'vidSHSONG01',
    title: 'శ్రీ బాలా #shorts',
    duration: 120,
    description: 'Sri Bala Tripura Sundari Devi Bhakthi Geetham',
    timestamp: 1763540000,
  },
};
const execOk = async (_cmd: string, args: string[]) => {
  const url = args[args.length - 1] ?? '';
  if (url.includes('watch?v=')) return JSON.stringify(SHORT_INFO[url.split('v=')[1] ?? ''] ?? {});
  return url.endsWith('/shorts') ? fx('shorts-tab.json') : fx('videos-tab.json');
};
const execFail = async () => {
  throw new Error('Sign in to confirm you’re not a bot');
};

const read = <T>(root: string, f: string) => JSON.parse(readFileSync(join(root, f), 'utf8')) as T;
const catalogById = (root: string) =>
  Object.fromEntries(read<CatalogItem[]>(root, 'data/catalog.json').map((c) => [c.id, c]));
const slotIds = (root: string, st: string) =>
  new Set(read<ScheduleFile>(root, 'data/schedule.json').stations[st]!.slots.map((s) => s.id));

describe('refresh (integration, mocked network)', () => {
  it('keyless: lists Videos AND Shorts, plays song-length Shorts, skips teasers', async () => {
    const root = makeRoot();
    const { fn } = mockFetch({ oembed: { vidNOEMBED1: 401 } });
    const r = await refresh({ root, now: NOW, fetch: fn, exec: execOk, log: () => {} });
    expect(r.source[CH]).toBe('ytdlp');
    const by = catalogById(root);
    expect(by.vidNEW00001).toMatchObject({ eligible: true, kind: 'song', lang: 'te' });
    expect(by.vidNEW00001?.publishedAt).toBe('2026-11-19T10:00:00.000Z');
    expect(by.vidSONG0150?.eligible).toBe(true); // on the Videos tab ⇒ not a Short
    expect(by.vidNOEMBED1).toMatchObject({ eligible: false, reason: 'not_embeddable' });
    expect(by.vidUPCOMING).toBeUndefined(); // premiere: added once it has aired
    // Shorts
    expect(by.vidSHSONG01).toMatchObject({
      eligible: true,
      short: true,
      durationSec: 120,
      category: 'bhakti',
      deity: 'devi',
    });
    expect(by.vidSHORT045).toMatchObject({ eligible: false, reason: 'short', short: true });

    const sched = read<ScheduleFile>(root, 'data/schedule.json');
    expect(Object.keys(sched.stations)).toEqual(STATION_IDS);
    expect(sched.stations['stories-te']!.slots).toEqual([]); // nothing yet → "coming soon"
    // Telugu Songs = every Telugu song, devotional ones included; Bhakti = devotional only
    expect(slotIds(root, 'telugu')).toEqual(new Set(['vidNEW00001', 'vidSONG0150', 'vidSHSONG01']));
    expect(slotIds(root, 'bhakti')).toEqual(new Set(['vidSHSONG01']));

    const health = read<HealthFile>(root, 'data/health.json');
    expect(health.channels[0]).toMatchObject({ source: 'ytdlp', listed: 6, onAir: 3 });
    expect(health.channels[0]!.skipped.map((s) => s.reason).sort()).toEqual([
      'not_embeddable',
      'short',
    ]);
    expect(health.stations).toMatchObject({ bhakti: 1, telugu: 3, 'stories-te': 0 });
    expect(health.alerts).toEqual([]);
    expect(readFileSync(join(root, 'radio-alert.md'), 'utf8')).toBe('');

    exportPublic(root, NOW);
    const info = read<{ stations: { id: string }[]; defaultStation: string }>(
      root,
      'public/data/station.json',
    );
    expect(info.stations.map((s) => s.id)).toEqual(STATION_IDS);
    expect(info.defaultStation).toBe('bhakti');
    const min = read<{ id: string }[]>(root, 'public/data/catalog.min.json');
    expect(min.find((m) => m.id === 'vidSHSONG01')).toMatchObject({
      kind: 'song',
      lang: 'te',
      category: 'bhakti',
      deity: 'devi',
    });
    expect(readFileSync(join(root, 'public/data/catalog.min.json'), 'utf8')).not.toContain(
      'vidNOEMBED1',
    );
    expect(existsSync(join(root, 'public/data/health.json'))).toBe(true);
  });

  it('API: reads uploads and the Shorts playlist, sorts by description, never calls yt-dlp', async () => {
    const root = makeRoot();
    const { fn, calls } = mockFetch();
    let execCalled = false;
    const r = await refresh({
      root,
      now: NOW,
      fetch: fn,
      exec: async () => ((execCalled = true), ''),
      apiKey: 'TESTKEY',
      log: () => {},
    });
    expect(r.source[CH]).toBe('api');
    expect(execCalled).toBe(false);
    const by = catalogById(root);
    expect(by.apiSONG0001).toMatchObject({ eligible: true, short: false });
    expect(by.apiSHORT001).toMatchObject({ eligible: false, reason: 'short' });
    expect(by.apiSHSONG01).toMatchObject({
      eligible: true,
      short: true,
      category: 'bhakti', // from the first line of its description
      deity: 'devi',
    });
    expect(by.apiLIVE0001?.reason).toBe('live');
    expect(calls.some((u) => u.includes('playlistId=UU6ygpyydpFHCJK_KiXRUVNQ'))).toBe(true);
    expect(calls.some((u) => u.includes('playlistId=UUSH6ygpyydpFHCJK_KiXRUVNQ'))).toBe(true);
    expect(read<HealthFile>(root, 'data/health.json').channels[0]?.source).toBe('api');
  });

  it('API: re-reads every upload each run, so renames and dates stay correct', async () => {
    const root = makeRoot();
    const { fn } = mockFetch();
    await refresh({ root, now: NOW, fetch: fn, exec: execFail, apiKey: 'K', log: () => {} });
    const catPath = join(root, 'data/catalog.json');
    const cat = read<CatalogItem[]>(root, 'data/catalog.json').map((c) =>
      c.id === 'apiSONG0001'
        ? { ...c, title: 'old name', publishedAt: '2030-01-01T00:00:00.000Z' }
        : c,
    );
    writeFileSync(catPath, JSON.stringify(cat));
    await refresh({ root, now: NOW + HOUR, fetch: fn, exec: execFail, apiKey: 'K', log: () => {} });
    expect(catalogById(root).apiSONG0001).toMatchObject({
      title: 'పాట',
      publishedAt: '2026-11-19T09:00:00.000Z',
      firstSeenAt: new Date(0).toISOString(), // still the first-run backfill
    });
  });

  it('keyless: an upload with no known date is treated as old, not as brand new', async () => {
    const root = makeRoot();
    const { fn } = mockFetch();
    await refresh({ root, now: NOW, fetch: fn, exec: execOk, log: () => {} });
    const withOldShort = async (cmd: string, args: string[]) => {
      const url = args[args.length - 1] ?? '';
      if (url.endsWith('/shorts'))
        return JSON.stringify({ entries: [{ id: 'vidOLDSHORT', title: 'amma', duration: null }] });
      if (url.includes('watch?v=vidOLDSHORT'))
        return JSON.stringify({ id: 'vidOLDSHORT', title: 'amma', duration: 100 });
      return execOk(cmd, args);
    };
    await refresh({ root, now: NOW + HOUR, fetch: fn, exec: withOldShort, log: () => {} });
    // not in the (readable) RSS feed of the latest uploads → older than all of them
    expect(catalogById(root).vidOLDSHORT?.publishedAt).toBe(new Date(0).toISOString());
    // …so it doesn't jump the queue as a new upload; it simply joins the next shuffled pass
    const sched = read<ScheduleFile>(root, 'data/schedule.json');
    const lockEnd = NOW + HOUR + 10 * 60_000;
    const telugu = sched.stations.telugu!.slots.filter((s) => s.start >= lockEnd);
    expect(telugu.some((s) => s.id === 'vidOLDSHORT')).toBe(true);
  });

  it('never drops a short song because the Shorts check failed: it stays pending', async () => {
    const root = makeRoot();
    const { fn } = mockFetch({ shortsPlaylist: 500, shortsProbe: 'throw' });
    await refresh({ root, now: NOW, fetch: fn, exec: execFail, apiKey: 'K', log: () => {} });
    const by = catalogById(root);
    expect(by.apiSHORT001).toBeUndefined(); // 45s, can't tell → retried next run
    expect(by.apiSHSONG01?.eligible).toBe(true); // 120s is a song either way
    const health = read<HealthFile>(root, 'data/health.json');
    expect(Object.keys(health.pending)).toEqual(['apiSHORT001']);
    // still pending a day later → alert + issue text
    await refresh({
      root,
      now: NOW + 25 * HOUR,
      fetch: fn,
      exec: execFail,
      apiKey: 'K',
      log: () => {},
    });
    const later = read<HealthFile>(root, 'data/health.json');
    expect(later.pending.apiSHORT001?.since).toBe(new Date(NOW).toISOString());
    expect(later.alerts.join(' ')).toMatch(/apiSHORT001.*has not reached the radio/);
    expect(readFileSync(join(root, 'radio-alert.md'), 'utf8')).toMatch(/needs attention/);
  });

  it('re-applies changed rules to uploads it already knows', async () => {
    const root = makeRoot();
    const { fn } = mockFetch();
    await refresh({ root, now: NOW, fetch: fn, exec: execOk, log: () => {} });
    expect(catalogById(root).vidSHORT045?.reason).toBe('short');
    const cfgPath = join(root, 'config/stations.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as StationsConfig;
    cfg.rules.shortsSongMinSeconds = 40;
    cfg.rules.minSeconds = 40;
    writeFileSync(cfgPath, JSON.stringify(cfg));
    await refresh({ root, now: NOW + HOUR, fetch: fn, exec: execOk, log: () => {} });
    expect(catalogById(root).vidSHORT045?.eligible).toBe(true);
  });

  it('degrades gracefully: no key + yt-dlp blocked keeps data, then alerts after a day', async () => {
    const root = makeRoot();
    const { fn } = mockFetch();
    await refresh({ root, now: NOW, fetch: fn, exec: execOk, log: () => {} });
    const before = read<CatalogItem[]>(root, 'data/catalog.json');
    const r = await refresh({ root, now: NOW + HOUR, fetch: fn, exec: execFail, log: () => {} });
    expect(r.source[CH]).toBe('rss-only');
    expect(read<CatalogItem[]>(root, 'data/catalog.json').map((c) => c.id)).toEqual(
      before.map((c) => c.id),
    );
    expect(slotIds(root, 'telugu').size).toBeGreaterThan(0);
    expect(r.health.alerts).toEqual([]); // one failed run is not an emergency
    const r2 = await refresh({
      root,
      now: NOW + 26 * HOUR,
      fetch: fn,
      exec: execFail,
      log: () => {},
    });
    expect(r2.health.alerts.join(' ')).toMatch(/Could not read the uploads/);
    expect(r2.health.channels[0]?.lastListedAt).toBe(new Date(NOW).toISOString());
  });

  it('skips discovery without failing when no channel IDs are configured', async () => {
    const root = makeRoot([{ id: '{{CHANNEL_ID_1}}' }]);
    const { fn, calls } = mockFetch();
    const r = await refresh({ root, now: NOW, fetch: fn, exec: execFail, log: () => {} });
    expect(calls).toEqual([]);
    expect(r.warnings.join(' ')).toMatch(/No real channel IDs/);
    exportPublic(root, NOW);
  });

  it('playlists and overrides can force how videos are sorted', async () => {
    const root = makeRoot([{ id: CH }], (cfg) => {
      cfg.playlists = [
        { id: 'PLbhaktiTE1234567', label: { en: 'B', te: 'భ' }, category: 'bhakti' },
        { id: '{{PLAYLIST_ID_X}}', label: { en: 'x', te: 'x' }, language: 'hi' },
      ];
    });
    writeFileSync(
      join(root, 'config/classification-overrides.json'),
      JSON.stringify({ _README: 'x', vidSONG0150: { language: 'en' } }),
    );
    const { fn } = mockFetch();
    const exec = async (cmd: string, args: string[]) => {
      const url = args[args.length - 1] ?? '';
      if (url.includes('playlist?list=PLbhaktiTE1234567')) {
        return JSON.stringify({
          entries: [
            { id: 'vidNEW00001', title: 'కొత్త పాట', duration: 240, channel_id: CH },
            { id: 'vidPLONLY01', title: 'amma', duration: 300, channel_id: CH },
          ],
        });
      }
      return execOk(cmd, args);
    };
    const r = await refresh({ root, now: NOW, fetch: fn, exec, log: () => {} });
    expect(r.source.PLbhaktiTE1234567).toBe('ytdlp');
    expect(r.classes.vidNEW00001).toBe('song/te/bhakti');
    expect(r.classes.vidPLONLY01).toBe('song/te/bhakti');
    expect(r.classes.vidSONG0150).toBe('song/en/general'); // manual override
    expect(slotIds(root, 'bhakti')).toEqual(new Set(['vidNEW00001', 'vidPLONLY01', 'vidSHSONG01']));
    expect(slotIds(root, 'english')).toEqual(new Set(['vidSONG0150']));
    expect(read<Record<string, unknown>>(root, 'data/playlists.json')).toHaveProperty(
      'PLbhaktiTE1234567',
    );
  });

  it('a stories channel feeds the Telugu Stories station, oldest episode first', async () => {
    const STORY = 'UCRVSCAEXnJsDOn3yPQo3gPA';
    const root = makeRoot([], (cfg) => {
      cfg.channels = [{ id: STORY, label: { en: 'S', te: 'క' }, kind: 'katha', language: 'te' }];
    });
    const { fn } = mockFetch();
    const exec = async (_cmd: string, args: string[]) => {
      const url = args[args.length - 1] ?? '';
      if (url.endsWith('/shorts')) return JSON.stringify({ entries: [] });
      return JSON.stringify({
        entries: [
          { id: 'kadha000002', title: 'sri rama kadha 2', duration: 600 },
          { id: 'kadha000001', title: 'sri rama kadha 1', duration: 600 },
        ],
      });
    };
    await refresh({ root, now: NOW, fetch: fn, exec, log: () => {} });
    const sched = read<ScheduleFile>(root, 'data/schedule.json');
    // both were first seen at the same time; RSS has no dates for them → ids break the tie
    expect(sched.stations['stories-te']!.slots.slice(0, 2).map((s) => s.id)).toEqual([
      'kadha000001',
      'kadha000002',
    ]);
    expect(sched.stations.telugu!.slots).toEqual([]);
  });

  it('stories in other languages go to their own story stations', async () => {
    const STORY = 'UCRVSCAEXnJsDOn3yPQo3gPA';
    const root = makeRoot([], (cfg) => {
      cfg.channels = [
        {
          id: STORY,
          label: { en: 'S', te: 'క' },
          kind: 'katha',
          language: 'auto',
          defaultLanguage: 'te',
        },
      ];
    });
    const { fn } = mockFetch();
    const exec = async (_cmd: string, args: string[]) => {
      const url = args[args.length - 1] ?? '';
      if (url.endsWith('/shorts')) return JSON.stringify({ entries: [] });
      return JSON.stringify({
        entries: [
          { id: 'storyTE0001', title: 'old is gold', duration: 300 },
          { id: 'storyHI0001', title: 'चालाक लोमड़ी की कहानी', duration: 300 },
          { id: 'storyEN0001', title: 'The Clever Crow | English Story', duration: 300 },
          { id: 'storyES0001', title: 'El zorro astuto · cuento en español', duration: 300 },
        ],
      });
    };
    await refresh({ root, now: NOW, fetch: fn, exec, log: () => {} });
    expect(slotIds(root, 'stories-te')).toEqual(new Set(['storyTE0001']));
    expect(slotIds(root, 'stories-hi')).toEqual(new Set(['storyHI0001']));
    expect(slotIds(root, 'stories-en')).toEqual(new Set(['storyEN0001']));
    expect(slotIds(root, 'stories-es')).toEqual(new Set(['storyES0001']));
    expect(slotIds(root, 'stories-fr')).toEqual(new Set());
    expect(slotIds(root, 'english')).toEqual(new Set()); // a story is never a song
  });

  it('offline: re-sorts the stored catalogue without contacting YouTube', async () => {
    const root = makeRoot();
    const { fn } = mockFetch();
    await refresh({ root, now: NOW, fetch: fn, exec: execOk, log: () => {} });
    const before = read<HealthFile>(root, 'data/health.json');
    // Change what a station plays, then re-sort offline.
    const cfgPath = join(root, 'config/stations.json');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as StationsConfig;
    cfg.stations.find((s) => s.id === 'telugu')!.match = {
      kind: 'song',
      lang: 'te',
      category: 'general',
    };
    writeFileSync(cfgPath, JSON.stringify(cfg));
    const calls: string[] = [];
    const offlineFetch = async (url: string) => {
      calls.push(url);
      throw new Error('offline!');
    };
    const offlineExec = async () => {
      calls.push('exec');
      throw new Error('offline!');
    };
    const r = await refresh({
      root,
      now: NOW + HOUR,
      fetch: offlineFetch,
      exec: offlineExec,
      offline: true,
      log: () => {},
    });
    expect(calls).toEqual([]);
    expect(r.warnings).toEqual([]);
    const after = read<HealthFile>(root, 'data/health.json');
    expect(after.channels).toEqual(before.channels); // what YouTube showed last time
    expect(after.generatedAt).toBe(before.generatedAt);
    // the devotional Short left the Telugu station
    expect(after.stations.telugu).toBe(before.stations.telugu! - 1);
    // …and from the end of the 10-minute lock on, the Telugu station is replanned without it.
    const lockEnd = NOW + HOUR + 10 * 60_000;
    const later = read<ScheduleFile>(root, 'data/schedule.json').stations.telugu!.slots.filter(
      (s) => s.start >= lockEnd,
    );
    expect(later.length).toBeGreaterThan(0);
    expect(later.some((s) => s.id === 'vidSHSONG01')).toBe(false);
  });
});
