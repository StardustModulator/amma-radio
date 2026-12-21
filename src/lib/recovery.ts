// Station recovery: what went wrong, what else can really be played, and the OpenUI Lang program
// that says so. Pure and deterministic (a reviewed template, no model, nothing sent anywhere).
//
// Design: player/network signals → one Fault → program text → OpenUI Renderer → she presses
// "Try again" or another station. Nothing here starts playback; only those presses do.
import { t, type I18nKey, type Lang } from './i18n';
import { bandOf } from './stations';
import type { StationConfig } from './types';

export type Fault = 'offline' | 'data' | 'player' | 'station';
export type RetryState = 'idle' | 'trying' | 'failed';

/** The one fault to show: the cause furthest upstream, since fixing it may fix the rest. */
export function pickFault(s: {
  offline: boolean;
  hasData: boolean;
  dataFailed: boolean;
  playerFailed: boolean;
  stationFailed: boolean;
}): Fault | undefined {
  if (s.offline) return 'offline';
  if (!s.hasData && s.dataFailed) return 'data';
  if (s.playerFailed) return 'player';
  return s.stationFailed ? 'station' : undefined;
}

/**
 * Other stations that have programmes and haven't failed in this visit, closest first: the same
 * language, then the same list (songs / stories), then dial order.
 */
export function alternatives(
  dial: readonly StationConfig[],
  current: StationConfig | undefined,
  programmes: (id: string) => number,
  failed: readonly string[],
  max = 4,
): StationConfig[] {
  const closeness = (s: StationConfig) =>
    current
      ? (s.match.lang && s.match.lang === current.match.lang ? 2 : 0) +
        (bandOf(s) === bandOf(current) ? 1 : 0)
      : 0;
  return dial
    .filter((s) => s.id !== current?.id && programmes(s.id) > 0 && !failed.includes(s.id))
    .sort((a, b) => closeness(b) - closeness(a))
    .slice(0, max);
}

const TEXT: Record<Fault, { title: I18nKey; body: I18nKey }> = {
  offline: { title: 'offlineTitle', body: 'offlineBody' },
  data: { title: 'dataTitle', body: 'dataBody' },
  player: { title: 'playerTitle', body: 'playerBody' },
  station: { title: 'stationTitle', body: 'stationBody' },
};

export function recoveryText(fault: Fault, retry: RetryState, lang: Lang) {
  return {
    title: t(lang, TEXT[fault].title),
    body: t(lang, TEXT[fault].body),
    note: retry === 'idle' ? '' : t(lang, retry === 'trying' ? 'retrying' : 'retryFailed'),
  };
}

export interface RecoveryInput {
  fault: Fault;
  retry: RetryState;
  lang: Lang;
  stations: readonly StationConfig[];
  programmes: (id: string) => number;
  channels: readonly { name: string; url: string }[];
}

/** OpenUI Lang for the recovery panel. Every value is JSON-quoted, so names stay exact. */
export function recoveryProgram(p: RecoveryInput): string {
  const q = JSON.stringify;
  const other: Lang = p.lang === 'te' ? 'en' : 'te';
  const { title, body, note } = recoveryText(p.fault, p.retry, p.lang);
  // Other stations only help when this station is the problem; her YouTube channels help when the
  // player is, or when no other station is left. Offline, nothing else would play either.
  const stations = p.fault === 'station' ? p.stations : [];
  const channels =
    p.fault === 'player' || (p.fault === 'station' && !stations.length) ? p.channels : [];
  const options = [
    ...stations.map((s) => {
      const kind = t(p.lang, bandOf(s));
      const detail = `${s.freq} MHz · ${kind}: ${p.programmes(s.id)}`;
      return `StationOption(${[s.id, s.icon ?? '', s.label[p.lang], p.lang, s.label[other], other, detail].map((v) => q(v)).join(', ')})`;
    }),
    ...channels.map((c) => `ChannelOption(${q(c.name)}, ${q(c.url)})`),
  ];
  const heading = stations.length
    ? t(p.lang, 'otherStations')
    : channels.length
      ? t(p.lang, 'onYouTube')
      : '';
  return [
    `root = RecoveryPanel(${q(title)}, ${q(body)}, retry, ${q(note)}, ${q(heading)}, [${options.map((_, i) => `option${i}`).join(', ')}])`,
    `retry = RetryAction(${q(t(p.lang, 'retry'))}, ${p.retry === 'trying'})`,
    ...options.map((o, i) => `option${i} = ${o}`),
  ].join('\n');
}
