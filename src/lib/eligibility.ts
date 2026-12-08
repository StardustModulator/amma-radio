import type { IneligibleReason, Rules } from './types';

export interface VideoFacts {
  id: string;
  durationSec: number;
  embeddable: boolean;
  privacyStatus: string; // public | unlisted | private
  liveBroadcastContent: string; // none | live | upcoming
}

/**
 * Is the video a YouTube Short?
 *  - 'short'     -> listed on the channel's Shorts tab / Shorts playlist, or the /shorts/ URL renders
 *  - 'not_short' -> a regular upload
 *  - 'unknown'   -> could not tell (network problem) → decide on a later run
 */
export type ShortsProbe = 'short' | 'not_short' | 'unknown';

export interface EligibilityOptions {
  /** Episode of a numbered series ("sri rama kadha 3"): short episodes are still played. */
  serial?: boolean;
}

/**
 * Pure eligibility decision. Returns undefined when the video may be played, or 'pending' when
 * it cannot be decided yet (its Short status is unknown) and should be retried next run.
 *
 * Shorts are her songs too: a Short of rules.shortsSongMinSeconds or more is a full song and is
 * played; shorter Shorts (teasers, greetings) are skipped unless they are serial episodes.
 */
export function classify(
  v: VideoFacts,
  rules: Rules,
  probe: ShortsProbe = 'unknown',
  opts: EligibilityOptions = {},
): IneligibleReason | 'pending' | undefined {
  if (rules.denyVideoIds.includes(v.id)) return 'denied';
  const allowed = rules.allowVideoIds.includes(v.id);
  if (!v.embeddable) return 'not_embeddable';
  if (v.privacyStatus !== 'public' && !(allowed && v.privacyStatus === 'unlisted'))
    return 'private';
  if (v.liveBroadcastContent !== 'none') return 'live';
  if (allowed) return undefined; // overrides the Shorts and length rules
  if (v.durationSec > rules.maxSeconds) return 'too_long';
  if (opts.serial && v.durationSec >= rules.serialMinSeconds) return undefined;
  if (v.durationSec >= rules.shortsSongMinSeconds) {
    return v.durationSec < rules.minSeconds ? 'too_short' : undefined;
  }
  // Below song length: Shorts are teasers/greetings; regular videos follow minSeconds.
  const maybeShort = v.durationSec <= rules.shortsMaxSeconds;
  if (maybeShort && probe === 'short') return 'short';
  if (maybeShort && probe === 'unknown') return 'pending';
  if (v.durationSec < rules.minSeconds) return 'too_short';
  return undefined;
}
