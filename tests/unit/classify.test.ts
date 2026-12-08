import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  classifyVideo,
  detectBhakti,
  detectLanguage,
  isSerialEpisode,
  type ClassifyContext,
} from '../../src/lib/classify';
import { activeStations } from '../../src/lib/config';
import { stationIncludes } from '../../src/lib/schedule';
import { stationIsEmpty } from '../../src/useRadio';
import type { PlaylistConfig, ScheduleFile, StationsConfig } from '../../src/lib/types';

// The real config: the tests check what her real uploads turn into.
const cfg = JSON.parse(readFileSync('config/stations.json', 'utf8')) as StationsConfig;
const SONGS = 'UC6ygpyydpFHCJK_KiXRUVNQ';
const ENGLISH = 'UCQKMrYMfL82ZV2XNAM9IkAw';
const STORIES = 'UCRVSCAEXnJsDOn3yPQo3gPA';
const ctx: ClassifyContext = {
  channels: cfg.channels,
  playlists: [],
  membership: {},
  overrides: {},
};
const cls = (title: string, channelId = SONGS, desc?: string) =>
  classifyVideo({ id: 'x', title, channelId, ...(desc ? { desc } : {}) }, ctx);

// [title, channel, kind, lang, category, deity] — her real uploads (December 2026).
type Row = [string, string, string, string, string, string?];
const REAL: Row[] = [
  ['అమ్మా బాలా రావమ్మా కరుణింపగ రావమ్మా', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['బాలా త్రిపుర మాతా శరణు వేడితి.', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['శ్రీ లలితా పరమేశ్వరి భక్తి గీతం', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['శ్రీ వైభవ లక్ష్మీ దేవి  హారతి పాట', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['శివ నామమే మధురాతి మధురము', SONGS, 'song', 'te', 'bhakti', 'shiva'],
  ['సోమవార వ్రత విధానం', SONGS, 'song', 'te', 'bhakti', 'shiva'],
  ['శ్రీశైల మల్లన్నా శరణు', SONGS, 'song', 'te', 'bhakti', 'shiva'],
  ['ఓం నమో నారాయణాయ', SONGS, 'song', 'te', 'bhakti', 'vishnu'],
  ['narayana seranu', SONGS, 'song', 'te', 'bhakti', 'vishnu'],
  ['gokarna shivaya namah', SONGS, 'song', 'te', 'bhakti', 'shiva'],
  ['Oom Shankara Paahimam', SONGS, 'song', 'te', 'bhakti', 'shiva'],
  ['sri maha lakshmi kataaksham', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['ayyappa swami seranam', SONGS, 'song', 'te', 'bhakti', 'ayyappa'],
  ['gayatri matha', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['brahmacharini', SONGS, 'song', 'te', 'bhakti', 'devi'],
  ['namonamo mahaganesha namo namo', SONGS, 'song', 'te', 'bhakti', 'ganesha'],
  ['Siddhivinayaka2', SONGS, 'song', 'te', 'bhakti', 'ganesha'],
  ['Srikrishnasong1', SONGS, 'song', 'te', 'bhakti', 'krishna'],
  ['telugu romantic  sweet song', SONGS, 'song', 'te', 'general'],
  ['అత్తాకోడళ్లు మైండ్ బ్లోయింగ్ సాంగ్', SONGS, 'song', 'te', 'general'],
  ['happy child telugu song', SONGS, 'song', 'te', 'general'],
  ['vennela', SONGS, 'song', 'te', 'general'],
  ['kodalammacoffee', SONGS, 'song', 'te', 'general'],
  ['goodmorningattama', SONGS, 'song', 'te', 'general'],
  ['Kal Raat Ek Sapna Aaya 🌙  Hindi Romantic Song', SONGS, 'song', 'hi', 'general'],
  ['लहरों की मीठी धुन सुनता हूँ ✨Most Romantic Hindi Melody', SONGS, 'song', 'hi', 'general'],
  ['The Ultimate Happy Kids Song! 🎈  Fun Hindi song', SONGS, 'song', 'hi', 'general'],
  ['child dream English song', SONGS, 'song', 'en', 'general'],
  ['happy new year, happy new year', SONGS, 'song', 'en', 'general'],
  ['education sweet spanish song 1', ENGLISH, 'song', 'es', 'general'],
  ['Beautiful Spanish song 2 [REMIX]', ENGLISH, 'song', 'es', 'general'],
  [
    'THE ULTIMATE STUDY ANTHEM! 🎓 Education & Dedication Official Lyric Video english song',
    ENGLISH,
    'song',
    'en',
    'general',
  ],
  ['The Perfect Song For Your Fiancée 💍  My Beautiful Dream', ENGLISH, 'song', 'en', 'general'],
  ['comedy track 2', STORIES, 'katha', 'te', 'general'],
  ['షాపింగ్ షాక్    భర్త బేజార్!', STORIES, 'katha', 'te', 'general'],
  ['అగాధం లోకి', STORIES, 'katha', 'te', 'general'],
];

describe('her real uploads are sorted automatically', () => {
  it.each(REAL)('%s', (title, ch, kind, lang, category, deity) => {
    const c = cls(title, ch);
    expect({ kind: c.kind, lang: c.lang, category: c.category, deity: c.deity }).toEqual({
      kind,
      lang,
      category,
      deity,
    });
  });

  it('puts every real upload on at least one station', () => {
    const stations = activeStations(cfg);
    for (const [title, ch] of REAL) {
      const c = cls(title, ch);
      const on = stations.filter((s) =>
        stationIncludes(s, { channelId: ch, kind: c.kind, lang: c.lang, category: c.category }),
      );
      expect(on.length, title).toBeGreaterThan(0);
    }
  });
});

describe('stories uploaded to a song channel', () => {
  it('a title that says story (in any of her languages) makes it a story', () => {
    expect(cls('The Clever Crow | English Story', ENGLISH)).toMatchObject({
      kind: 'katha',
      lang: 'en',
    });
    expect(cls('चालाक लोमड़ी की कहानी')).toMatchObject({ kind: 'katha', lang: 'hi' });
    expect(cls('తెనాలి రామకృష్ణ కథలు')).toMatchObject({ kind: 'katha', lang: 'te' });
    expect(cls('cuento para niños', ENGLISH)).toMatchObject({ kind: 'katha', lang: 'es' });
    expect(cls('funny comedy skit')).toMatchObject({ kind: 'katha' });
  });
  it('…unless it also says song', () => {
    expect(cls('Love Story song', ENGLISH)).toMatchObject({ kind: 'song' });
    expect(cls('కథ పాట')).toMatchObject({ kind: 'song' });
    expect(cls('sri maha lakshmi kataaksham')).toMatchObject({ kind: 'song' });
  });
  it('the first line of the description counts when the title has no clue', () => {
    expect(cls('అగాధం లోకి', SONGS, 'This is a family story. Written by Uma.')).toMatchObject({
      kind: 'katha',
    });
    expect(cls('vennela', SONGS, 'Lyrics by Me Devarakonda Uma, Music by Suno Pro')).toMatchObject({
      kind: 'song',
    });
    // only the first line: a story mentioned further down doesn't count
    expect(cls('vennela', SONGS, 'A lullaby for my grandson.\nThe story behind it…')).toMatchObject(
      { kind: 'song' },
    );
  });
});

describe("a story's language, written in its description", () => {
  // her real description template (it always says "Telugu")
  const TEMPLATE =
    'This is a family story. This story is written by Devarakonda uma M.A.,L.L.B. \n' +
    '"This is an original story written by me [uma devarakonda]." Welcome to Italian Of The East!\n' +
    'Italian Of The East - Telugu.\n';
  it('wins over the "Telugu" in her template', () => {
    for (const [note, lang] of [
      ['This is an English story.', 'en'],
      ['Un cuento en español.', 'es'],
      ['Une histoire en français.', 'fr'],
      ['Hindi story', 'hi'],
    ] as const) {
      expect(cls('The clever fox', STORIES, `${note}\n${TEMPLATE}`).lang, note).toBe(lang);
      expect(cls('The clever fox', STORIES, `${TEMPLATE}${note}`).lang, note).toBe(lang);
    }
  });
  it('without a note, her stories stay Telugu (even with English titles)', () => {
    expect(cls('clever boy', STORIES, TEMPLATE)).toMatchObject({ kind: 'katha', lang: 'te' });
    expect(cls('అగాధం లోకి', STORIES, TEMPLATE)).toMatchObject({ kind: 'katha', lang: 'te' });
  });
  it('Latin-script story words name their language', () => {
    expect(cls('Chalak lomdi ki kahani').lang).toBe('hi');
    expect(cls('Un cuento de la luna').lang).toBe('es');
  });
  it('a song channel upload with song words in its description stays a song', () => {
    expect(cls('Love Story', ENGLISH, 'Lyrics by Uma, music by Suno')).toMatchObject({
      kind: 'song',
    });
    expect(cls('అత్తాకోడళ్ల కామెడీ సాంగ్')).toMatchObject({ kind: 'song' });
  });
});

describe('language', () => {
  it('uses script, explicit words, then all-English titles', () => {
    expect(detectLanguage('శివ గీతం')?.lang).toBe('te');
    expect(detectLanguage('लहरों की मीठी धुन')?.lang).toBe('hi');
    expect(detectLanguage('Canción de cuna')?.lang).toBe('es');
    expect(detectLanguage('Une chanson française')?.lang).toBe('fr');
    expect(detectLanguage('happy birthday amma')?.lang).toBe('en');
    expect(detectLanguage('gokarna shivaya namah')).toBeUndefined();
  });
  it('the English channel only produces en/es/fr, defaulting to English', () => {
    expect(cls('Mi corazón', ENGLISH).lang).toBe('en'); // no clue → channel default
    expect(cls('Mi niña ¿dónde estás?', ENGLISH).lang).toBe('es');
    expect(cls('అమ్మ పాట', ENGLISH).lang).toBe('en'); // Telugu is not allowed there
  });
  it('reads the description, but never takes Telugu from it', () => {
    expect(cls('Mi corazón', ENGLISH, 'A Spanish song translated from Telugu').lang).toBe('es');
    expect(cls('vennela', SONGS, 'Hindi version of my song').lang).toBe('hi');
    expect(cls('Heart song', ENGLISH, 'Telugu lyrics below').lang).toBe('en');
  });
});

describe('bhakti', () => {
  it('finds deities in Telugu, Devanagari and run-together romanised titles', () => {
    expect(detectBhakti('శ్రీ బాల త్రిపుర సుందరి')?.deity).toBe('devi');
    expect(detectBhakti('ॐ नमः शिवाय')?.deity).toBe('shiva');
    expect(detectBhakti('Srikrishnasong2')?.deity).toBe('krishna');
    expect(detectBhakti('sri rama navami')?.deity).toBe('rama');
    expect(detectBhakti('hanuman chalisa')?.deity).toBe('hanuman');
    expect(detectBhakti('bhajan')).toEqual({ why: 'devotional words' });
  });
  it('does not fire on ordinary words that contain a name', () => {
    for (const t of ['family drama song', 'room for love', 'కుటుంబ డ్రామా', 'ఇది మాత్రమే']) {
      expect(detectBhakti(t), t).toBeUndefined();
    }
  });
  it('uses only the first line of the description', () => {
    expect(cls('amma raave', SONGS, 'Sri Bala Tripura Sundari Devi Bhakthi Geetham')).toMatchObject(
      { category: 'bhakti', deity: 'devi' },
    );
    expect(cls('amma raave', SONGS, 'A song for my mother\nOm namah shivaya').category).toBe(
      'general',
    );
  });
});

describe('katha and serials', () => {
  it('detects numbered episodes', () => {
    expect(isSerialEpisode('sri rama kadha 3')).toBe(true);
    expect(isSerialEpisode('srirama kadha2')).toBe(true);
    expect(isSerialEpisode('balakanda part 1')).toBe(true);
    expect(isSerialEpisode('రామాయణం భాగం 4')).toBe(true);
    expect(isSerialEpisode('#story #1 అమ్మ')).toBe(false);
    expect(isSerialEpisode('Siddhivinayaka1')).toBe(false);
  });
  it('a serial on a songs channel is katha; everything on the stories channel is katha', () => {
    expect(cls('sri rama kadha 5')).toMatchObject({ kind: 'katha', serial: true });
    expect(cls('FoodComedy 1', STORIES)).toMatchObject({ kind: 'katha', lang: 'te' });
  });
});

describe('overrides and playlists win', () => {
  it('applies them field by field', () => {
    const playlists: PlaylistConfig[] = [
      { id: 'PLabc1234567890', label: { en: 'x', te: 'x' }, category: 'bhakti', language: 'hi' },
    ];
    const c2: ClassifyContext = {
      ...ctx,
      playlists,
      membership: { PLabc1234567890: ['p1'] },
      overrides: { o1: { kind: 'katha', language: 'fr', category: 'general' } },
    };
    expect(classifyVideo({ id: 'p1', title: 'vennela', channelId: SONGS }, c2)).toMatchObject({
      kind: 'song',
      lang: 'hi',
      category: 'bhakti',
    });
    expect(classifyVideo({ id: 'o1', title: 'శివ గీతం', channelId: SONGS }, c2)).toMatchObject({
      kind: 'katha',
      lang: 'fr',
      category: 'general',
    });
  });
});

describe('stations', () => {
  const stations = activeStations(cfg);
  const st = (id: string) => stations.find((s) => s.id === id)!;
  it('come from config, with unique ids and frequencies on the FM band', () => {
    expect(stations.map((s) => s.id)).toEqual([
      'bhakti',
      'telugu',
      'hindi',
      'english',
      'spanish',
      'french',
      'stories-te',
      'stories-hi',
      'stories-en',
      'stories-es',
      'stories-fr',
    ]);
    expect(new Set(stations.map((s) => s.freq)).size).toBe(stations.length);
    for (const s of stations) {
      expect(Number(s.freq)).toBeGreaterThanOrEqual(88);
      expect(Number(s.freq)).toBeLessThanOrEqual(108);
    }
  });
  it('match by kind, language and category', () => {
    const bhaktiTe = { channelId: SONGS, kind: 'song', lang: 'te', category: 'bhakti' } as const;
    const loveTe = { channelId: SONGS, kind: 'song', lang: 'te', category: 'general' } as const;
    const es = { channelId: ENGLISH, kind: 'song', lang: 'es', category: 'general' } as const;
    const katha = { channelId: STORIES, kind: 'katha', lang: 'te', category: 'general' } as const;
    const bhaktiHi = { channelId: SONGS, kind: 'song', lang: 'hi', category: 'bhakti' } as const;
    const kathaHi = { channelId: STORIES, kind: 'katha', lang: 'hi', category: 'general' } as const;
    expect(stationIncludes(st('bhakti'), bhaktiTe)).toBe(true);
    expect(stationIncludes(st('bhakti'), bhaktiHi)).toBe(true);
    expect(stationIncludes(st('bhakti'), loveTe)).toBe(false);
    expect(stationIncludes(st('bhakti'), { ...katha, category: 'bhakti' })).toBe(false);
    // a language key plays EVERY song in that language, devotional ones included
    expect(stationIncludes(st('telugu'), loveTe)).toBe(true);
    expect(stationIncludes(st('telugu'), bhaktiTe)).toBe(true);
    expect(stationIncludes(st('hindi'), bhaktiHi)).toBe(true);
    expect(stationIncludes(st('telugu'), katha)).toBe(false);
    expect(stationIncludes(st('spanish'), es)).toBe(true);
    expect(stationIncludes(st('english'), es)).toBe(false);
    expect(stationIncludes(st('stories-te'), katha)).toBe(true);
    expect(stationIncludes(st('stories-te'), kathaHi)).toBe(false);
    expect(stationIncludes(st('stories-hi'), kathaHi)).toBe(true);
    expect(stationIncludes(st('stories-te'), loveTe)).toBe(false);
    // kind and category default to song / general
    expect(stationIncludes(st('telugu'), { channelId: SONGS, lang: 'te' })).toBe(true);
  });
  it('empty stations are detected for the "Coming soon" state', () => {
    const sched: ScheduleFile = {
      version: 1,
      generatedAt: 0,
      epoch: 0,
      stations: {
        telugu: { stationId: 'telugu', slots: [{ id: 'a', start: 0, dur: 100 }] },
        french: { stationId: 'french', slots: [] },
      },
      fallbackOrder: { telugu: ['a'], french: [] },
    };
    expect(stationIsEmpty(sched, 'telugu')).toBe(false);
    expect(stationIsEmpty(sched, 'french')).toBe(true);
    expect(stationIsEmpty(sched, 'nope')).toBe(true);
  });
});
