// Refresh job: discover every upload → decide if it can play → sort it → extend schedules →
// write data/* and a health report. Safe to re-run. Network failures only log warnings and keep
// the previous data, so the radio never goes silent because of a bad run.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyVideo, isSerialEpisode } from '../src/lib/classify';
import { activeChannels, activePlaylists, activeStations } from '../src/lib/config';
import { classify, type ShortsProbe } from '../src/lib/eligibility';
import {
  buildSchedule,
  emptyState,
  fallbackOrderFor,
  HOUR,
  stationIncludes,
  uploadOrder,
} from '../src/lib/schedule';
import type {
  CatalogItem,
  ChannelHealth,
  HealthFile,
  IneligibleReason,
  Rules,
  ScheduleFile,
  StateFile,
} from '../src/lib/types';
import { loadAll, paths, readJson, writeJson, writeScheduleFile } from './io';
import {
  apiGetVideos,
  apiListPlaylist,
  apiListShortIds,
  apiListUploads,
  defaultExec,
  oembedStatus,
  probeShort,
  rssLatest,
  ytdlpListPlaylist,
  ytdlpListTab,
  ytdlpVideoInfo,
  type ApiVideo,
  type ExecLike,
  type FetchLike,
  type RssEntry,
  type TabEntry,
} from './youtube';

export interface RefreshDeps {
  root: string;
  now: number;
  fetch: FetchLike;
  exec: ExecLike;
  apiKey?: string;
  fullCrawl?: boolean;
  /** Use yt-dlp channel listing when there is no API key (or the API fails). Default true. */
  useYtDlp?: boolean;
  /** Max per-video yt-dlp lookups per run (Shorts need one for their duration). Default 40. */
  maxInfoLookups?: number;
  log?: (msg: string) => void;
  random?: () => number;
  /**
   * Don't contact YouTube: re-sort and re-schedule what is already in data/catalog.json (after
   * editing config/stations.json, for example). Channel health is kept from the last real run.
   */
  offline?: boolean;
}

type Source = ChannelHealth['source'];

export interface RefreshResult {
  added: string[];
  changed: string[];
  source: Record<string, Source>;
  /** video id → classification summary, e.g. "song/te/bhakti" */
  classes: Record<string, string>;
  warnings: string[];
  health: HealthFile;
}

const thumbOf = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const EPOCH_ISO = new Date(0).toISOString();
const toIso = (s: string | undefined): string | undefined => {
  const t = Date.parse(s ?? '');
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};
/** Reasons that depend only on our rules (re-evaluated every run, so rule changes apply). */
const RULE_REASONS = new Set<IneligibleReason>(['short', 'too_short', 'too_long', 'denied']);
const ALERT_AFTER_MS = 24 * HOUR;

export async function refresh(deps: RefreshDeps): Promise<RefreshResult> {
  const log = deps.log ?? ((m: string) => console.log(m));
  const rand = deps.random ?? Math.random;
  const nowIso = new Date(deps.now).toISOString();
  const { config, catalog, state, schedule, membership, overrides } = loadAll(deps.root);
  const p = paths(deps.root);
  const prevHealth = readJson<HealthFile | null>(p.health, null);
  const nextMembership = { ...membership };
  const rules: Rules = config.rules;
  const byId = new Map(catalog.map((c) => [c.id, c]));
  const result: RefreshResult = {
    added: [],
    changed: [],
    source: {},
    classes: {},
    warnings: [],
    health: { generatedAt: nowIso, channels: [], stations: {}, pending: {}, alerts: [] },
  };
  const warn = (m: string) => {
    result.warnings.push(m);
    log(`::warning::${m}`);
  };
  const checkedThisRun = new Set<string>();
  let infoLookups = deps.maxInfoLookups ?? 40;
  // Per-channel length limits (e.g. 50-minute stories) on top of the global rules.
  const rulesFor = (channelId: string | undefined): Rules => {
    const ch = config.channels.find((c) => c.id === channelId);
    return ch?.rules ? { ...rules, ...ch.rules } : rules;
  };

  const upsert = (item: CatalogItem) => {
    const prev = byId.get(item.id);
    if (!prev) result.added.push(item.id);
    else if (prev.eligible !== item.eligible || prev.reason !== item.reason)
      result.changed.push(item.id);
    if (!item.reason) delete item.reason;
    byId.set(item.id, item);
    checkedThisRun.add(item.id);
  };

  /** Store a video from the Data API. `shortIds` = the channel's Shorts, if known. */
  const fromApi = async (
    v: ApiVideo,
    channelId: string,
    bootstrap: boolean,
    shortIds?: ReadonlySet<string>,
  ) => {
    const prev = byId.get(v.id);
    seenTitle.set(v.id, v.title);
    const r = rulesFor(v.channelId || channelId);
    let probe: ShortsProbe = 'unknown';
    if (shortIds) probe = shortIds.has(v.id) ? 'short' : 'not_short';
    else if (prev?.short !== undefined) probe = prev.short ? 'short' : 'not_short';
    else if (
      v.durationSec < r.shortsSongMinSeconds &&
      v.durationSec <= r.shortsMaxSeconds &&
      r.probeShortsUrl
    )
      probe = await probeShort(deps.fetch, v.id);
    const reason = classify(v, r, probe, { serial: isSerialEpisode(v.title) });
    if (reason === 'pending') return; // Short status unknown → decide next run
    upsert({
      id: v.id,
      channelId: v.channelId || channelId,
      title: v.title,
      desc: v.desc || prev?.desc || '',
      publishedAt: toIso(v.publishedAt) ?? v.publishedAt,
      durationSec: v.durationSec,
      thumb: thumbOf(v.id),
      ...(probe === 'unknown' ? {} : { short: probe === 'short' }),
      eligible: !reason,
      ...(reason ? { reason } : {}),
      firstSeenAt: prev?.firstSeenAt ?? (bootstrap ? EPOCH_ISO : nowIso),
      lastCheckedAt: nowIso,
    });
  };

  /** Store a video found without the API (yt-dlp listing + oEmbed). */
  const fromKeyless = async (
    v: { id: string; title: string; desc: string; durationSec: number; liveStatus: string | null },
    channelId: string,
    short: boolean,
    publishedAt: string,
    bootstrap: boolean,
  ): Promise<boolean> => {
    const prev = byId.get(v.id);
    const embed = await oembedStatus(deps.fetch, v.id);
    if (embed === 'unknown') return false; // retry next run
    const live = v.liveStatus && v.liveStatus !== 'not_live' && v.liveStatus !== 'was_live';
    const reason = classify(
      {
        id: v.id,
        durationSec: v.durationSec,
        embeddable: embed === 'ok',
        privacyStatus: embed === 'gone' ? 'private' : 'public',
        liveBroadcastContent: live ? 'live' : 'none',
      },
      rulesFor(channelId),
      short ? 'short' : 'not_short',
      { serial: isSerialEpisode(v.title) },
    );
    if (reason === 'pending') return false;
    upsert({
      id: v.id,
      channelId,
      title: v.title,
      desc: v.desc || prev?.desc || '',
      publishedAt,
      durationSec: v.durationSec,
      thumb: thumbOf(v.id),
      short,
      eligible: !reason,
      ...(reason ? { reason } : {}),
      firstSeenAt: prev?.firstSeenAt ?? (bootstrap ? EPOCH_ISO : nowIso),
      lastCheckedAt: nowIso,
    });
    return true;
  };

  const channels = activeChannels(config);
  const playlists = activePlaylists(config);
  const stations = activeStations(config);
  if (!channels.length && !playlists.length)
    warn('No real channel IDs in config/stations.json yet; skipping discovery.');
  if (deps.offline) log('[offline] not contacting YouTube; re-sorting the stored catalogue.');
  else if (!deps.apiKey && channels.length) {
    log(
      'YOUTUBE_API_KEY is not set; using the keyless path (yt-dlp channel listing + RSS + oEmbed).',
    );
  }

  /** What YouTube listed per channel this run (for coverage checks). */
  const listedBy = new Map<string, Set<string>>();
  /** Listed uploads that are deliberately not stored yet (upcoming premieres). */
  const notYet = new Set<string>();
  const listedAt: Record<string, string | undefined> = {};
  /** Titles of everything seen this run (to name uploads that are still pending). */
  const seenTitle = new Map<string, string>();

  // ------------------------------------------------------------ 1. discover every upload
  for (const ch of deps.offline ? [] : channels) {
    const known = [...byId.values()].filter((c) => c.channelId === ch.id);
    const bootstrap = known.length === 0;
    result.source[ch.id] = 'none';

    if (deps.apiKey) {
      try {
        const ids = await apiListUploads(deps.fetch, deps.apiKey, ch.id);
        const shortIds = await apiListShortIds(deps.fetch, deps.apiKey, ch.id);
        const listed = new Set(ids);
        const fresh = ids.filter((id) => !byId.has(id));
        // Details of EVERY listed upload, every run (1 quota unit per 50 videos): titles,
        // descriptions, dates and privacy stay current, so a renamed video is re-sorted too.
        for (const v of await apiGetVideos(deps.fetch, deps.apiKey, ids)) {
          await fromApi(v, ch.id, bootstrap, shortIds);
        }
        // Known uploads that left the list were deleted or made private: confirm and drop.
        const gone = known.filter((c) => c.eligible && !listed.has(c.id)).map((c) => c.id);
        if (gone.length) {
          const still = await apiGetVideos(deps.fetch, deps.apiKey, gone);
          for (const v of still) await fromApi(v, ch.id, false, shortIds);
          const back = new Set(still.map((v) => v.id));
          for (const id of gone) {
            const item = byId.get(id);
            if (item && !back.has(id))
              upsert({ ...item, eligible: false, reason: 'removed', lastCheckedAt: nowIso });
          }
        }
        // Shorts status of uploads we already knew (lets rule changes re-sort them).
        if (shortIds) {
          for (const item of known) {
            const s = shortIds.has(item.id);
            if (listed.has(item.id) && item.short !== s)
              byId.set(item.id, { ...byId.get(item.id)!, short: s });
          }
        }
        log(
          `[api] ${ch.id}: ${ids.length} uploads (${shortIds?.size ?? '?'} Shorts), ${fresh.length} new`,
        );
        result.source[ch.id] = 'api';
        listedBy.set(ch.id, listed);
        listedAt[ch.id] = nowIso;
        continue;
      } catch (e) {
        warn(`YouTube Data API failed for ${ch.id} (${String(e)}); falling back to keyless path.`);
      }
    }

    let rss: RssEntry[] = [];
    try {
      rss = await rssLatest(deps.fetch, ch.id);
    } catch (e) {
      warn(`RSS failed for ${ch.id}: ${String(e)}`);
    }
    const rssById = new Map(rss.map((r) => [r.id, { ...r, published: toIso(r.published) }]));
    // Fill in descriptions for videos we already know (a better sorting clue).
    for (const r of rss) {
      const item = byId.get(r.id);
      if (item && r.desc && !item.desc) byId.set(r.id, { ...item, desc: r.desc });
    }

    /**
     * Publish date when YouTube's listing has none: RSS knows the latest ~15 uploads, so an upload
     * missing from a readable feed (or found on the very first run) is an older one, never "new".
     */
    const guessPublished = (id: string, known?: string): string =>
      rssById.get(id)?.published ??
      known ??
      byId.get(id)?.publishedAt ??
      (bootstrap || rss.length ? EPOCH_ISO : nowIso);

    let videos: TabEntry[] | null = null;
    let shorts: TabEntry[] | null = null;
    if (deps.useYtDlp !== false) {
      try {
        videos = await ytdlpListTab(deps.exec, ch.id, 'videos');
      } catch (e) {
        if (/does not have a videos tab/i.test(String(e))) videos = [];
        else warn(`yt-dlp listing failed for ${ch.id}: ${String(e).slice(0, 300)}`);
      }
      if (videos) {
        try {
          shorts = await ytdlpListTab(deps.exec, ch.id, 'shorts');
        } catch (e) {
          if (/does not have a shorts tab/i.test(String(e))) shorts = [];
          else warn(`yt-dlp Shorts listing failed for ${ch.id}: ${String(e).slice(0, 300)}`);
        }
      }
    }

    if (!videos) {
      const waiting = rss.filter((r) => !byId.has(r.id));
      if (waiting.length) {
        warn(
          `${waiting.length} new upload(s) seen in RSS for ${ch.id} but durations are unavailable without yt-dlp or an API key; will retry next run.`,
        );
      }
      result.source[ch.id] = rss.length ? 'rss-only' : 'none';
      listedBy.set(ch.id, new Set(rss.map((r) => r.id)));
      continue;
    }
    result.source[ch.id] = 'ytdlp';
    listedAt[ch.id] = nowIso;

    // Regular uploads (the Videos tab never lists Shorts).
    for (const v of videos) {
      const prev = byId.get(v.id);
      const rssEntry = rssById.get(v.id);
      if (prev && !deps.fullCrawl && prev.reason !== 'removed') {
        if (prev.title !== v.title || prev.short !== false)
          byId.set(v.id, { ...prev, title: v.title, short: false });
        continue;
      }
      if (v.durationSec === null) {
        if (v.liveStatus === 'is_upcoming') notYet.add(v.id);
        continue; // upcoming premiere etc. → retry later
      }
      await fromKeyless(
        { ...v, durationSec: v.durationSec, desc: rssEntry?.desc ?? '' },
        ch.id,
        false,
        guessPublished(v.id),
        bootstrap,
      );
    }

    // Shorts: her songs too. The tab has no durations, so look each new one up once.
    for (const s of shorts ?? []) {
      const prev = byId.get(s.id);
      if (prev && !deps.fullCrawl && prev.reason !== 'removed') {
        if (!prev.short) byId.set(s.id, { ...prev, short: true });
        continue;
      }
      if (infoLookups <= 0) continue; // the rest next run
      infoLookups -= 1;
      let info;
      try {
        info = await ytdlpVideoInfo(deps.exec, s.id);
      } catch (e) {
        log(`[ytdlp] could not read Short ${s.id} (${String(e).slice(0, 120)}); retry next run`);
        continue;
      }
      if (info.durationSec === null) continue;
      const rssEntry = rssById.get(s.id);
      await fromKeyless(
        {
          id: s.id,
          title: info.title || s.title,
          desc: info.desc || rssEntry?.desc || '',
          durationSec: info.durationSec,
          liveStatus: info.liveStatus,
        },
        ch.id,
        true,
        guessPublished(s.id, info.publishedAt),
        bootstrap,
      );
    }
    log(`[ytdlp] ${ch.id}: ${videos.length} on Videos tab, ${shorts ? shorts.length : '?'} Shorts`);

    // Items that vanished from both tabs: confirm with oEmbed before dropping.
    const listed = new Set([...videos, ...(shorts ?? [])].map((v) => v.id));
    for (const v of [...videos, ...(shorts ?? [])]) seenTitle.set(v.id, v.title);
    listedBy.set(ch.id, listed);
    if (videos.length) {
      for (const item of [...byId.values()]) {
        if (item.channelId !== ch.id || !item.eligible || listed.has(item.id)) continue;
        if (!shorts && item.short) continue; // Shorts tab unreadable: can't tell
        const embed = await oembedStatus(deps.fetch, item.id);
        if (embed === 'gone' || embed === 'not_embeddable') {
          upsert({
            ...item,
            eligible: false,
            reason: embed === 'gone' ? 'removed' : 'not_embeddable',
            lastCheckedAt: nowIso,
          });
        }
      }
    }
  }

  // ------------------------------------------------------------ 2. optional playlist sources
  // Playlists can force how their videos are sorted. Membership is re-read in full every run
  // so adding/removing a video in YouTube Studio is picked up.
  for (const pl of deps.offline ? [] : playlists) {
    result.source[pl.id] = 'none';
    if (deps.apiKey) {
      try {
        const ids = await apiListPlaylist(deps.fetch, deps.apiKey, pl.id);
        const fresh = ids.filter((id) => !byId.has(id));
        for (const v of await apiGetVideos(deps.fetch, deps.apiKey, fresh)) {
          await fromApi(v, v.channelId, false);
        }
        nextMembership[pl.id] = { ids, fetchedAt: nowIso };
        result.source[pl.id] = 'api';
        log(`[api] playlist ${pl.id}: ${ids.length} videos, ${fresh.length} new`);
        continue;
      } catch (e) {
        warn(`YouTube Data API failed for playlist ${pl.id} (${String(e)}); trying keyless path.`);
      }
    }
    let entries: TabEntry[] | null = null;
    if (deps.useYtDlp !== false) {
      try {
        entries = await ytdlpListPlaylist(deps.exec, pl.id);
      } catch (e) {
        warn(`yt-dlp listing failed for playlist ${pl.id}: ${String(e).slice(0, 300)}`);
      }
    }
    if (!entries) {
      // RSS (latest ~15) can only add known videos to the membership.
      try {
        const rss = await rssLatest(deps.fetch, pl.id, 'playlist_id');
        const prevIds = new Set(nextMembership[pl.id]?.ids ?? []);
        for (const r of rss) if (byId.has(r.id)) prevIds.add(r.id);
        nextMembership[pl.id] = { ids: [...prevIds], fetchedAt: nowIso };
        result.source[pl.id] = 'rss-only';
      } catch (e) {
        warn(`RSS failed for playlist ${pl.id}: ${String(e)}`);
      }
      continue;
    }
    result.source[pl.id] = 'ytdlp';
    for (const v of entries) {
      if (byId.has(v.id) || v.durationSec === null) continue;
      const r = rulesFor(v.channelId);
      const probe: ShortsProbe =
        v.durationSec < r.shortsSongMinSeconds && v.durationSec <= r.shortsMaxSeconds
          ? r.probeShortsUrl
            ? await probeShort(deps.fetch, v.id)
            : 'unknown'
          : 'not_short';
      if (probe === 'unknown' && v.durationSec < r.shortsSongMinSeconds) continue;
      await fromKeyless(
        { ...v, durationSec: v.durationSec, desc: '' },
        v.channelId ?? '',
        probe === 'short',
        nowIso,
        false,
      );
    }
    nextMembership[pl.id] = { ids: entries.map((e) => e.id), fetchedAt: nowIso };
    log(`[ytdlp] playlist ${pl.id}: ${entries.length} videos`);
  }
  // Forget membership of playlists that were removed from the config.
  for (const id of Object.keys(nextMembership)) {
    if (!playlists.some((pl) => pl.id === id)) delete nextMembership[id];
  }

  // ------------------------------------------------------------ 3. re-check soon-to-air + random sample
  const soon = new Set<string>();
  for (const st of Object.values(schedule.stations)) {
    for (const s of st.slots)
      if (s.start < deps.now + 24 * HOUR && s.start + s.dur * 1000 > deps.now) soon.add(s.id);
  }
  const eligibleNow = [...byId.values()].filter((c) => c.eligible).map((c) => c.id);
  const sample = eligibleNow
    .map((id) => ({ id, r: rand() }))
    .sort((a, b) => a.r - b.r)
    .slice(0, 50)
    .map((x) => x.id);
  const recheck = [...new Set([...soon, ...sample])].filter(
    (id) => byId.has(id) && !checkedThisRun.has(id),
  );
  if (!deps.offline && recheck.length && (channels.length || playlists.length)) {
    if (deps.apiKey) {
      try {
        const vids = await apiGetVideos(deps.fetch, deps.apiKey, recheck);
        const got = new Set(vids.map((v) => v.id));
        for (const v of vids) await fromApi(v, byId.get(v.id)?.channelId ?? '', false);
        for (const id of recheck) {
          const item = byId.get(id);
          if (item && !got.has(id))
            upsert({ ...item, eligible: false, reason: 'removed', lastCheckedAt: nowIso });
        }
      } catch (e) {
        warn(`Re-check via API failed: ${String(e)}`);
      }
    } else {
      for (const id of recheck) {
        const item = byId.get(id);
        if (!item) continue;
        const embed = await oembedStatus(deps.fetch, id);
        if (embed === 'gone' || embed === 'not_embeddable') {
          upsert({
            ...item,
            eligible: false,
            reason: embed === 'gone' ? 'removed' : 'not_embeddable',
            lastCheckedAt: nowIso,
          });
        } else if (embed === 'ok') {
          byId.set(id, { ...item, lastCheckedAt: nowIso });
        }
      }
    }
  }

  // ------------------------------------------------------------ 3b. apply the current rules
  // Rule-based decisions (Shorts, length, deny list) are re-made every run from stored facts,
  // so changing a rule in config/stations.json re-sorts old uploads too.
  for (const item of [...byId.values()]) {
    if (!item.eligible && !(item.reason && RULE_REASONS.has(item.reason))) continue;
    const reason = classify(
      {
        id: item.id,
        durationSec: item.durationSec,
        embeddable: true,
        privacyStatus: 'public',
        liveBroadcastContent: 'none',
      },
      rulesFor(item.channelId),
      item.short === undefined ? 'unknown' : item.short ? 'short' : 'not_short',
      { serial: isSerialEpisode(item.title) },
    );
    if (reason === 'pending') continue;
    if (item.eligible !== !reason || item.reason !== reason) {
      upsert({ ...item, eligible: !reason, ...(reason ? { reason } : { reason: undefined }) });
    }
  }

  // ------------------------------------------------------------ 3c. sort: kind / language / bhakti
  const ctx = {
    channels: config.channels,
    playlists,
    membership: Object.fromEntries(Object.entries(nextMembership).map(([k, v]) => [k, v.ids])),
    overrides,
  };
  for (const item of [...byId.values()]) {
    const c = classifyVideo(item, ctx);
    const next: CatalogItem = {
      ...item,
      kind: c.kind,
      lang: c.lang,
      category: c.category,
      why: c.why,
    };
    if (c.deity) next.deity = c.deity;
    else delete next.deity;
    byId.set(item.id, next);
    result.classes[item.id] = `${c.kind}/${c.lang}/${c.category}${c.deity ? `/${c.deity}` : ''}`;
  }

  // ------------------------------------------------------------ 4. extend schedules
  const allItems = [...byId.values()].sort(
    (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id),
  );
  const nextState: StateFile = { version: 1, epoch: state.epoch, stations: {} };
  const nextSchedule: ScheduleFile = {
    version: 1,
    generatedAt: deps.now,
    epoch: state.epoch,
    stations: {},
    fallbackOrder: {},
  };
  for (const st of stations) {
    const prevSlots = schedule.stations[st.id]?.slots ?? [];
    const prevState = state.stations[st.id] ?? emptyState();
    const built = buildSchedule(st, allItems, prevSlots, prevState, deps.now, rules);
    const mine = allItems.filter((c) => c.eligible && stationIncludes(st, c));
    nextState.stations[st.id] = built.state;
    nextSchedule.stations[st.id] = { stationId: st.id, slots: built.slots };
    nextSchedule.fallbackOrder[st.id] =
      st.order === 'oldest-first'
        ? uploadOrder(mine)
        : fallbackOrderFor(
            st.id,
            mine.map((c) => c.id),
          );
    result.health.stations[st.id] = mine.length;
    log(`[schedule] ${st.id}: ${mine.length} on air, ${built.slots.length} slots`);
  }

  // ------------------------------------------------------------ 5. health: is everything on air?
  const health = result.health;
  if (deps.offline && prevHealth) {
    // Nothing was read from YouTube: keep what the last real run saw.
    health.generatedAt = prevHealth.generatedAt;
    health.channels = prevHealth.channels;
    health.pending = prevHealth.pending;
  }
  for (const ch of deps.offline && prevHealth ? [] : channels) {
    const listed = listedBy.get(ch.id) ?? new Set<string>();
    const mine = allItems.filter((c) => c.channelId === ch.id && listed.has(c.id));
    const newestItem = mine[0];
    const prevCh = prevHealth?.channels.find((c) => c.id === ch.id);
    const last = listedAt[ch.id] ?? prevCh?.lastListedAt;
    health.channels.push({
      id: ch.id,
      label: ch.label,
      source: result.source[ch.id] ?? 'none',
      ...(last ? { lastListedAt: last } : {}),
      listed: listed.size,
      onAir: mine.filter((c) => c.eligible).length,
      skipped: mine
        .filter((c) => !c.eligible && c.reason)
        .map((c) => ({ id: c.id, title: c.title, reason: c.reason as IneligibleReason })),
      ...(newestItem
        ? {
            newest: {
              id: newestItem.id,
              title: newestItem.title,
              publishedAt: newestItem.publishedAt,
              onAir: newestItem.eligible,
            },
          }
        : {}),
    });
    for (const id of listed) {
      if (byId.has(id) || notYet.has(id)) continue;
      health.pending[id] = {
        title: seenTitle.get(id) ?? prevHealth?.pending[id]?.title ?? id,
        channelId: ch.id,
        since: prevHealth?.pending[id]?.since ?? nowIso,
      };
    }
    if (!last || deps.now - Date.parse(last) > ALERT_AFTER_MS) {
      health.alerts.push(
        `Could not read the uploads of "${ch.label.en}" (${ch.id}) ${last ? `since ${last}` : 'yet'}. ` +
          'New songs from this channel are not being added. ' +
          (deps.apiKey
            ? 'The YouTube API key may be invalid or out of quota: check the refresh run log.'
            : 'Adding the YouTube API key (secret Youtube_API_Key in the Youtube_API_Key environment) fixes this.'),
      );
    }
  }
  for (const [id, pnd] of Object.entries(health.pending)) {
    if (deps.now - Date.parse(pnd.since) > ALERT_AFTER_MS) {
      health.alerts.push(
        `https://youtu.be/${id} is on YouTube but has not reached the radio since ${pnd.since}.`,
      );
    }
  }
  if (Object.keys(health.pending).length) {
    log(`[health] ${Object.keys(health.pending).length} upload(s) not sorted yet (retrying)`);
  }

  // ------------------------------------------------------------ 6. write
  writeJson(p.catalog, allItems);
  writeJson(p.state, nextState);
  writeJson(p.playlists, nextMembership);
  writeJson(p.health, health);
  writeScheduleFile(p.schedule, nextSchedule);
  writeFileSync(
    join(deps.root, 'radio-alert.md'),
    health.alerts.length
      ? `The radio checked itself and needs attention:\n\n${health.alerts.map((a) => `- ${a}`).join('\n')}\n\nStatus page: ${config.siteUrl ?? ''}#status\n`
      : '',
  );
  const counts: Record<string, number> = {};
  for (const c of allItems.filter((i) => i.eligible)) {
    const k = `${c.kind}/${c.lang}/${c.category}`;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  log(`[classes] ${JSON.stringify(counts)}`);
  log(
    `[done] catalogue ${allItems.length} (${allItems.filter((c) => c.eligible).length} on air), ` +
      `+${result.added.length} new, ${result.changed.length} changed, ${health.alerts.length} alert(s)`,
  );
  return result;
}

// CLI entry
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const apiKey =
    (
      process.env.YOUTUBE_API_KEY ||
      process.env.Youtube_API_Key ||
      process.env.YT_API_KEY ||
      ''
    ).trim() || undefined;
  refresh({
    root: process.cwd(),
    now: Date.now(),
    fetch: (url, init) =>
      fetch(url, { ...init, headers: { 'Accept-Language': 'en', ...(init?.headers ?? {}) } }),
    exec: defaultExec,
    apiKey,
    fullCrawl: process.env.FULL_CRAWL === '1' || process.env.FULL_CRAWL === 'true',
    useYtDlp: process.env.USE_YTDLP !== '0',
    offline: process.env.OFFLINE === '1' || process.env.OFFLINE === 'true',
  }).catch((e) => {
    console.error(e);
    process.exit(1); // programmer error (network errors are caught inside)
  });
}
