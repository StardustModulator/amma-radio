import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ServerClock } from './lib/clock';
import { setMediaHandlers, setMediaMetadata } from './lib/media-session';
import { nowPlaying, pickFiller } from './lib/now-playing';
import { createPlayer, SKIP_ERROR_CODES } from './lib/player';
import { dialOrder, findStation, stepStation as nextOnDial } from './lib/stations';
import { playTuningStatic, stopTuningStatic } from './lib/tuning-static';
import type { CatalogMinItem, NowPlaying, PublicStationInfo, ScheduleFile } from './lib/types';

const BASE = import.meta.env.BASE_URL;
const LS_VOLUME = 'amma-radio:volume';
export const dataUrl = (f: string) => `${BASE}data/${f}`;

export interface RadioData {
  info: PublicStationInfo;
  schedule: ScheduleFile;
  catalog: Map<string, CatalogMinItem>;
}

export type Status =
  'loading' | 'off' | 'warming' | 'tuning' | 'playing' | 'ad' | 'empty' | 'error';

export interface Track {
  np: NowPlaying;
  playingId: string; // may differ from np.id when a filler is playing
  item?: CatalogMinItem;
  nextItem?: CatalogMinItem;
}

async function getJson<T>(f: string): Promise<T> {
  const res = await fetch(dataUrl(f), { cache: 'no-store' });
  if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function loadRadioData(): Promise<RadioData> {
  const [info, schedule, catalog] = await Promise.all([
    getJson<PublicStationInfo>('station.json'),
    getJson<ScheduleFile>('schedule.json'),
    getJson<CatalogMinItem[]>('catalog.min.json'),
  ]);
  return { info, schedule, catalog: new Map(catalog.map((c) => [c.id, c])) };
}

const LS_STATION = 'amma-radio:station';

/** What the player was told to play. Times are schedule (listener) times in unix ms. */
interface Current {
  key: string;
  id: string;
  filler?: { id: string; dur: number };
  stationId: string;
  slotStart: number;
  endsAt: number;
  loadedAt: number;
}

/**
 * A player that makes no progress this long (not paused, not in a recognised ad) is stuck; each
 * further retry of the same song waits twice as long. After MAX_RETRIES the song is given up.
 */
const STALL_MS = 45_000;
const MAX_RETRIES = 4;
/** Listener time may fall this far behind the station's clock before rejoining it. */
const MAX_LAG_MS = 45 * 60_000;
/** How long a video that errored is skipped: "can't play here" errors vs. one-off hiccups. */
const BAD_FOR_MS = (code: number) => (code === 2 || code === 5 ? 5 * 60_000 : 60 * 60_000);

/**
 * `?mode=live` keeps the strict "real radio" behaviour: every listener hears the same second, so
 * tuning in joins the song in progress. By default each song plays from its first second.
 */
function liveMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('mode') === 'live';
  } catch {
    return false;
  }
}

/** The video the player has loaded ('' before the first one). */
function loadedVideoUrl(p: YT.Player): string {
  try {
    return p.getVideoUrl() ?? '';
  } catch {
    return '';
  }
}

/** Station from a shared link (?station=bhakti), else the last one listened to. */
function initialStationId(): string | undefined {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('station');
    return fromUrl || localStorage.getItem(LS_STATION) || undefined;
  } catch {
    return undefined;
  }
}

function initialVolume(): number {
  const v = Number(localStorage.getItem(LS_VOLUME) ?? 70);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 70;
}

/** A station with no slots and no fallback order has nothing to play yet ("Coming soon"). */
export function stationIsEmpty(
  schedule: ScheduleFile | undefined,
  id: string | undefined,
): boolean {
  if (!schedule || !id) return true;
  return !schedule.stations[id]?.slots.length && !schedule.fallbackOrder[id]?.length;
}

let lastStaticAt = 0;
/** Tuning static (WebAudio); follows volume, silent when off; at most one burst per 700 ms. */
function playStatic(volume: number, powered: boolean) {
  const t = Date.now();
  if (t - lastStaticAt < 700) return;
  if (playTuningStatic(volume, powered)) lastStaticAt = t;
}

/** Wait until at least half of `el` is in the viewport (YouTube RMF rule). */
function whenHalfVisible(el: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    if (typeof IntersectionObserver === 'undefined') return resolve();
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.intersectionRatio >= 0.5)) {
          io.disconnect();
          resolve();
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    io.observe(el);
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

export function useRadio(
  windowRef: React.RefObject<HTMLDivElement>,
  playerHostRef: React.RefObject<HTMLDivElement>,
) {
  const [data, setData] = useState<RadioData>();
  const [status, setStatus] = useState<Status>('loading');
  const [powered, setPowered] = useState(false);
  const [wanted, setWanted] = useState<string | undefined>(initialStationId);
  const [volume, setVolumeState] = useState(initialVolume);
  const [track, setTrack] = useState<Track>();
  const [tick, setTick] = useState(0);

  const clock = useMemo(() => new ServerClock(dataUrl('time.json')), []);
  const playerRef = useRef<YT.Player | undefined>(undefined);
  const readyRef = useRef(false);
  /** Videos that errored → until when to skip them (they get another chance later). */
  const badIds = useRef(new Map<string, number>());
  const isBad = useCallback((id: string) => (badIds.current.get(id) ?? 0) > Date.now(), []);
  const badSet = useCallback(() => new Set([...badIds.current.keys()].filter(isBad)), [isBad]);
  /** Watchdog: when progress stopped, last position seen, retries, last good position. */
  const stallRef = useRef({ since: 0, ct: -1, tries: 0, good: -1 });
  const waitUntilRef = useRef(0);
  /** Has the listener picked a station in this visit? (A remembered empty one is not reopened.) */
  const [tunedHere, setTunedHere] = useState(false);
  const current = useRef<Current | undefined>(undefined);
  const poweredRef = useRef(false);
  const volumeRef = useRef(volume);
  const fadeRef = useRef(1);
  const adRef = useRef(false);
  const live = useMemo(liveMode, []);
  /** Listener time = clock − lag (0 in live mode); see the sync loop. */
  const lagRef = useRef(0);
  const lastRealRef = useRef(0);
  const now = useCallback(() => clock.now() - (live ? 0 : lagRef.current), [clock, live]);

  /**
   * Every station, in dial order: songs, then stories. Stations with nothing yet stay on the dial
   * as "coming soon" (they start by themselves after the first upload); ◀ ▶ skip them.
   */
  const dial = useMemo(() => dialOrder(data?.info.stations ?? []), [data]);
  const isEmpty = useCallback((id: string) => stationIsEmpty(data?.schedule, id), [data]);
  const station = useMemo(() => {
    // A station remembered (or linked) from before that has nothing yet would greet her with
    // "coming soon" and no way to turn on: open the default station instead.
    const w = findStation(dial, wanted);
    return (
      (w && (tunedHere || !isEmpty(w.id)) ? w : undefined) ??
      findStation(dial, data?.info.defaultStation) ??
      dial.find((s) => !isEmpty(s.id)) ??
      dial[0]
    );
  }, [dial, wanted, data, isEmpty, tunedHere]);
  const empty = stationIsEmpty(data?.schedule, station?.id);

  // ---- load data + clock
  useEffect(() => {
    let alive = true;
    loadRadioData()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setStatus(d.info.stations.length ? 'off' : 'empty');
      })
      .catch(() => alive && setStatus('error'));
    void clock.calibrate();
    // After each recalibration the drift loop re-seeks automatically if we're > 2 s off.
    const stop = clock.startAutoRecalibrate();
    // Pick up a refreshed schedule every 15 minutes (the hourly job may have extended it).
    const iv = window.setInterval(() => {
      loadRadioData()
        .then((d) => alive && setData(d))
        .catch(() => {});
    }, 15 * 60_000);
    return () => {
      alive = false;
      stop();
      window.clearInterval(iv);
    };
  }, [clock]);

  const durationOf = useCallback((id: string) => data?.catalog.get(id)?.durationSec, [data]);

  const applyVolume = useCallback(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    const v = Math.round(volumeRef.current * fadeRef.current);
    if (v <= 0) p.mute();
    else {
      p.unMute();
      p.setVolume(v);
    }
  }, []);

  // ---- create the (idle) player once the window is mounted (once per page; StrictMode-safe)
  const creatingRef = useRef(false);
  useEffect(() => {
    const host = playerHostRef.current;
    if (!host || creatingRef.current) return;
    creatingRef.current = true;
    // YouTube replaces the target element with its iframe, so give it a child React doesn't own.
    const target = document.createElement('div');
    host.appendChild(target);
    createPlayer(target, {
      onReady: () => {
        readyRef.current = true;
        applyVolume();
        setTick((t) => t + 1);
      },
      onStateChange: () => setTick((t) => t + 1),
      onError: (code) => {
        if (!SKIP_ERROR_CODES.has(code) || !current.current) return;
        badIds.current.set(current.current.id, Date.now() + BAD_FOR_MS(code));
        current.current = { ...current.current, key: '' }; // reload → shared filler
        setStatus('tuning');
      },
    })
      .then((p) => {
        playerRef.current = p;
      })
      .catch(() => setStatus('error'));
  }, [playerHostRef, applyVolume]);

  // ---- the sync loop
  useEffect(() => {
    if (!powered || !data || !station) return;
    const fallback = data.schedule.fallbackOrder[station.id] ?? [];

    const show = (np: NowPlaying, id: string) => {
      const item = data.catalog.get(id);
      setTrack({
        np,
        playingId: id,
        item,
        nextItem: np.next ? data.catalog.get(np.next.id) : undefined,
      });
      setMediaMetadata(
        item
          ? {
              title: item.title,
              artist:
                data.info.channels.find((c) => c.id === item.channelId)?.label.en ??
                data.info.artistName,
              album: data.info.stationName.en,
              videoId: id,
            }
          : undefined,
      );
    };

    /** Empty station ("Coming soon"): silence the set but stay powered. */
    const silence = (p: YT.Player) => {
      if (current.current) {
        current.current = undefined;
        try {
          p.stopVideo();
        } catch {
          /* ignore */
        }
      }
      setTrack(undefined);
      setMediaMetadata(undefined);
      setStatus('empty');
    };

    // ---- default: every song from its first second ---------------------------------------
    // The station's schedule still decides WHAT plays and in which order, but each listener
    // has their own "listener time" (clock − lag) that only moves while a song is really
    // playing. Tuning in starts the song on air from 0:00; ads, buffering and pauses delay
    // the programme instead of cutting into the song; the next song starts when this one ends.

    /** Load the song scheduled at listener time `from` (skipping unplayable ones), from 0:00. */
    const begin = (p: YT.Player, from: number, prev?: Current) => {
      const real = clock.now();
      let np = nowPlaying(data.schedule, station.id, from, durationOf);
      // Fallen far behind (long pauses, ads, a locked phone) or out of the schedule's history:
      // rejoin the station where it is now (still from the song's first second).
      let rejoined = false;
      if (np && (np.fallback || real - from > MAX_LAG_MS)) {
        const onAir = nowPlaying(data.schedule, station.id, real, durationOf);
        if (onAir && !onAir.fallback) [np, rejoined] = [onAir, true];
      }
      for (let i = 0; np && i < 50; i++) {
        // (If the hourly refresh moved the schedule, or we just rejoined the station, don't
        // replay the song that just ended.)
        const again =
          prev !== undefined && np.id === prev.id && (rejoined || np.slotStart < prev.endsAt);
        if (!isBad(np.id) && !again) break;
        np = nowPlaying(data.schedule, station.id, np.endsAt, durationOf);
      }
      if (!np) return silence(p);
      if (isBad(np.id)) {
        // Every song here failed just now (no network? YouTube hiccup?): wait, then try them all
        // again rather than giving up on the station.
        badIds.current.clear();
        waitUntilRef.current = real + 20_000;
        current.current = undefined;
        setStatus('tuning');
        return;
      }
      stallRef.current = { since: 0, ct: -1, tries: 0, good: -1 };
      lagRef.current = real - np.slotStart;
      p.loadVideoById({ videoId: np.id, startSeconds: 0 });
      if (prev) playStatic(volumeRef.current, poweredRef.current);
      current.current = {
        key: `${station.id}:${np.slotStart}:${np.id}`,
        id: np.id,
        stationId: station.id,
        slotStart: np.slotStart,
        endsAt: np.endsAt,
        loadedAt: real,
      };
      adRef.current = false;
      show(np, np.id);
      setStatus('playing');
    };

    const fromStartTick = (p: YT.Player) => {
      const real = clock.now();
      const dt = lastRealRef.current ? Math.max(0, real - lastRealRef.current) : 0;
      lastRealRef.current = real;
      if (real < waitUntilRef.current) return; // retrying a station whose songs all failed
      const cur = current.current;
      if (!cur || cur.stationId !== station.id) return begin(p, real); // power on / new station
      if (!cur.key) return begin(p, cur.endsAt, cur); // this song can't play here → the next one
      const state = p.getPlayerState();
      const ours = real - cur.loadedAt > 1000 && loadedVideoUrl(p).includes(cur.id);
      if (ours && state === 0) return begin(p, cur.endsAt, cur); // song finished → next, from 0:00
      if (state === 2 || state === 5 || state === -1) p.playVideo();
      const playerDur = p.getDuration();
      const isAd =
        state === 1 &&
        playerDur > 0 &&
        Math.abs(playerDur - (cur.endsAt - cur.slotStart) / 1000) > 3;
      const ct = p.getCurrentTime();
      if (state === 1 && ours && !isAd) lagRef.current = real - (cur.slotStart + ct * 1000);
      else lagRef.current += dt; // loading, an ad, buffering, paused: the song waits for us
      if (state === 1 && ours) {
        adRef.current = isAd;
        setStatus(isAd ? 'ad' : 'playing'); // (no-op when unchanged)
      }

      // Watchdog (real time): a player that makes no progress (stuck buffering after the
      // network dropped, an unknown error, a missing "ended") gets the SAME song reloaded, from
      // where it really played to (0:00 if it never started), waiting longer each time: a slow
      // network or an unrecognised ad must never cost her a song. Only a song that already
      // reached its end, or one that failed MAX_RETRIES times (~11 min), gives way to the next.
      // A pause (the phone's lock screen) or being offline is not a stall.
      const st = stallRef.current;
      if (state === 1 && ours && !isAd && playerDur > 0 && ct > 0) st.good = ct;
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const moving = offline || state === 2 || (state === 1 && (isAd || ct !== st.ct));
      st.ct = ct;
      if (moving) st.since = 0;
      else if (!st.since) st.since = real;
      else if (real - st.since > STALL_MS * 2 ** st.tries) {
        st.since = 0;
        const slotSec = (cur.endsAt - cur.slotStart) / 1000;
        if (st.good >= slotSec - 3 || st.tries >= MAX_RETRIES) begin(p, cur.endsAt, cur);
        else {
          st.tries += 1;
          p.loadVideoById({ videoId: cur.id, startSeconds: Math.max(0, st.good - 2) });
          current.current = { ...cur, loadedAt: real };
        }
      }
    };

    // ---- ?mode=live: everyone hears the same second (joins songs in progress) ---------------
    const liveTick = (p: YT.Player) => {
      const t = clock.now();
      const np = nowPlaying(data.schedule, station.id, t, durationOf);
      if (!np) return silence(p);
      const key = `${station.id}:${np.slotStart}:${np.id}`;
      const cur = current.current;
      if (!cur || cur.key !== key) {
        // New slot (or forced resync): pick the song or, if it is known-bad, the shared filler.
        let id = np.id;
        let start = np.offsetSec;
        let filler: { id: string; dur: number } | undefined;
        if (isBad(np.id)) {
          const f = pickFiller(fallback, np.slotStart, t, durationOf, badSet());
          if (f) {
            id = f.id;
            start = f.startSeconds;
            filler = { id: f.id, dur: durationOf(f.id) ?? 0 };
          }
        }
        p.loadVideoById({ videoId: id, startSeconds: Math.max(0, start) });
        if (cur?.key) playStatic(volumeRef.current, poweredRef.current);
        current.current = {
          key,
          id,
          filler,
          stationId: station.id,
          slotStart: np.slotStart,
          endsAt: np.endsAt,
          loadedAt: t,
        };
        adRef.current = false;
        show(np, id);
        setStatus(filler ? 'tuning' : 'playing');
        return;
      }
      // Same slot: drift + ad detection.
      const state = p.getPlayerState();
      if (state === 2 || state === 5 || state === -1) p.playVideo();
      if (state !== 1) return;
      const expected = cur.filler ? ((t - np.slotStart) / 1000) % cur.filler.dur : np.offsetSec;
      const expectedDur = cur.filler ? cur.filler.dur : np.dur;
      const playerDur = p.getDuration();
      const isAd = playerDur > 0 && Math.abs(playerDur - expectedDur) > 3;
      if (isAd !== adRef.current) {
        adRef.current = isAd;
        setStatus(isAd ? 'ad' : cur.filler ? 'tuning' : 'playing');
        if (!isAd) p.seekTo(expected, true); // re-sync after the ad
        return;
      }
      if (isAd) return;
      if (expected < playerDur - 1 && Math.abs(p.getCurrentTime() - expected) > 2)
        p.seekTo(expected, true);
      if (cur.filler) setStatus('playing');
    };

    const loop = () => {
      const p = playerRef.current;
      if (!p || !readyRef.current || !poweredRef.current) return;
      if (live) liveTick(p);
      else fromStartTick(p);
    };
    loop();
    const iv = window.setInterval(loop, 500);
    return () => window.clearInterval(iv);
  }, [powered, data, station, clock, durationOf, tick, live, isBad, badSet]);

  // ---- controls
  const powerOn = useCallback(async () => {
    if (poweredRef.current) return;
    poweredRef.current = true;
    setStatus('warming');
    playStatic(volumeRef.current, true);
    if (windowRef.current) await whenHalfVisible(windowRef.current);
    fadeRef.current = 0;
    current.current = undefined;
    lastRealRef.current = 0;
    waitUntilRef.current = 0;
    badIds.current.clear(); // a fresh start: give every song another chance
    setPowered(true);
    const t0 = performance.now();
    const fade = () => {
      fadeRef.current = Math.min(1, (performance.now() - t0) / 1500);
      applyVolume();
      if (fadeRef.current < 1 && poweredRef.current) requestAnimationFrame(fade);
    };
    requestAnimationFrame(fade);
  }, [windowRef, applyVolume]);

  const powerOff = useCallback(() => {
    poweredRef.current = false;
    stopTuningStatic();
    setPowered(false);
    current.current = undefined;
    setTrack(undefined);
    setStatus('off');
    setMediaMetadata(undefined);
    try {
      playerRef.current?.stopVideo();
    } catch {
      /* not ready */
    }
  }, []);

  /** Bumped on every station change: drives the dial's needle sweep / static flicker. */
  const [tuneFx, setTuneFx] = useState(0);

  /** Tune straight to a station (station keys, dial markers, TUNING knob). */
  const tuneTo = useCallback(
    (id: string) => {
      setTunedHere(true);
      waitUntilRef.current = 0; // (a station whose songs all failed shouldn't hold up the next)
      setWanted(id);
      try {
        // (a "coming soon" station is not remembered: next time she'd find no turn-on button)
        if (!isEmpty(id)) localStorage.setItem(LS_STATION, id);
      } catch {
        /* private mode */
      }
      setTuneFx((x) => x + 1);
      playStatic(volumeRef.current, poweredRef.current);
      if (poweredRef.current) setStatus('tuning');
    },
    [isEmpty],
  );

  /** ◀ ▶ buttons, arrow keys, media keys: next/previous station on the dial. */
  const stepStation = useCallback(
    (delta: number) => {
      const target = nextOnDial(dial, station?.id, delta, isEmpty);
      if (target) tuneTo(target.id);
    },
    [dial, station, tuneTo, isEmpty],
  );

  const setVolume = useCallback(
    (v: number) => {
      volumeRef.current = v;
      setVolumeState(v);
      localStorage.setItem(LS_VOLUME, String(v));
      applyVolume();
    },
    [applyVolume],
  );

  useEffect(() => {
    setMediaHandlers({
      play: () => void powerOn(),
      pause: powerOff,
      next: () => stepStation(1),
      prev: () => stepStation(-1),
    });
  }, [powerOn, powerOff, stepStation]);

  return {
    data,
    status,
    powered,
    station,
    empty,
    volume,
    track,
    clock,
    /** Where the programme is for THIS listener (unix ms); drives the progress bar. */
    now,
    live,
    powerOn,
    powerOff,
    dial,
    /** Has this station nothing to play yet ("coming soon")? */
    isEmpty,
    tuneTo,
    stepStation,
    tuneFx,
    setVolume,
  };
}
