// Pure, automatic classification of a video: kind (song / katha), language, bhakti or not, deity.
// Nothing here is per-video: new uploads are sorted from their title, description and channel.
// Priority: manual override > playlist > channel setting > title > description > channel default.
import type {
  Category,
  ChannelConfig,
  Classification,
  ClassificationOverride,
  Deity,
  Kind,
  LangCode,
  PlaylistConfig,
} from './types';

const TELUGU = /[ఀ-౿]/;
const DEVANAGARI = /[ऀ-ॿ]/;

// ------------------------------------------------------------------ language

// Explicit language words ("... Hindi Song", "telugu song", "traducida al español").
const LANG_WORDS: [LangCode, RegExp][] = [
  ['hi', /\bhindi\b|हिन्दी|हिंदी|\bkahaa?n(i|iya|iyan|iyaan)\b/],
  ['te', /\btelugu\b|తెలుగు/],
  ['es', /\bspanish\b|español|\bespanol\b|\bcanci[oó]n\b|\bcuentos?\b/],
  ['fr', /\bfrench\b|\bfran[cç]ais(e)?\b|\bchanson\b|\bhistoire\b|\bcontes?\b/],
  ['en', /\benglish\b/],
];

// Small English vocabulary: a title made only of these words is treated as English.
const ENGLISH_WORDS = new Set(
  (
    'a an and the of to in on for with my your our is are be happy new year song songs music kids kid ' +
    'child children dream dreams love life day night good morning evening fun ultimate story stories ' +
    'mother mom amma father friend friends home heart sweet little baby birthday school dance party ' +
    'world sun moon star stars rain sky go we you me i it this that time best welcome wish wishes'
  ).split(' '),
);

export interface LangClue {
  lang: LangCode;
  why: string;
  /**
   * A guess, not a statement: a title made of English words. Good enough for songs, but her
   * Telugu comedy skits often have English titles ("clever boy", "old is gold"), so stories
   * ignore it and need the language written out (or a script) instead.
   */
  weak?: boolean;
}

/** Every language clue in a piece of text, strongest first. */
export function languageClues(text: string): LangClue[] {
  const t = text.toLowerCase();
  const out: LangClue[] = [];
  for (const [lang, re] of LANG_WORDS) if (re.test(t)) out.push({ lang, why: `says ${lang}` });
  if (TELUGU.test(text)) out.push({ lang: 'te', why: 'Telugu script' });
  if (DEVANAGARI.test(text)) out.push({ lang: 'hi', why: 'Devanagari script' });
  if (/[ñ¿¡]/.test(t)) out.push({ lang: 'es', why: 'Spanish characters' });
  if (/[çœèêàù]/.test(t)) out.push({ lang: 'fr', why: 'French characters' });
  const words = t
    .replace(/#\S+/g, ' ')
    .replace(/[^\p{L}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2 && words.every((w) => ENGLISH_WORDS.has(w))) {
    out.push({ lang: 'en', why: 'all-English words', weak: true });
  }
  return out;
}

/** Language from a title alone; undefined when there is no clue. */
export function detectLanguage(title: string): LangClue | undefined {
  return languageClues(title)[0];
}

// ------------------------------------------------------------------ bhakti

// Deity names and devotional words, in Telugu script, Devanagari and the romanised spellings she
// uses. Romanised names match anywhere in a word because her titles are often run together
// ("Srikrishnasong1", "namonamo mahaganesha"); short words need word boundaries.
const L = '(?<![a-z])'; // romanised word start
const DEITY_WORDS: [Deity, RegExp][] = [
  [
    'shiva',
    new RegExp(
      `shiv|${L}siva|shankar|sankar|${L}samba|mallann|srisail|${L}somavar|mahadev|` +
        'శివ|శంకర|సాంబ|మల్లన్న|శ్రీశైల|సోమవార|మహాదేవ|' +
        'शिव|शंकर|महादेव',
    ),
  ],
  ['ganesha', new RegExp('ganes|ganapat|vinayak|ganapathi|గణప|గణేశ|గణనాథ|వినాయక|विनायक|गणेश|गणपति')],
  [
    'devi',
    new RegExp(
      `lakshm|laksm|lalit|tripura|${L}bala\\b|durga|gayatri|annapurn|brahmachar|${L}devi\\b|` +
        `${L}matha\\b|${L}maata\\b|saraswat|parvat|kanakadurg|${L}amma ?vaar|aiswary|` +
        'లక్ష్మ|లలిత|త్రిపుర|బాలా|శ్రీ ?బాల|దుర్గ|గాయత్రి|అన్నపూర్ణ|బ్రహ్మచారిణి|దేవి|మాత(?!్)|' +
        'సరస్వతి|పార్వతి|అమ్మవారు|' +
        'लक्ष्मी|दुर्गा|देवी|माता|सरस्वती|पार्वती',
    ),
  ],
  ['krishna', new RegExp('krishn|govind|gopal|murali|కృష్ణ|గోవింద|గోపాల|మురళి|कृष्ण|गोविंद|गोपाल')],
  ['rama', new RegExp(`${L}rama\\b|sriram|${L}raam|ramayan|(?<!్)రామ|రామాయణ|राम`)],
  [
    'vishnu',
    new RegExp(
      `narayan|vasudev|venkate|srinivas|balaji|vishnu|${L}hari\\b|తిరుపతి|` +
        'నారాయణ|వాసుదేవ|వెంకటే|శ్రీనివాస|బాలాజీ|విష్ణు|' +
        'नारायण|विष्णु|वेंकटेश',
    ),
  ],
  ['ayyappa', new RegExp('ayyapp|sabarimal|అయ్యప్ప|శబరిమల')],
  ['hanuman', new RegExp('hanuman|anjaney|హనుమ|ఆంజనేయ|हनुमान')],
  ['sai', new RegExp('saibaba|sai baba|shirdi|సాయిబాబా|సాయి బాబా|షిర్డీ|साईं')],
];

const DEVOTIONAL_WORDS = new RegExp(
  `bhakt|bhajan|${L}oo?m\\b|${L}namah|${L}namo|${L}s[ae]ran[au]m?\\b|${L}sharan|harathi|aarti|` +
    `${L}vrat|stotr|suprabhat|${L}swami\\b|${L}swamy\\b|kataaksh|` +
    'భక్తి|భజన|ఓం|నమో|నమః|శరణు|శరణం|హారతి|వ్రత|స్తోత్ర|సుప్రభాత|స్వామి|కటాక్ష|' +
    'भक्ति|भजन|आरती|ॐ|नमः|स्तोत्र',
);

export interface BhaktiClue {
  deity?: Deity;
  why: string;
}

/** Is this text devotional? Returns the deity when one is named. */
export function detectBhakti(text: string): BhaktiClue | undefined {
  const t = text.toLowerCase();
  for (const [deity, re] of DEITY_WORDS) if (re.test(t)) return { deity, why: `names ${deity}` };
  if (DEVOTIONAL_WORDS.test(t)) return { why: 'devotional words' };
  return undefined;
}

// ------------------------------------------------------------------ katha (stories, serials)

// Story words that mark an episode of a series when followed by a number.
const STORY_WORDS = /katha|kadha|kdha|#story|ramayan|bhagavat|puran|కథ|కధ|कथा|कहानी/;
const EPISODE = /\b(part|episode|ep|bhagam)\s*\d+|భాగం\s*\d+|\d+\s*(వ|వ భాగం)/;

/** "sri rama kadha 5", "srirama kadha2", "balakanda part 1" → an episode of a serial. */
export function isSerialEpisode(title: string): boolean {
  const t = title.toLowerCase();
  return EPISODE.test(t) || (STORY_WORDS.test(t) && /\d/.test(t.replace(/#\S+/g, '')));
}

// A one-off story or comedy skit uploaded to a song channel ("The Clever Crow | English Story",
// "हिंदी कहानी", "cuento para niños"), in any of her languages. A title that also says "song"
// stays a song ("Love Story song").
const STORY_KIND = new RegExp(
  '\\bstor(y|ies)\\b|\\bkatha(lu)?\\b|\\bkadha(lu)?\\b|\\bkahaa?n(i|iya|iyan|iyaan)\\b|' +
    '\\bcuentos?\\b|\\bhistoire\\b|\\bcontes?\\b|\\bcomedy\\b|\\bcomedia\\b|\\bcom[eé]die\\b|\\bskits?\\b|' +
    'కథ|కధ|కామెడీ|कथा|कहानी|हास्य',
);
const SONG_WORDS = new RegExp(
  '\\bsongs?\\b|\\blyrics?\\b|\\bmelod(y|ies)\\b|\\bmusic(al)?\\b|\\bbhajans?\\b|\\brap\\b|' +
    '\\bpaata(lu)?\\b|\\bpatalu\\b|\\bgeetham\\b|\\bcanci[oó]n(es)?\\b|\\bchansons?\\b|' +
    'పాట|గీతం|భజన|సాంగ్|गीत|गाना|भजन|सॉन्ग',
);
export const saysSong = (text: string): boolean => SONG_WORDS.test(text.toLowerCase());

/** Does this text call the video a story (and not a song)? */
export function looksLikeStory(text: string): boolean {
  const t = text.toLowerCase();
  return STORY_KIND.test(t) && !SONG_WORDS.test(t);
}

// ------------------------------------------------------------------ classify

export interface ClassifyInput {
  id: string;
  title: string;
  channelId: string;
  /** YouTube description (optional; only the first line is used for bhakti). */
  desc?: string;
}

export interface ClassifyContext {
  channels: readonly ChannelConfig[];
  playlists: readonly PlaylistConfig[];
  /** playlistId → video IDs currently in it */
  membership: Readonly<Record<string, readonly string[]>>;
  overrides: Readonly<Record<string, ClassificationOverride>>;
}

const firstLine = (s: string | undefined) => (s ?? '').split(/\r?\n/)[0] ?? '';

export function classifyVideo(v: ClassifyInput, ctx: ClassifyContext): Classification {
  const why: string[] = [];
  const channel = ctx.channels.find((c) => c.id === v.channelId);
  const playlist = ctx.playlists.find((p) => ctx.membership[p.id]?.includes(v.id));
  const ov = ctx.overrides[v.id];
  const serial = isSerialEpisode(v.title);

  // kind
  let kind: Kind;
  if (ov?.kind) {
    kind = ov.kind;
    why.push('kind: override');
  } else if (playlist?.kind) {
    kind = playlist.kind;
    why.push(`kind: playlist ${playlist.id}`);
  } else if (channel?.kind === 'katha') {
    kind = 'katha';
    why.push('kind: stories channel');
  } else if (serial) {
    kind = 'katha';
    why.push('kind: serial episode');
  } else if (looksLikeStory(v.title) && !saysSong(firstLine(v.desc))) {
    kind = 'katha';
    why.push('kind: title says story');
  } else if (!saysSong(v.title) && looksLikeStory(firstLine(v.desc))) {
    kind = 'katha';
    why.push('kind: description says story');
  } else {
    kind = 'song';
    why.push('kind: song');
  }

  // language
  const usable = (c: LangClue) =>
    (!channel?.languages || channel.languages.includes(c.lang)) && !(kind === 'katha' && c.weak);
  const titleClue = languageClues(v.title).find(usable);
  // (Her story descriptions all end "… Telugu."; a language written for a story must win.)
  const descClue = languageClues(v.desc ?? '').find(
    (c) => usable(c) && !(kind === 'katha' && c.lang === 'te'),
  );
  let lang: LangCode;
  if (ov?.language) {
    lang = ov.language;
    why.push('lang: override');
  } else if (playlist?.language && playlist.language !== 'auto') {
    lang = playlist.language;
    why.push(`lang: playlist ${playlist.id}`);
  } else if (channel?.language && channel.language !== 'auto') {
    lang = channel.language;
    why.push('lang: channel setting');
  } else if (titleClue) {
    lang = titleClue.lang;
    why.push(`lang: title ${titleClue.why}`);
  } else if (descClue && descClue.lang !== 'te') {
    // Descriptions often mention "Telugu lyrics" even on translated songs, so Telugu is only
    // ever taken from the title or the channel default.
    lang = descClue.lang;
    why.push(`lang: description ${descClue.why}`);
  } else {
    lang = channel?.defaultLanguage ?? 'te';
    why.push('lang: channel default');
  }

  // bhakti
  let category: Category = 'general';
  let deity: Deity | undefined;
  const titleBhakti = detectBhakti(v.title);
  const descBhakti = titleBhakti ? undefined : detectBhakti(firstLine(v.desc));
  if (ov?.category) {
    category = ov.category;
    why.push('bhakti: override');
  } else if (playlist?.category) {
    category = playlist.category;
    why.push(`bhakti: playlist ${playlist.id}`);
  } else if (titleBhakti) {
    category = 'bhakti';
    why.push(`bhakti: title ${titleBhakti.why}`);
  } else if (descBhakti) {
    category = 'bhakti';
    why.push(`bhakti: description ${descBhakti.why}`);
  }
  if (category === 'bhakti') deity = ov?.deity ?? (titleBhakti ?? descBhakti)?.deity;
  if (ov?.deity) deity = ov.deity;

  return { kind, lang, category, ...(deity ? { deity } : {}), serial, why: why.join('; ') };
}
