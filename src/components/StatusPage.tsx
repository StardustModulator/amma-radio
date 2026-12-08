import { useEffect, useState } from 'react';
import { t as tr, type Lang } from '../lib/i18n';
import type { HealthFile, IneligibleReason, PublicStationInfo } from '../lib/types';
import { dataUrl } from '../useRadio';

const REASON: Record<IneligibleReason, string> = {
  short: 'Short clip (teaser or greeting), not a full song',
  too_short: 'Shorter than the minimum length',
  too_long: 'Longer than the maximum length',
  live: 'Live stream or upcoming premiere',
  private: 'Private or unlisted on YouTube',
  not_embeddable: 'Embedding is turned off on YouTube',
  denied: 'Blocked in config/stations.json',
  removed: 'Removed from YouTube',
};

const SOURCE: Record<string, string> = {
  api: 'YouTube Data API ✅',
  ytdlp: 'keyless listing (works, but add the API key for reliability)',
  'rss-only': 'RSS only ⚠️ (latest 15 uploads; durations unknown)',
  none: 'not reachable ❌',
};

const ist = (iso: string | undefined) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(new Date(iso)) + ' IST'
    : 'never';

/** #status: what the last refresh saw — every upload, where it went, and anything stuck. */
export function StatusPage({ lang }: { lang: Lang }) {
  const [health, setHealth] = useState<HealthFile | null>();
  const [info, setInfo] = useState<PublicStationInfo>();
  useEffect(() => {
    fetch(dataUrl('health.json'), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setHealth)
      .catch(() => setHealth(null));
    fetch(dataUrl('station.json'), { cache: 'no-store' })
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => {});
  }, []);

  const pending = Object.entries(health?.pending ?? {});
  return (
    <main className="statuspage" data-testid="status-page">
      <p>
        <a href="#">← {tr(lang, 'statusBack')}</a>
      </p>
      <h1>
        {tr(lang, 'statusTitle')} · {info?.stationName[lang]}
      </h1>
      {health === undefined ? <p>…</p> : null}
      {health === null ? (
        <p>No health report yet (it is written by the next refresh run).</p>
      ) : null}
      {health ? (
        <>
          <p>Last checked: {ist(health.generatedAt)}</p>
          {health.alerts.length ? (
            <section className="statuspage__alerts">
              <h2>Needs attention</h2>
              <ul>
                {health.alerts.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </section>
          ) : pending.length ? (
            <p className="statuspage__ok">
              ⏳ {pending.length} upload(s) are still being sorted; they are retried every run.
            </p>
          ) : (
            <p className="statuspage__ok">✅ Every upload YouTube lists is sorted.</p>
          )}
          <h2>Stations</h2>
          <ul>
            {(info?.stations ?? []).map((s) => (
              <li key={s.id}>
                {s.icon} {s.label[lang]} ({s.freq} MHz): {health.stations[s.id] ?? 0}
                {health.stations[s.id]
                  ? ''
                  : ' — coming soon (starts by itself after the first upload)'}
              </li>
            ))}
          </ul>
          {health.channels.map((c) => (
            <section key={c.id}>
              <h2>{c.label[lang]}</h2>
              <ul>
                <li>Read via: {SOURCE[c.source] ?? c.source}</li>
                <li>Upload list last read: {ist(c.lastListedAt)}</li>
                <li>
                  On YouTube: {c.listed} · on the radio: {c.onAir}
                </li>
                {c.newest ? (
                  <li>
                    Newest: <a href={`https://youtu.be/${c.newest.id}`}>{c.newest.title}</a> (
                    {ist(c.newest.publishedAt)}) — {c.newest.onAir ? 'on air ✅' : 'not on air'}
                  </li>
                ) : null}
              </ul>
              {c.skipped.length ? (
                <details>
                  <summary>Not played ({c.skipped.length})</summary>
                  <ul>
                    {c.skipped.map((s) => (
                      <li key={s.id}>
                        <a href={`https://youtu.be/${s.id}`}>{s.title}</a> — {REASON[s.reason]}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>
          ))}
          {pending.length ? (
            <section>
              <h2>Waiting to be sorted ({pending.length})</h2>
              <ul>
                {pending.map(([id, p]) => (
                  <li key={id}>
                    <a href={`https://youtu.be/${id}`}>{p.title}</a> — first seen {ist(p.since)},
                    retried every run
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
