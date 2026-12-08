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
      '88.6 bhakti',
      '90.2 telugu',
      '91.8 hindi',
      '93.4 english',
      '95.0 spanish',
      '96.6 french',
      '99.4 stories-te',
      '101.0 stories-hi',
      '102.6 stories-en',
      '104.2 stories-es',
      '105.8 stories-fr',
    ]);
    // sorted numerically, not as text ("101.6" < "88.6" as strings)
    expect(dialOrder([...order].reverse()).map((s) => s.id)).toEqual(order.map((s) => s.id));
  });
  it('◀ ▶ step and wrap around', () => {
    expect(stepStation(order, 'bhakti', 1)?.id).toBe('telugu');
    expect(stepStation(order, 'bhakti', -1)?.id).toBe('stories-fr');
    expect(stepStation(order, 'stories-fr', 1)?.id).toBe('bhakti');
    expect(stepStation(order, 'bhakti', 2)?.id).toBe('hindi');
    expect(stepStation(order, 'french', 1)?.id).toBe('stories-te'); // songs → stories
    expect(stepStation(order, undefined, 1)?.id).toBe('bhakti');
    expect(stepStation([], 'bhakti', 1)).toBeUndefined();
  });
  it('skips stations with nothing on air (unless all are empty)', () => {
    const full = new Set(['bhakti', 'telugu', 'spanish', 'stories-te']);
    const empty = (id: string) => !full.has(id);
    expect(stepStation(order, 'telugu', 1, empty)?.id).toBe('spanish');
    expect(stepStation(order, 'spanish', -1, empty)?.id).toBe('telugu');
    expect(stepStation(order, 'spanish', 1, empty)?.id).toBe('stories-te');
    expect(stepStation(order, 'stories-te', 1, empty)?.id).toBe('bhakti');
    expect(stepStation(order, 'bhakti', 1, () => true)?.id).toBe('telugu');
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
  const story = (title: string, desc?: string) => {
    const c = classifyVideo({ id: 'v', title, channelId: STORIES, ...(desc ? { desc } : {}) }, ctx);
    return [c.kind, c.lang];
  };
  it('the stories channel is all stories, Telugu unless a video says otherwise', () => {
    // her Telugu skits often have English titles: still Telugu stories
    for (const title of [
      'అగాధం లోకి',
      'comedy track 2',
      'FoodComedy 1',
      'clever boy',
      'old is gold',
      'solar cooking',
      'young taatamma',
      'aunty',
      'happy new year',
      'పెళ్లి పిలుపు Wedding Invitation',
    ]) {
      expect(story(title), title).toEqual(['katha', 'te']);
    }
    expect(
      story('clever boy', 'Welcome to Italian Of The East!\nItalian Of The East - Telugu.'),
    ).toEqual(['katha', 'te']);
  });
  it('the stories channel: Hindi, English, Spanish and French stories when they say so', () => {
    expect(story('Hindi song remix')).toEqual(['katha', 'hi']);
    expect(story('चालाक लोमड़ी की कहानी')).toEqual(['katha', 'hi']);
    expect(story('The Clever Crow | English Story')).toEqual(['katha', 'en']);
    expect(story('The Clever Crow', 'Italian Of The East - English.')).toEqual(['katha', 'en']);
    expect(story('El zorro astuto · cuento en español')).toEqual(['katha', 'es']);
    expect(story('Le renard rusé · histoire en français')).toEqual(['katha', 'fr']);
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
