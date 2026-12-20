import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../lib/duration';
import { t as tr, type I18nKey, type Lang } from '../lib/i18n';
import { alternatives, recoveryProgram, recoveryText } from '../lib/recovery';
import { bandOf, type Band } from '../lib/stations';
import { useRadio } from '../useRadio';
import { AboutDialog, channelUrl } from './AboutDialog';
import { Knob } from './Knob';
import { OnAirLamp } from './OnAirLamp';
import { PictureWindow } from './PictureWindow';
import { PowerSwitch } from './PowerSwitch';
import { StationKeys } from './StationKeys';
import { StationRecovery } from './StationRecovery';
import { TuningDial } from './TuningDial';
import { VuMeter } from './VuMeter';

const LS_LANG = 'amma-radio:lang';

function usePrefersReducedMotion() {
  const [r, setR] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const on = () => setR(m.matches);
    m?.addEventListener('change', on);
    return () => m?.removeEventListener('change', on);
  }, []);
  return r;
}

function isNightInIndia(d = new Date()) {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone: 'Asia/Kolkata',
    }).format(d),
  );
  return h >= 19 || h < 6;
}

export function RadioCabinet() {
  const [lang, setLang] = useState<Lang>(() =>
    localStorage.getItem(LS_LANG) === 'en' ? 'en' : 'te',
  );
  const [tv, setTv] = useState(false);
  const [about, setAbout] = useState(false);
  const [night, setNight] = useState(isNightInIndia);
  const reducedMotion = usePrefersReducedMotion();
  const windowRef = useRef<HTMLDivElement>(null);
  const playerHostRef = useRef<HTMLDivElement>(null);
  const r = useRadio(windowRef, playerHostRef);
  const L = (k: I18nKey) => tr(lang, k);

  useEffect(() => {
    document.documentElement.lang = lang;
    localStorage.setItem(LS_LANG, lang);
  }, [lang]);
  useEffect(() => {
    const iv = window.setInterval(() => setNight(isNightInIndia()), 60_000);
    return () => window.clearInterval(iv);
  }, []);

  // countdown
  const [, force] = useState(0);
  useEffect(() => {
    if (!r.powered) return;
    const iv = window.setInterval(() => force((x) => x + 1), 1000);
    return () => window.clearInterval(iv);
  }, [r.powered]);

  const info = r.data?.info;
  const name = info?.stationName ?? { te: '', en: '' };
  const tagline = info?.tagline ?? { te: '', en: '' };
  const both = (k: I18nKey) => ({ te: tr('te', k), en: tr('en', k) });

  // Which list of keys is open (Songs / Stories): follows the station whenever it changes.
  const stationBand: Band = r.station ? bandOf(r.station) : 'songs';
  const [band, setBand] = useState<Band>(stationBand);
  useEffect(() => setBand(stationBand), [r.station?.id, stationBand]);
  const bandStations = r.dial.filter((s) => bandOf(s) === band);
  const freq = Number(r.station?.freq ?? 88);
  const track = r.track;
  const channel = track?.item
    ? info?.channels.find((c) => c.id === track.item?.channelId)
    : undefined;
  const title = track?.item?.title ?? '';
  const nextTitle = track?.nextItem?.title ?? '';
  const nowMs = r.now();
  const left = track ? Math.max(0, (track.np.endsAt - nowMs) / 1000) : 0;
  const total = track?.np.dur ?? 0;
  const elapsed = track ? Math.min(total, Math.max(0, total - left)) : 0;
  const progress = total ? (elapsed / total) * 100 : 0;
  // (offline, what is already loaded may still be playing; with any other fault nothing is)
  const playing =
    r.powered &&
    (!r.fault || r.fault === 'offline') &&
    (r.status === 'playing' || r.status === 'ad' || r.status === 'tuning');

  const programmes = (id: string) => r.data?.schedule.fallbackOrder[id]?.length ?? 0;
  const others = alternatives(r.dial, r.station, programmes, r.failed);
  const trouble = r.fault && recoveryText(r.fault, r.retryState, lang);

  useEffect(() => {
    if (info) document.title = `${info.stationName.en} · ${info.tagline.te}`;
  }, [info]);

  const other: Lang = lang === 'te' ? 'en' : 'te';
  const dialIndex = Math.max(
    0,
    r.dial.findIndex((s) => s.id === r.station?.id),
  );
  const readout = {
    freq: r.station?.freq ?? '--.-',
    name: r.station ? `${r.station.icon ?? ''} ${r.station.label[lang]}`.trim() : '',
    sub: r.station?.label[other],
  };

  // The TV / ✕ button is drawn in a different place in each mode: keep keyboard focus on it.
  const tvFocus = useRef(false);
  useEffect(() => {
    if (!tvFocus.current) return;
    tvFocus.current = false;
    document.querySelector<HTMLButtonElement>('.screen__tv')?.focus();
  }, [tv]);
  const toggleTv = () => {
    tvFocus.current = document.activeElement?.classList.contains('screen__tv') ?? false;
    setTv((x) => !x);
  };

  // TV mode is a full-screen picture; Escape closes it.
  useEffect(() => {
    if (!tv) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTv(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tv]);

  // Keyboard: ← / → change station, 1–9 pick a key from the open list, Space turns the radio
  // on/off. (Knobs, sliders, tabs and form fields keep their own keys.)
  const keysRef = useRef({
    step: r.stepStation,
    list: bandStations,
    tune: r.tuneTo,
    toggle: () => {},
  });
  keysRef.current = {
    step: r.stepStation,
    list: bandStations,
    tune: r.tuneTo,
    toggle: () => (r.powered ? r.powerOff() : void r.powerOn()),
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const el = e.target as HTMLElement | null;
      if (
        el?.closest(
          'input, textarea, select, [role="slider"], [role="tab"], [contenteditable="true"], dialog',
        )
      )
        return;
      const k = keysRef.current;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        k.step(e.key === 'ArrowRight' ? 1 : -1);
      } else if (/^[1-9]$/.test(e.key)) {
        const st = k.list[Number(e.key) - 1];
        if (st) {
          e.preventDefault();
          k.tune(st.id);
        }
      } else if (e.key === ' ' && !el?.closest('button, a, [role="button"]')) {
        e.preventDefault();
        k.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  let statusLine = '';
  if (r.fault)
    statusLine = ''; // the recovery panel says it
  else if (r.status === 'loading') statusLine = L('loading');
  else if (r.status === 'empty') statusLine = L('noSongs');
  else if (r.status === 'warming') statusLine = L('loading');
  else if (r.status === 'tuning') statusLine = L('tuning');
  else if (r.status === 'ad') statusLine = `${tr('te', 'adBreak')} / ${tr('en', 'adBreak')}`;

  return (
    <div
      className={`room ${night ? 'room--night' : ''} ${reducedMotion ? 'reduced-motion' : ''} ${playing ? 'is-playing' : ''}`}
    >
      <main className="cabinet" aria-label={`${name.en} · ${tagline[lang]}`}>
        <header className="cabinet__top">
          <div className="cabinet__rail">
            <PowerSwitch
              on={r.powered}
              labelTe={tr('te', 'power')}
              labelEn={tr('en', 'power')}
              ariaLabel={r.powered ? L('powerOffLabel') : L('powerOnLabel')}
              onToggle={() => (r.powered ? r.powerOff() : void r.powerOn())}
            />
            <OnAirLamp
              on={playing}
              text={playing ? `${tr('te', 'onAir')} · ${tr('en', 'onAir')}` : `${L('offAir')}`}
            />
          </div>
          <div className="nameplate">
            <h1>
              <span className="nameplate__name" lang="en">
                {name.en}
              </span>
              <span className="nameplate__tagline" lang="te">
                {tagline.te}
              </span>
            </h1>
          </div>
        </header>

        <div className="cabinet__face">
          <TuningDial
            stations={r.dial}
            currentId={r.station?.id}
            currentFreq={freq}
            powered={r.powered}
            lang={lang}
            readout={readout}
            tuneFx={r.tuneFx}
            onTune={r.tuneTo}
            onStep={r.stepStation}
            prevLabel={L('prevStation')}
            nextLabel={L('nextStation')}
            isEmpty={r.isEmpty}
            bandLabels={{ songs: L('songs'), stories: L('stories') }}
            soonLabel={L('soon')}
          />

          <section
            className={`screen ${tv ? 'screen--tv' : ''} ${r.powered ? 'screen--on' : 'screen--off'}`}
            aria-label={L('pictureWindow')}
            tabIndex={-1}
          >
            {tv ? (
              <div className="screen__bar">
                <span className={`screen__live ${playing ? 'screen__live--on' : ''}`}>
                  <i aria-hidden="true" />
                  {playing ? L(r.live ? 'live' : 'onAir') : L('offAir')}
                </span>
                <span className="screen__station" lang={lang}>
                  {r.station ? `${r.station.icon ?? ''} ${r.station.label[lang]}` : ''}
                </span>
                <button
                  type="button"
                  className="screen__tv"
                  aria-pressed={tv}
                  aria-label={tv ? L('tvOff') : L('tvOn')}
                  title={tv ? L('tvOff') : L('tvOn')}
                  onClick={toggleTv}
                >
                  {tv ? '✕' : `📺 ${L('tv')}`}
                </button>
              </div>
            ) : null}

            <PictureWindow
              ref={windowRef}
              playerHostRef={playerHostRef}
              title={L('pictureWindow')}
            />

            <div className="screen__info">
              {!tv ? (
                <div className="screen__bar">
                  <span className={`screen__live ${playing ? 'screen__live--on' : ''}`}>
                    <i aria-hidden="true" />
                    {playing ? L(r.live ? 'live' : 'onAir') : L('offAir')}
                  </span>
                  <span className="screen__station" lang={lang}>
                    {r.station ? `${r.station.icon ?? ''} ${r.station.label[lang]}` : ''}
                  </span>
                  <button
                    type="button"
                    className="screen__tv"
                    aria-pressed={tv}
                    aria-label={tv ? L('tvOff') : L('tvOn')}
                    title={tv ? L('tvOff') : L('tvOn')}
                    onClick={toggleTv}
                  >
                    {tv ? '✕' : `📺 ${L('tv')}`}
                  </button>
                </div>
              ) : null}
              <div aria-live="polite" aria-atomic="true">
                {r.data && r.empty ? (
                  <div className="soon" data-testid="coming-soon">
                    <p className="soon__title">
                      <span lang="te">{tr('te', 'comingSoon')}</span> ·{' '}
                      <span lang="en">{tr('en', 'comingSoon')}</span>
                    </p>
                    <p className="soon__station">{r.station?.label[lang]}</p>
                    <p className="soon__body">{L('comingSoonBody')}</p>
                  </div>
                ) : !r.powered ? (
                  <button
                    type="button"
                    className="turnon"
                    onClick={() => void r.powerOn()}
                    disabled={!r.dial.length}
                  >
                    <span className="turnon__icon" aria-hidden="true">
                      ⏻
                    </span>
                    <span className="turnon__text">
                      <span lang="te">{tr('te', 'turnOn')}</span>
                      <span lang="en">{tr('en', 'turnOn')}</span>
                    </span>
                  </button>
                ) : (
                  <div className="nowcard">
                    <p className="nowcard__title" data-testid="now-title" key={title}>
                      {title || statusLine || '…'}
                    </p>
                    {channel ? <p className="nowcard__channel">{channel.label[lang]}</p> : null}
                    {track ? (
                      <div className="progress" aria-hidden="true">
                        <div className="progress__bar">
                          <span style={{ width: `${progress}%` }} />
                        </div>
                        <div className="progress__times">
                          <span>{formatClock(elapsed)}</span>
                          <span>
                            −{formatClock(left)} {L('remaining')}
                          </span>
                        </div>
                      </div>
                    ) : null}
                    {nextTitle ? (
                      <p className="nowcard__next">
                        <b>{L('next')}</b> {nextTitle}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
              {statusLine && r.powered && r.status !== 'empty' && title ? (
                <p className="status" role="status">
                  {statusLine}
                </p>
              ) : null}
              {r.powered && track?.np.fallback ? (
                <p className="status">{L('fallbackMode')}</p>
              ) : null}
            </div>
            {/* always mounted, so screen readers announce the fault and each retry's result */}
            <p className="sr-only" role="status" data-testid="recovery-status">
              {trouble ? `${trouble.title}. ${trouble.note || trouble.body}` : ''}
            </p>
            {r.fault && trouble ? (
              <StationRecovery
                program={recoveryProgram({
                  fault: r.fault,
                  retry: r.retryState,
                  lang,
                  stations: others,
                  programmes,
                  channels: (info?.channels ?? []).map((c) => ({
                    name: c.label[lang],
                    url: channelUrl(c),
                  })),
                })}
                stationIds={others.map((s) => s.id)}
                onRetry={r.retry}
                onTune={r.tuneTo}
                fallback={{ title: trouble.title, retry: L('retry') }}
              />
            ) : null}
          </section>

          <section className="stations" aria-labelledby="stations-title">
            <h2 className="sr-only" id="stations-title">
              {L('stations')}
            </h2>
            <StationKeys
              stations={r.dial}
              currentId={r.station?.id}
              lang={lang}
              band={band}
              onBand={setBand}
              isEmpty={r.isEmpty}
              labels={{
                songs: both('songs'),
                stories: both('stories'),
                bands: L('bands'),
                soon: both('soon'),
              }}
              onTune={r.tuneTo}
            />
            <p className="keyhint" lang={lang}>
              {L('keysHint')}
            </p>
          </section>

          <section className="speaker" aria-label={L('volume')}>
            <div className="grille" aria-hidden="true">
              <div className="grille__cloth" />
              <div className="grille__slats" />
            </div>
            <div className="speaker__meters">
              <VuMeter
                active={playing}
                volume={r.volume}
                seed={track?.np.slotStart ?? 1}
                reducedMotion={reducedMotion}
              />
              <div className="controls">
                <Knob
                  labelTe={tr('te', 'volume')}
                  labelEn={tr('en', 'volume')}
                  ariaLabel={L('volume')}
                  value={r.volume}
                  min={0}
                  max={100}
                  step={5}
                  valueText={(v) => `${L('volumeValue')} ${Math.round(v)}%`}
                  onChange={r.setVolume}
                  decreaseLabel={L('decrease')}
                  increaseLabel={L('increase')}
                />
                <Knob
                  labelTe={tr('te', 'tuningKnob')}
                  labelEn={tr('en', 'tuningKnob')}
                  ariaLabel={L('tuningKnob')}
                  value={dialIndex}
                  min={0}
                  max={Math.max(0, r.dial.length - 1)}
                  step={1}
                  detents
                  valueText={(v) => {
                    const st = r.dial[Math.round(v)];
                    return st ? `${st.freq} MHz ${st.label[lang]}` : L('stationValue');
                  }}
                  onChange={(v) => {
                    const st = r.dial[v];
                    if (st) r.tuneTo(st.id);
                  }}
                  decreaseLabel={L('decrease')}
                  increaseLabel={L('increase')}
                />
              </div>
            </div>
          </section>
        </div>

        <footer className="cabinet__foot">
          <div className="foot__row">
            <div className="langswitch" role="group" aria-label={L('language')}>
              <button
                type="button"
                aria-pressed={lang === 'te'}
                onClick={() => setLang('te')}
                lang="te"
              >
                తెలుగు
              </button>
              <button
                type="button"
                aria-pressed={lang === 'en'}
                onClick={() => setLang('en')}
                lang="en"
              >
                English
              </button>
            </div>
            <div className="foot__links">
              <button type="button" className="chip" onClick={() => setAbout(true)}>
                ℹ︎ {L('about')}
              </button>
              <a className="chip" href="#status">
                ✓ {L('statusLink')}
              </a>
            </div>
          </div>
          <nav className="channels" aria-label={L('channels')}>
            {info?.channels.map((c) => (
              <a
                key={c.id}
                className="chip chip--yt"
                href={channelUrl(c)}
                target="_blank"
                rel="noopener"
              >
                <span className="chip__yt" aria-hidden="true">
                  ▶
                </span>
                {c.label[lang]}
              </a>
            ))}
          </nav>
        </footer>
        <p className="mobile-note" lang={lang}>
          {L('mobileNote')}
        </p>
      </main>
      <AboutDialog
        open={about}
        onClose={() => setAbout(false)}
        lang={lang}
        title={`${name[lang]} — ${L('about')}`}
        body={L('aboutBody')}
        sync={L(r.live ? 'aboutSyncLive' : 'aboutSync')}
        artist={info?.artistName ?? ''}
        channelsLabel={L('channels')}
        channels={info?.channels ?? []}
        closeLabel={L('close')}
      />
    </div>
  );
}
