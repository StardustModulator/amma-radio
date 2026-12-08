import type { ChannelConfig, PlaylistConfig, StationConfig, StationsConfig } from './types';

/** Anything still containing {{...}} is an unfilled placeholder. */
export const isPlaceholder = (v: string | undefined): boolean => !v || v.includes('{{');

export const isChannelId = (id: string): boolean => /^UC[\w-]{22}$/.test(id);

/** Channels that are really configured. */
export function activeChannels(cfg: StationsConfig): ChannelConfig[] {
  return cfg.channels.filter((c) => !isPlaceholder(c.id) && isChannelId(c.id));
}

export const isPlaylistId = (id: string): boolean => /^(PL|OL|UU|FL|LL)[\w-]{10,}$/.test(id);

/** Playlists that are really configured. */
export function activePlaylists(cfg: StationsConfig): PlaylistConfig[] {
  return (cfg.playlists ?? []).filter((p) => !isPlaceholder(p.id) && isPlaylistId(p.id));
}

/**
 * Stations to schedule: every configured station with a real id and label. Empty ones are
 * still scheduled (with no slots); the radio simply hides them until they have something.
 */
export function activeStations(cfg: StationsConfig): StationConfig[] {
  const seen = new Set<string>();
  return (cfg.stations ?? []).filter((s) => {
    if (!s.id || seen.has(s.id) || isPlaceholder(s.id)) return false;
    if (isPlaceholder(s.label.en) && isPlaceholder(s.label.te)) return false;
    seen.add(s.id);
    return true;
  });
}
