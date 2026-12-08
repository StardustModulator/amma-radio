import { useRef, type KeyboardEvent } from 'react';
import { BANDS, bandOf, type Band } from '../lib/stations';
import type { Bilingual, StationConfig } from '../lib/types';

interface Props {
  /** Every station, in dial order. */
  stations: StationConfig[];
  currentId?: string;
  lang: 'te' | 'en';
  /** The list that is open: songs or stories. */
  band: Band;
  onBand: (band: Band) => void;
  isEmpty: (id: string) => boolean;
  labels: { songs: Bilingual; stories: Bilingual; bands: string; soon: Bilingual };
  onTune: (id: string) => void;
}

const BAND_ICON: Record<Band, string> = { songs: '🎵', stories: '📖' };

/**
 * The station keys: two band tabs (Songs · Stories, like the band switch of an old valve set),
 * then one big ivory key per language in the open band. One tap tunes the station; stations
 * with nothing yet are dimmed "coming soon" keys.
 */
export function StationKeys(p: Props) {
  const other = p.lang === 'te' ? 'en' : 'te';
  const tabs = useRef<Record<Band, HTMLButtonElement | null>>({ songs: null, stories: null });
  const playingBand = p.stations.find((s) => s.id === p.currentId);
  const visible = p.stations.filter((s) => bandOf(s) === p.band);

  // Tabs pattern: ← → (and Home / End) move between the two tabs.
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = BANDS.indexOf(p.band);
    let next: Band | undefined;
    if (e.key === 'ArrowRight') next = BANDS[(i + 1) % BANDS.length];
    else if (e.key === 'ArrowLeft') next = BANDS[(i - 1 + BANDS.length) % BANDS.length];
    else if (e.key === 'Home') next = BANDS[0];
    else if (e.key === 'End') next = BANDS[BANDS.length - 1];
    if (!next) return;
    e.preventDefault();
    p.onBand(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="bandkeys">
      <div className="bands" role="tablist" aria-label={p.labels.bands}>
        {BANDS.map((b) => {
          const open = b === p.band;
          const lit = playingBand !== undefined && bandOf(playingBand) === b;
          return (
            <button
              key={b}
              ref={(el) => {
                tabs.current[b] = el;
              }}
              type="button"
              role="tab"
              id={`band-${b}`}
              aria-selected={open}
              aria-controls="band-panel"
              tabIndex={open ? 0 : -1}
              className={`band ${open ? 'band--open' : ''}`}
              onClick={() => p.onBand(b)}
              onKeyDown={onTabKey}
              data-band={b}
            >
              <span className="band__icon" aria-hidden="true">
                {BAND_ICON[b]}
              </span>
              <span className="band__main" lang={p.lang}>
                {p.labels[b][p.lang]}
              </span>
              <span className="band__sub" lang={other}>
                {p.labels[b][other]}
              </span>
              <span className={`band__lamp ${lit ? 'band__lamp--on' : ''}`} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div
        className="keys"
        role="tabpanel"
        id="band-panel"
        aria-labelledby={`band-${p.band}`}
        data-testid="station-keys"
        data-band={p.band}
      >
        {visible.map((s, i) => {
          const soon = p.isEmpty(s.id);
          return (
            <button
              key={s.id}
              type="button"
              className={`key ${s.id === p.currentId ? 'key--down' : ''} ${soon ? 'key--soon' : ''}`}
              aria-pressed={s.id === p.currentId}
              onClick={() => p.onTune(s.id)}
              data-station={s.id}
              data-empty={soon}
              {...(i < 9
                ? { 'aria-keyshortcuts': String(i + 1), title: `${s.freq} MHz · ${i + 1}` }
                : {})}
            >
              <span className="key__lamp" aria-hidden="true" />
              {s.icon ? (
                <span className="key__icon" aria-hidden="true">
                  {s.icon}
                </span>
              ) : null}
              <span className="key__main" lang={p.lang}>
                {s.label[p.lang]}
              </span>
              {soon ? (
                <span className="key__sub key__sub--soon" lang={p.lang}>
                  {p.labels.soon[p.lang]}
                </span>
              ) : (
                <span className="key__sub" lang={other}>
                  {s.label[other]}
                </span>
              )}
              <span className="key__freq" aria-hidden="true">
                {s.freq}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
