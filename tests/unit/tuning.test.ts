import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyVideo } from '../../src/lib/classify';
import { activeStations } from '../../src/lib/config';
import { classify } from '../../src/lib/eligibility';
import { dialOrder, stepStation } from '../../src/lib/stations';
import { staticGain } from '../../src/lib/tuning-static';
import type { ChannelConfig, Rules, StationsConfig } from '../../src/lib/types';

const SONGS = 'UC6ygpyydpFHCJK_KiXRUVNQ';
const ENGLISH = 'UCQKMrYMfL82ZV2XNAM9IkAw';
const STORIES = 'UCRVSCAEXnJsDOn3yPQo3gPA';
const config = JSON.parse(
  readFileSync(join(__dirname, '../../config/stations.json'), 'utf8'),
) as StationsConfig;
const chan = (id: string) => config.channels.find((c) => c.id === id) as ChannelConfig;

describe('the dial', () => {
  const order = dialOrder(activeStations(config));
  it('lists the configured stations in frequency order', () => {
    expect(order.map((s) => `${s.freq} ${s.id}`)).toEqual([
      '88.6 mix',
      '91.2 bhakti',
      '93.8 telugu',
      '96.4 hindi',
      '99.0 english',
      '101.6 spanish',
      '104.2 french',
      '106.8 katha',
    ]);
    // sorted numerically, not as text ("101.6" < "88.6" as strings)
    expect(dialOrder([...order].reverse()).map((s) => s.id)).toEqual(order.map((s) => s.id));
  });
  it('◀ ▶ step and wrap around', () => {
    expect(stepStation(order, 'mix', 1)?.id).toBe('bhakti');
    expect(stepStation(order, 'mix', -1)?.id).toBe('katha');
    expect(stepStation(order, 'katha', 1)?.id).toBe('mix');
    expect(stepStation(order, 'mix', 2)?.id).toBe('telugu');
    expect(stepStation(order, undefined, 1)?.id).toBe('mix');
    expect(stepStation([], 'mix', 1)).toBeUndefined();
  });
  it('skips stations with nothing on air (unless all are empty)', () => {
    const full = new Set(['mix', 'bhakti', 'spanish', 'katha']);
    const empty = (id: string) => !full.has(id);
    expect(stepStation(order, 'bhakti', 1, empty)?.id).toBe('spanish');
    expect(stepStation(order, 'spanish', -1, empty)?.id).toBe('bhakti');
    expect(stepStation(order, 'katha', 1, empty)?.id).toBe('mix');
    expect(stepStation(order, 'mix', 1, () => true)?.id).toBe('bhakti');
  });
});

describe('tuning static', () => {
  it('follows the volume knob and is silent when off or muted', () => {
    expect(staticGain(70, false)).toBe(0);
    expect(staticGain(0, true)).toBe(0);
    expect(staticGain(100, true)).toBeCloseTo(0.3);
    expect(staticGain(50, true)).toBeCloseTo(0.15);
    expect(staticGain(25, true)).toBeLessThan(staticGain(80, true));
  });
});

describe("Amma's channels (config/stations.json)", () => {
  const ctx = { channels: config.channels, playlists: [], membership: {}, overrides: {} };
  it('the stories channel is always Telugu katha, even with song-like titles', () => {
    for (const title of ['అగాధం లోకి', 'comedy track 2', 'Hindi song remix', 'FoodComedy 1']) {
      const c = classifyVideo({ id: 'v', title, channelId: STORIES }, ctx);
      expect([c.kind, c.lang], title).toEqual(['katha', 'te']);
    }
  });
  it('the English channel is songs in English, Spanish or French', () => {
    const c = (title: string) => classifyVideo({ id: 'v', title, channelId: ENGLISH }, ctx);
    expect(c('The Perfect Song For Your Fiancée 💍  My Beautiful Dream')).toMatchObject({
      kind: 'song',
      lang: 'en',
    });
    expect(c('Canción para mamá')).toMatchObject({ kind: 'song', lang: 'es' });
    expect(c('Une chanson pour maman')).toMatchObject({ kind: 'song', lang: 'fr' });
    expect(c('हिन्दी गीत')).toMatchObject({ lang: 'en' });
  });
  it('the songs channel defaults to Telugu', () => {
    const c = classifyVideo({ id: 'v', title: 'vennela', channelId: SONGS }, ctx);
    expect([c.kind, c.lang]).toEqual(['song', 'te']);
  });
  it('long stories (49 min) and short comedy skits play on the stories channel', () => {
    const rules = { ...config.rules, ...chan(STORIES).rules } as Rules;
    const v = { embeddable: true, privacyStatus: 'public', liveBroadcastContent: 'none' };
    expect(classify({ ...v, id: 'a', durationSec: 2939 }, rules, 'not_short')).toBeUndefined();
    expect(classify({ ...v, id: 'b', durationSec: 55 }, rules, 'not_short')).toBeUndefined();
    expect(classify({ ...v, id: 'c', durationSec: 14 }, rules, 'short')).toBeUndefined();
    expect(classify({ ...v, id: 'd', durationSec: 3 }, rules, 'short')).toBe('short');
  });
  it('on the songs channels, Shorts of a minute or more are songs; shorter ones are teasers', () => {
    const v = { embeddable: true, privacyStatus: 'public', liveBroadcastContent: 'none' };
    expect(classify({ ...v, id: 'a', durationSec: 70 }, config.rules, 'short')).toBeUndefined();
    expect(classify({ ...v, id: 'b', durationSec: 15 }, config.rules, 'short')).toBe('short');
    expect(classify({ ...v, id: 'c', durationSec: 4000 }, config.rules, 'not_short')).toBe(
      'too_long',
    );
  });
});
