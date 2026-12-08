// Shared by the refresh job (scripts/) and the browser client (src/).

export type VideoId = string;

export interface Bilingual {
  en: string;
  te: string;
}

export type IneligibleReason =
  'short' | 'too_short' | 'too_long' | 'live' | 'private' | 'not_embeddable' | 'denied' | 'removed';

/** What a video is: a song, or a story / serial episode (Katha). */
export type Kind = 'song' | 'katha';
export type LangCode = 'te' | 'hi' | 'en' | 'es' | 'fr';
/** Devotional (bhakti) or everything else. */
export type Category = 'bhakti' | 'general';
/** Which deity a bhakti song is about (used to order bhakti programmes). */
export type Deity =
  'shiva' | 'devi' | 'vishnu' | 'rama' | 'krishna' | 'ganesha' | 'ayyappa' | 'hanuman' | 'sai';

export const KINDS: readonly Kind[] = ['song', 'katha'];
export const LANGS: readonly LangCode[] = ['te', 'hi', 'en', 'es', 'fr'];
export const CATEGORIES: readonly Category[] = ['bhakti', 'general'];

export interface CatalogItem {
  id: VideoId;
  channelId: string;
  title: string;
  /** First few hundred characters of the YouTube description (a classification clue). */
  desc?: string;
  publishedAt: string; // ISO
  durationSec: number;
  thumb: string;
  /** Uploaded as a YouTube Short. */
  short?: boolean;
  eligible: boolean;
  reason?: IneligibleReason;
  firstSeenAt: string; // ISO, drives "new upload" priority
  lastCheckedAt: string; // ISO
  kind?: Kind;
  lang?: LangCode;
  category?: Category;
  deity?: Deity;
  /** How it was sorted (for debugging in data/catalog.json). */
  why?: string;
}

/** What the browser gets (eligible items only). */
export interface CatalogMinItem {
  id: VideoId;
  title: string;
  channelId: string;
  durationSec: number;
  thumb: string;
  kind?: Kind;
  lang?: LangCode;
  category?: Category;
  deity?: Deity;
}

export interface Slot {
  id: VideoId;
  start: number; // unix ms
  dur: number; // seconds
}

export interface StationSchedule {
  stationId: string;
  slots: Slot[];
}

export interface ScheduleFile {
  version: 1;
  generatedAt: number;
  epoch: number;
  stations: Record<string, StationSchedule>;
  fallbackOrder: Record<string, VideoId[]>;
}

export interface StationState {
  cycleIndex: number;
  remaining: VideoId[];
  aired: VideoId[];
  /** What the station played when this was written (its match + order); a change → replan. */
  sig?: string;
}

export interface ChannelConfig {
  id: string;
  handle?: string;
  label: Bilingual;
  /** What this channel uploads: songs (default) or stories ("katha"). */
  kind?: Kind;
  /** Language of uploads, or "auto" to detect it from the title/description (default: "auto"). */
  language?: LangCode | 'auto';
  /** Language used when "auto" detection finds no clue (default: "te"). */
  defaultLanguage?: LangCode;
  /** With language "auto": only these languages may be detected; anything else → defaultLanguage. */
  languages?: LangCode[];
  /** Per-channel length limits (e.g. long stories), overriding rules.minSeconds/maxSeconds. */
  rules?: Partial<Pick<Rules, 'minSeconds' | 'maxSeconds' | 'shortsSongMinSeconds'>>;
}

/** Optional: a YouTube playlist whose videos are always sorted this way. */
export interface PlaylistConfig {
  id: string; // PL…
  label: Bilingual;
  kind?: Kind;
  language?: LangCode | 'auto';
  category?: Category;
}

/** Optional manual correction for one video (config/classification-overrides.json). */
export interface ClassificationOverride {
  kind?: Kind;
  language?: LangCode;
  category?: Category;
  deity?: Deity;
  note?: string;
}

export interface Classification {
  kind: Kind;
  lang: LangCode;
  category: Category;
  deity?: Deity;
  /** Video is an episode of a numbered series (e.g. "sri rama kadha 3"). */
  serial: boolean;
  why: string;
}

/** Which videos a station plays. Every field that is set must match. */
export interface StationMatch {
  kind?: Kind;
  lang?: LangCode;
  category?: Category;
  channels?: string[];
}

export interface StationConfig {
  id: string;
  freq: string;
  label: Bilingual;
  /** Short text for the dial marker. */
  short: Bilingual;
  icon?: string;
  match: StationMatch;
  /** "shuffle" (default) or "oldest-first" (serials play in upload order). */
  order?: 'shuffle' | 'oldest-first';
  /** Old ids of this station, so saved choices and shared links (?station=…) still work. */
  aliases?: string[];
}

export interface Rules {
  /** Videos this short or shorter may be YouTube Shorts. */
  shortsMaxSeconds: number;
  /** Shorts at least this long are full songs and are played. */
  shortsSongMinSeconds: number;
  /** Episodes of a numbered series (e.g. "sri rama kadha 3") at least this long are played. */
  serialMinSeconds: number;
  probeShortsUrl: boolean;
  minSeconds: number;
  maxSeconds: number;
  horizonHours: number;
  lockMinutes: number;
  newUploadWindowDays: number;
  denyVideoIds: string[];
  allowVideoIds: string[];
}

export interface StationsConfig {
  stationName: Bilingual;
  tagline: Bilingual;
  artistName: string;
  siteUrl?: string;
  timezone: string;
  /** Station tuned in on a first visit. */
  defaultStation?: string;
  channels: ChannelConfig[];
  playlists?: PlaylistConfig[];
  stations: StationConfig[];
  rules: Rules;
}

/** Public runtime config written to public/data/station.json. */
export interface PublicStationInfo {
  stationName: Bilingual;
  tagline: Bilingual;
  artistName: string;
  defaultStation?: string;
  channels: ChannelConfig[];
  stations: StationConfig[];
}

export interface NowPlaying {
  id: VideoId;
  offsetSec: number;
  slotStart: number;
  dur: number;
  endsAt: number;
  next?: Slot;
  fallback: boolean;
}

export interface StateFile {
  version: 1;
  epoch: number;
  stations: Record<string, StationState>;
}

/** data/playlists.json: last known membership of each playlist source. */
export type PlaylistMembership = Record<string, { ids: VideoId[]; fetchedAt: string }>;

/** data/health.json: what the last refresh saw, for the status page and alerts. */
export interface HealthFile {
  generatedAt: string;
  channels: ChannelHealth[];
  stations: Record<string, number>;
  /** Uploads YouTube lists that are not sorted yet → first noticed at (ISO). */
  pending: Record<VideoId, { title: string; channelId: string; since: string }>;
  alerts: string[];
}

export interface ChannelHealth {
  id: string;
  label: Bilingual;
  source: 'api' | 'ytdlp' | 'rss-only' | 'none';
  /** Last time the full upload list was read successfully (ISO). */
  lastListedAt?: string;
  listed: number;
  onAir: number;
  skipped: { id: VideoId; title: string; reason: IneligibleReason }[];
  newest?: { id: VideoId; title: string; publishedAt: string; onAir: boolean };
}
