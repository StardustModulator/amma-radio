import type { StationConfig } from '../lib/types';

interface Props {
  stations: StationConfig[];
  currentId?: string;
  lang: 'te' | 'en';
  groupLabel: string;
  onTune: (id: string) => void;
}

/**
 * The station keys: one big ivory piano key per station that has something to play, like the
 * band keys of an old valve set. One tap tunes the station.
 */
export function StationKeys({ stations, currentId, lang, groupLabel, onTune }: Props) {
  const other = lang === 'te' ? 'en' : 'te';
  return (
    <div className="keys" role="group" aria-label={groupLabel} data-testid="station-keys">
      {stations.map((s) => (
        <button
          key={s.id}
          type="button"
          className={`key ${s.id === currentId ? 'key--down' : ''}`}
          aria-pressed={s.id === currentId}
          onClick={() => onTune(s.id)}
          data-station={s.id}
        >
          <span className="key__lamp" aria-hidden="true" />
          {s.icon ? (
            <span className="key__icon" aria-hidden="true">
              {s.icon}
            </span>
          ) : null}
          <span className="key__main" lang={lang}>
            {s.label[lang]}
          </span>
          <span className="key__sub" lang={other}>
            {s.label[other]}
          </span>
        </button>
      ))}
    </div>
  );
}
