import { createParser } from '@openuidev/react-lang';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import config from '../../config/stations.json';
import { recoveryLibrary, StationRecovery } from '../../src/components/StationRecovery';
import { alternatives, pickFault, recoveryProgram, type Fault } from '../../src/lib/recovery';
import { dialOrder, findStation } from '../../src/lib/stations';
import type { StationConfig } from '../../src/lib/types';

const dial = dialOrder(config.stations as unknown as StationConfig[]);
const telugu = findStation(dial, 'telugu')!;
const ids = (s: StationConfig[]) => s.map((x) => x.id);
const programmes = (id: string) => (id === 'hindi' ? 0 : 7);
const channels = [{ name: 'Canción "Ñandú" \\ हिन्दी', url: 'https://www.youtube.com/@x' }];

const program = (fault: Fault, stations: StationConfig[] = [], lang: 'te' | 'en' = 'te') =>
  recoveryProgram({ fault, retry: 'idle', lang, stations, programmes, channels });
const parse = (text: string) =>
  createParser(recoveryLibrary.toJSONSchema(), recoveryLibrary.root).parse(text);
const render = (text: string) =>
  renderToStaticMarkup(
    createElement(StationRecovery, {
      program: text,
      stationIds: [],
      onRetry: () => {},
      onTune: () => {},
      fallback: { title: 'FALLBACK', retry: 'x' },
    }),
  );

describe('pickFault', () => {
  const ok = {
    offline: false,
    hasData: true,
    dataFailed: false,
    playerFailed: false,
    stationFailed: false,
  };
  it('reports nothing while all is well, or when only a background refresh failed', () => {
    expect(pickFault(ok)).toBeUndefined();
    expect(pickFault({ ...ok, dataFailed: true })).toBeUndefined();
  });
  it('reports the cause furthest upstream', () => {
    const all = {
      offline: true,
      hasData: false,
      dataFailed: true,
      playerFailed: true,
      stationFailed: true,
    };
    expect(pickFault(all)).toBe('offline');
    expect(pickFault({ ...all, offline: false })).toBe('data');
    expect(pickFault({ ...all, offline: false, hasData: true })).toBe('player');
    expect(pickFault({ ...ok, stationFailed: true })).toBe('station');
  });
});

describe('alternatives', () => {
  it('offers only other stations with programmes that have not failed, same language first', () => {
    const got = ids(alternatives(dial, telugu, programmes, ['english']));
    expect(got).toEqual(['stories-te', 'bhakti', 'spanish', 'french']);
  });
  it('offers nothing when nothing else can play', () => {
    expect(alternatives(dial, telugu, () => 0, [])).toEqual([]);
    expect(alternatives(dial, telugu, programmes, ids(dial))).toEqual([]);
  });
});

describe('recovery program', () => {
  it.each(['offline', 'data', 'player', 'station'] as const)('%s parses cleanly', (fault) => {
    for (const lang of ['te', 'en'] as const) {
      const { meta, root } = parse(
        program(fault, alternatives(dial, telugu, programmes, []), lang),
      );
      expect(meta.errors).toEqual([]);
      expect(meta.unresolved).toEqual([]);
      expect(root?.typeName).toBe('RecoveryPanel');
    }
  });

  it('renders through OpenUI with both names of every station intact', () => {
    const others = alternatives(dial, telugu, programmes, []);
    const html = render(program('station', others));
    for (const s of others) {
      expect(html).toContain(`<b lang="te">${s.label.te}</b>`);
      expect(html).toContain(`<span lang="en">${s.label.en}</span>`);
      expect(html).toContain(`data-recovery-station="${s.id}"`);
    }
    expect(html).not.toContain('FALLBACK');
    expect(html).not.toContain('youtube.com');
  });

  it('keeps accents, quotes and scripts in channel names when no station is left', () => {
    const html = render(program('station'));
    expect(html).toContain('Canción &quot;Ñandú&quot; \\ हिन्दी');
    expect(html).toContain('href="https://www.youtube.com/@x"');
  });

  it('offers no alternatives offline, because none would play', () => {
    const html = render(program('offline', alternatives(dial, telugu, programmes, [])));
    expect(html).not.toContain('recovery__option');
    expect(html).toContain('recovery__retry');
  });
});
