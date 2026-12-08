import { useEffect, useState, type ReactNode } from 'react';
import { BANDS, bandOf, type Band } from '../lib/stations';
import type { StationConfig } from '../lib/types';

const MIN = 88;
const MAX = 108;
export const freqToPct = (f: number) =>
  ((Math.min(MAX, Math.max(MIN, f)) - MIN) / (MAX - MIN)) * 100;

interface Props {
  /** Stations on the dial, in frequency order. */
  stations: StationConfig[];
  /** id of the station the needle is on */
  currentId?: string;
  currentFreq: number;
  powered: boolean;
  lang: 'te' | 'en';
  /** Frequency window: what is tuned in right now. */
  readout: { freq: string; name: string; sub?: string };
  /** Bumped on each station change → needle sweep + static flicker. */
  tuneFx: number;
  onTune: (id: string) => void;
  onStep: (delta: number) => void;
  prevLabel: string;
  nextLabel: string;
  /** Stations with nothing to play yet are drawn faded. */
  isEmpty?: (id: string) => boolean;
  /** Printed over each half of the scale ("పాటలు" | "కథలు"). */
  bandLabels?: Record<Band, string>;
  /** Said for a station with nothing yet ("త్వరలో" | "Coming soon"). */
  soonLabel?: string;
  children?: ReactNode;
}

/** Where each band sits on the scale (from its first to its last station, plus a margin). */
function bandRegions(stations: readonly StationConfig[]) {
  const out: { band: Band; left: number; width: number }[] = [];
  for (const band of BANDS) {
    const f = stations.filter((s) => bandOf(s) === band).map((s) => Number(s.freq));
    if (!f.length) continue;
    const from = freqToPct(Math.min(...f) - 0.7);
    const to = freqToPct(Math.max(...f) + 0.7);
    out.push({ band, left: from, width: to - from });
  }
  return out;
}

export function TuningDial(p: Props) {
  const [tuning, setTuning] = useState(false);
  useEffect(() => {
    if (!p.tuneFx) return;
    setTuning(true);
    const t = window.setTimeout(() => setTuning(false), 750);
    return () => window.clearTimeout(t);
  }, [p.tuneFx]);

  const ticks = [];
  for (let f = MIN; f <= MAX; f += 0.5) {
    const x = 20 + (freqToPct(f) / 100) * 560;
    const major = f % 4 === 0;
    const mid = Number.isInteger(f);
    ticks.push(
      <line
        key={f}
        x1={x}
        x2={x}
        y1={14}
        y2={major ? 34 : mid ? 28 : 22}
        className={major ? 'tick tick--major' : 'tick'}
      />,
    );
    if (major && f !== MAX)
      // (no "108": the MHz unit sits at the end of the scale)
      ticks.push(
        <text key={`t${f}`} x={x} y={50} className="dial__num" textAnchor="middle">
          {f}
        </text>,
      );
  }
  const pct = freqToPct(p.currentFreq);
  return (
    <div
      className={`dial ${p.powered ? 'dial--on' : ''} ${tuning ? 'dial--tuning' : ''}`}
      data-testid="dial"
      data-tuning={tuning}
    >
      <div className="dial__head">
        <button
          type="button"
          className="dial__step"
          onClick={() => p.onStep(-1)}
          aria-label={p.prevLabel}
          title={p.prevLabel}
          data-testid="station-prev"
        >
          ◀
        </button>
        <div
          className="dial__readout"
          data-testid="freq-display"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="dial__mhz">
            <b data-testid="freq-value">{p.readout.freq}</b> MHz
          </span>
          <span className="dial__name" lang={p.lang} data-testid="station-name">
            {p.readout.name}
          </span>
          {p.readout.sub ? <span className="dial__sub">{p.readout.sub}</span> : null}
        </div>
        <button
          type="button"
          className="dial__step"
          onClick={() => p.onStep(1)}
          aria-label={p.nextLabel}
          title={p.nextLabel}
          data-testid="station-next"
        >
          ▶
        </button>
      </div>
      <div className="dial__scale">
        <svg
          viewBox="0 0 600 92"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="dial__svg"
        >
          <line x1="20" x2="580" y1="14" y2="14" className="tick" />
          {ticks}
          <text x="590" y="50" className="dial__unit" textAnchor="end">
            MHz
          </text>
        </svg>
        {p.bandLabels ? (
          <div className="dial__regions" aria-hidden="true">
            {bandRegions(p.stations).map((r) => (
              <span
                key={r.band}
                className={`dial__region dial__region--${r.band}`}
                style={{ left: `${r.left}%`, width: `${r.width}%` }}
                lang={p.lang}
              >
                <i>{p.bandLabels?.[r.band]}</i>
              </span>
            ))}
          </div>
        ) : null}
        <div className="dial__stations">
          {p.stations.map((s) => {
            const soon = p.isEmpty?.(s.id) && p.soonLabel ? ` · ${p.soonLabel}` : '';
            return (
              <button
                type="button"
                key={s.id}
                tabIndex={-1}
                className={`dial__station ${s.id === p.currentId ? 'dial__station--active' : ''} ${p.isEmpty?.(s.id) ? 'dial__station--empty' : ''}`}
                style={{ left: `${freqToPct(Number(s.freq))}%` }}
                onClick={() => p.onTune(s.id)}
                aria-label={`${s.freq} MHz ${s.label[p.lang]}${soon}`}
                title={`${s.freq} MHz · ${s.label[p.lang]}${soon}`}
                data-station={s.id}
              >
                <b>{s.freq}</b>
                <span lang={p.lang}>{s.icon ?? s.short[p.lang]}</span>
              </button>
            );
          })}
        </div>
        <div
          className="dial__needle-track"
          style={{ transform: `translateX(${pct}%)` }}
          data-testid="needle"
          data-freq={p.currentFreq}
        >
          <span className="dial__needle" />
        </div>
        <div className="dial__noise" aria-hidden="true" />
      </div>
      {p.children ? <div className="dial__card">{p.children}</div> : null}
    </div>
  );
}
