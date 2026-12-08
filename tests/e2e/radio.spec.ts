import { expect, test } from '@playwright/test';

// Stub of the YouTube IFrame API: renders a real <iframe> and fakes playback state.
const YT_STUB = `
(function () {
  function Player(el, opts) {
    var f = document.createElement('iframe');
    f.setAttribute('title', 'YouTube video player');
    f.style.width = '100%'; f.style.height = '100%'; f.style.border = '0'; f.style.background = '#111';
    el.replaceWith(f);
    this.f = f; this.opts = opts; this.state = -1; this.t = 0; this.d = 0; this.vid = '';
    var self = this;
    window.__ytPlayer = this;
    setTimeout(function () { opts.events && opts.events.onReady && opts.events.onReady({ target: self }); }, 50);
  }
  Player.prototype.loadVideoById = function (o) {
    this.vid = o.videoId; this.t = o.startSeconds || 0; this.state = 1; this.d = 0;
    window.__ytLoads = (window.__ytLoads || []).concat([o]);
    var self = this;
    setTimeout(function () { self.opts.events.onStateChange({ target: self, data: 1 }); }, 10);
  };
  Player.prototype.seekTo = function (t) { this.t = t; };
  Player.prototype.playVideo = function () { this.state = 1; };
  Player.prototype.pauseVideo = function () { this.state = 2; };
  Player.prototype.stopVideo = function () { this.state = 5; };
  Player.prototype.getCurrentTime = function () { return this.t; };
  Player.prototype.getDuration = function () { return 0; };
  Player.prototype.getPlayerState = function () { return this.state; };
  Player.prototype.getVideoUrl = function () { return 'https://www.youtube.com/watch?v=' + this.vid; };
  Player.prototype.setVolume = function () {};
  Player.prototype.mute = function () {};
  Player.prototype.unMute = function () {};
  Player.prototype.destroy = function () {};
  Player.prototype.getIframe = function () { return this.f; };
  window.YT = { Player: Player, PlayerState: { PLAYING: 1 } };
  setTimeout(function () { window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(); }, 0);
})();`;

test.beforeEach(async ({ page }) => {
  await page.route('https://www.youtube.com/iframe_api', (r) =>
    r.fulfill({ contentType: 'text/javascript', body: YT_STUB }),
  );
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ body: '' }));
});

type MinItem = {
  id: string;
  channelId: string;
  kind?: string;
  lang?: string;
  category?: string;
  durationSec?: number;
};

async function catalog(page: import('@playwright/test').Page): Promise<MinItem[]> {
  return page.evaluate(async () => (await fetch('data/catalog.min.json')).json());
}
const lastLoad = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const l = (window as unknown as { __ytLoads?: { videoId: string }[] }).__ytLoads ?? [];
    return l[l.length - 1]?.videoId;
  });
const key = (page: import('@playwright/test').Page, id: string) =>
  page.getByTestId('station-keys').locator(`[data-station="${id}"]`);
const tab = (page: import('@playwright/test').Page, band: 'songs' | 'stories') =>
  page.locator(`[role="tab"][data-band="${band}"]`);

/** What each station should play, written out independently of the app's own matcher. */
const BELONGS: Record<string, (c: MinItem) => boolean> = {
  bhakti: (c) => c.kind === 'song' && c.category === 'bhakti',
  telugu: (c) => c.kind === 'song' && c.lang === 'te',
  hindi: (c) => c.kind === 'song' && c.lang === 'hi',
  english: (c) => c.kind === 'song' && c.lang === 'en',
  spanish: (c) => c.kind === 'song' && c.lang === 'es',
  french: (c) => c.kind === 'song' && c.lang === 'fr',
  'stories-te': (c) => c.kind === 'katha' && c.lang === 'te',
  'stories-hi': (c) => c.kind === 'katha' && c.lang === 'hi',
  'stories-en': (c) => c.kind === 'katha' && c.lang === 'en',
  'stories-es': (c) => c.kind === 'katha' && c.lang === 'es',
  'stories-fr': (c) => c.kind === 'katha' && c.lang === 'fr',
};
const SONGS = ['bhakti', 'telugu', 'hindi', 'english', 'spanish', 'french'];
const STORIES = ['stories-te', 'stories-hi', 'stories-en', 'stories-es', 'stories-fr'];
const FREQ: Record<string, string> = {
  bhakti: '88.6',
  telugu: '90.2',
  hindi: '91.8',
  english: '93.4',
  spanish: '95.0',
  french: '96.6',
  'stories-te': '99.4',
  'stories-hi': '101.0',
  'stories-en': '102.6',
  'stories-es': '104.2',
  'stories-fr': '105.8',
};

test('loads, powers on, plays in a visible ≥200×200 picture window', async ({ page }) => {
  await page.goto('./');
  const h1 = page.locator('h1');
  await expect(h1).toContainText('Amma FM');
  await expect(h1).toContainText('అమ్మ తీయని కథలు & మృదు మధుర పాటలు');
  // "Amma FM", written as a word: never shouted in capitals
  await expect(page.locator('.nameplate__name')).toHaveText('Amma FM');
  await expect(page.locator('.nameplate__name')).toHaveCSS('text-transform', 'none');
  await expect(page.locator('.nameplate__name')).toHaveCSS('font-variant-caps', 'normal');
  await expect(page).toHaveTitle(/^Amma FM/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'te');
  const lamp = page.getByTestId('onair');
  await expect(lamp).toHaveAttribute('data-on', 'false');

  await page.getByTestId('power').click();
  await expect(lamp).toHaveAttribute('data-on', 'true');
  await expect(page.getByTestId('now-title')).not.toHaveText(/^…?$/);
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __ytLoads?: unknown[] }).__ytLoads?.length ?? 0),
    )
    .toBeGreaterThan(0);

  // default station: Bhakti songs at 88.6, in the Songs list
  await expect(page.getByTestId('freq-value')).toHaveText('88.6');
  await expect(key(page, 'bhakti')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page, 'songs')).toHaveAttribute('aria-selected', 'true');

  // player window: ≥200×200 and nothing covers its centre
  const win = page.getByTestId('picture-window');
  await win.scrollIntoViewIfNeeded();
  const box = await win.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(200);
  expect(box!.height).toBeGreaterThanOrEqual(200);
  const topIsIframe = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, {
    x: box!.x + box!.width / 2,
    y: box!.y + box!.height / 2,
  });
  expect(topIsIframe).toBe('IFRAME');

  // switch station with the TUNING knob's keyboard → Telugu songs at 90.2
  await page.getByRole('slider', { name: /ట్యూనింగ్|TUNING/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('freq-value')).toHaveText('90.2');
  await expect(key(page, 'telugu')).toHaveAttribute('aria-pressed', 'true');

  // English toggle
  await page
    .getByRole('group', { name: /ప్రదర్శన భాష|Display language/ })
    .getByRole('button', { name: 'English' })
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('station-name')).toContainText('Telugu Songs');
  await expect(tab(page, 'stories')).toContainText('Stories');
});

test('usable at 360px wide', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('./');
  await expect(page.getByTestId('station-keys')).toBeVisible();
  await expect(tab(page, 'stories')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('two lists: 6 song languages and 5 story languages, a key for each', async ({ page }) => {
  await page.goto('./');
  const cat = await catalog(page);
  const ids = () =>
    page
      .getByTestId('station-keys')
      .getByRole('button')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-station')));
  await expect(page.getByRole('tab')).toHaveCount(2);
  expect(await ids()).toEqual(SONGS);
  await tab(page, 'stories').click();
  await expect(tab(page, 'stories')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('station-keys')).toHaveAttribute('data-band', 'stories');
  expect(await ids()).toEqual(STORIES);

  // a language with nothing yet is a dimmed "coming soon" key, not a missing one
  const emptiness = async (list: string[]) => {
    for (const id of list)
      await expect(key(page, id), id).toHaveAttribute(
        'data-empty',
        String(!cat.some(BELONGS[id]!)),
      );
  };
  await emptiness(STORIES);
  await tab(page, 'songs').click();
  await emptiness(SONGS);

  // the tabs work from the keyboard (← →), as a tab list should
  await tab(page, 'songs').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'stories')).toBeFocused();
  await expect(tab(page, 'stories')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(tab(page, 'songs')).toHaveAttribute('aria-selected', 'true');
});

test('every language plays everything in that language, and nothing else', async ({ page }) => {
  await page.goto('./');
  const cat = await catalog(page);
  const schedule = await page.evaluate(
    async () =>
      (await (await fetch('data/schedule.json')).json()) as {
        stations: Record<string, { slots: { id: string }[] }>;
        fallbackOrder: Record<string, string[]>;
      },
  );
  for (const id of [...SONGS, ...STORIES]) {
    const items = cat.filter(BELONGS[id]!);
    const want = new Set(items.map((c) => c.id));
    const aired = new Set((schedule.stations[id]?.slots ?? []).map((s) => s.id));
    // all of them are in the station's programme…
    expect(new Set(schedule.fallbackOrder[id] ?? []), `${id}: missing`).toEqual(want);
    // …and come round within the two days planned ahead (whenever a round fits in a day)
    const round = items.reduce((t, c) => t + (c.durationSec ?? 0), 0);
    if (round < 24 * 3600)
      expect(
        [...want].filter((v) => !aired.has(v)),
        `${id}: never aired`,
      ).toEqual([]);
    // …and only them
    expect(
      [...aired].filter((v) => !want.has(v)),
      `${id}: does not belong`,
    ).toEqual([]);
  }

  // pressing a key tunes that station, and what loads belongs to it
  await page.getByTestId('power').click();
  await expect(page.getByTestId('onair')).toHaveAttribute('data-on', 'true');
  const playable = [...SONGS, ...STORIES].filter((id) => cat.some(BELONGS[id]!));
  expect(playable).toContain('telugu');
  expect(playable).toContain('stories-te');
  for (const id of playable) {
    await tab(page, SONGS.includes(id) ? 'songs' : 'stories').click();
    const allowed = new Set(cat.filter(BELONGS[id]!).map((c) => c.id));
    await key(page, id).click();
    await expect(key(page, id)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('freq-value')).toHaveText(FREQ[id]!);
    await expect(page.getByTestId('coming-soon')).toHaveCount(0);
    await expect
      .poll(async () => allowed.has((await lastLoad(page)) ?? ''), { message: id })
      .toBe(true);
  }
  // remembered for next time, with its list open
  await page.reload();
  const last = playable[playable.length - 1]!;
  await expect(page.getByTestId('freq-value')).toHaveText(FREQ[last]!);
  await expect(tab(page, SONGS.includes(last) ? 'songs' : 'stories')).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('a language with nothing yet says "coming soon" and plays nothing', async ({ page }) => {
  await page.goto('./');
  const cat = await catalog(page);
  const empty = [...SONGS, ...STORIES].find((id) => !cat.some(BELONGS[id]!));
  test.skip(!empty, 'every language has something on air');
  await page.getByTestId('power').click();
  await expect(page.getByTestId('onair')).toHaveAttribute('data-on', 'true');
  await tab(page, SONGS.includes(empty!) ? 'songs' : 'stories').click();
  const before = await page.evaluate(
    () => ((window as unknown as { __ytLoads?: unknown[] }).__ytLoads ?? []).length,
  );
  await key(page, empty!).click();
  await expect(key(page, empty!)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('coming-soon')).toBeVisible();
  await page.waitForTimeout(700);
  const after = await page.evaluate(
    () => ((window as unknown as { __ytLoads?: unknown[] }).__ytLoads ?? []).length,
  );
  expect(after).toBe(before);
});

test('a remembered "coming soon" station does not hide the turn-on button next time', async ({
  page,
}) => {
  await page.goto('./');
  const cat = await catalog(page);
  const empty = [...SONGS, ...STORIES].find((id) => !cat.some(BELONGS[id]!));
  test.skip(!empty, 'every language has something on air');
  // as an older version would have remembered it
  await page.evaluate((id) => localStorage.setItem('amma-radio:station', id), empty!);
  await page.reload();
  await expect(page.getByTestId('freq-value')).toHaveText('88.6');
  await expect(page.getByTestId('coming-soon')).toHaveCount(0);
  await expect(page.locator('.turnon')).toBeVisible();
  await expect(page.locator(`.dial__stations [data-station="${empty}"]`)).toHaveAttribute(
    'aria-label',
    /త్వరలో|Coming soon/,
  );
  // tapping it shows "coming soon", but it is not remembered for next time
  await tab(page, SONGS.includes(empty!) ? 'songs' : 'stories').click();
  await key(page, empty!).click();
  await expect(page.getByTestId('coming-soon')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('freq-value')).toHaveText('88.6');
});

test('a shared link opens on its station', async ({ page }) => {
  await page.goto('./?station=spanish');
  await expect(page.getByTestId('freq-value')).toHaveText('95.0');
  await expect(key(page, 'spanish')).toHaveAttribute('aria-pressed', 'true');
  // old links keep working: ?station=katha → Telugu stories, ?station=mix → Bhakti
  await page.goto('./?station=katha');
  await expect(page.getByTestId('freq-value')).toHaveText('99.4');
  await expect(tab(page, 'stories')).toHaveAttribute('aria-selected', 'true');
  await expect(key(page, 'stories-te')).toHaveAttribute('aria-pressed', 'true');
  await page.goto('./?station=mix');
  await expect(page.getByTestId('freq-value')).toHaveText('88.6');
});

test('the #status page shows what the last refresh saw', async ({ page }) => {
  await page.goto('./#status');
  const status = page.getByTestId('status-page');
  await expect(status).toBeVisible();
  await expect(status).toContainText('Last checked');
  await expect(status).toContainText('Bhakti Songs');
  await expect(status).toContainText('Telugu Stories');
  await expect(status).toContainText('Aria Amruth Songs');
  await status.getByRole('link', { name: /Back to the radio|రేడియోకి/ }).click();
  await expect(page.getByTestId('power')).toBeVisible();
});

for (const size of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'mobile 360', width: 360, height: 740 },
]) {
  test(`POWER button is in the header and visible without scrolling (${size.name})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto('./');
    const power = page.getByTestId('power');
    await expect(power).toBeInViewport({ ratio: 1 });
    const p = (await power.boundingBox())!;
    const plate = (await page.locator('.nameplate').boundingBox())!;
    const dial = (await page.getByTestId('dial').boundingBox())!;
    // phones: above the nameplate; computers: one header row, POWER on its left
    const beforePlate = p.y + p.height <= plate.y + 1 || p.x + p.width <= plate.x + 1;
    expect(beforePlate).toBe(true);
    expect(p.y).toBeLessThan(dial.y);
    expect(p.height).toBeGreaterThanOrEqual(44); // comfortable tap target
    await power.click();
    await expect(power).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('onair')).toHaveAttribute('data-on', 'true');
  });
}

test('changes station like a real radio: ◀ ▶, arrow keys, dial markers, keys stay in sync', async ({
  page,
}) => {
  // count WebAudio static bursts
  await page.addInitScript(() => {
    const w = window as unknown as { __static: number };
    w.__static = 0;
    const orig = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function (this: AudioContext) {
      w.__static += 1;
      return orig.call(this);
    };
  });
  const bursts = () => page.evaluate(() => (window as unknown as { __static: number }).__static);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');
  const cat = await catalog(page);
  await page.getByTestId('station-next').click(); // OFF: needle moves, no static
  await page.waitForTimeout(100);
  expect(await bursts()).toBe(0);
  await page.getByTestId('station-prev').click();
  await page.getByTestId('power').click();
  await expect(page.getByTestId('freq-value')).toHaveText('88.6');
  await page.waitForTimeout(800);
  const b0 = await bursts();
  await page.getByTestId('station-next').click();
  await expect.poll(bursts).toBeGreaterThan(b0); // ON: tuning static
  await page.waitForTimeout(800);
  await page.getByTestId('station-prev').click();

  // ▶ walks every station that has something on air, across both lists, and wraps around
  const onAir = [...SONGS, ...STORIES].filter((id) => cat.some(BELONGS[id]!));
  const seen: string[] = [];
  for (let i = 0; i < onAir.length + 1; i++) {
    await page.getByTestId('station-next').click();
    await expect(page.getByTestId('dial')).toHaveAttribute('data-tuning', 'true');
    const f = (await page.getByTestId('freq-value').textContent()) ?? '';
    seen.push(f);
    // the open list follows the station: a story station opens the Stories tab
    const story = STORIES.some((id) => FREQ[id] === f);
    await expect(tab(page, story ? 'stories' : 'songs')).toHaveAttribute('aria-selected', 'true');
  }
  const freqs = onAir.map((id) => FREQ[id]);
  expect(seen.slice(0, onAir.length)).toEqual([...freqs.slice(1), freqs[0]]);
  expect(seen[onAir.length]).toBe(freqs[1]); // wrapped round past Bhakti

  // a dial marker tunes the station and its key follows
  await page.locator('.dial__stations [data-station="hindi"]').click();
  await expect(key(page, 'hindi')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('freq-value')).toHaveText('91.8');

  // ← → anywhere on the page
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ArrowLeft');
  await expect(key(page, 'telugu')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(key(page, 'hindi')).toHaveAttribute('aria-pressed', 'true');

  // digits pick from the open list: 1 = Bhakti in Songs, 1 = Telugu stories in Stories
  await page.keyboard.press('1');
  await expect(key(page, 'bhakti')).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'stories').click();
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('1');
  await expect(key(page, 'stories-te')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('freq-value')).toHaveText('99.4');
  await tab(page, 'songs').click();
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('3');
  await expect(key(page, 'hindi')).toHaveAttribute('aria-pressed', 'true');

  // tuning while OFF moves the needle silently (no player loads)
  await page.getByTestId('power').click();
  const before = await page.evaluate(
    () => ((window as unknown as { __ytLoads?: unknown[] }).__ytLoads ?? []).length,
  );
  await page.getByTestId('station-prev').click();
  await expect(key(page, 'telugu')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(700);
  const after = await page.evaluate(
    () => ((window as unknown as { __ytLoads?: unknown[] }).__ytLoads ?? []).length,
  );
  expect(after).toBe(before);
});

test('every song starts from its first second, and the next one follows from 0:00', async ({
  page,
}) => {
  await page.goto('./');
  await page.getByTestId('power').click();
  await expect(page.getByTestId('now-title')).not.toHaveText(/^…?$/);
  type StubPlayer = {
    t: number;
    state: number;
    opts: { events: { onStateChange: (e: { target: unknown; data: number }) => void } };
  };
  type W = { __ytLoads: { videoId: string; startSeconds?: number }[]; __ytPlayer: StubPlayer };
  const loads = () => page.evaluate(() => (window as unknown as W).__ytLoads ?? []);
  await expect.poll(async () => (await loads()).length).toBeGreaterThan(0);
  expect((await loads())[0]?.startSeconds ?? 0).toBe(0);

  // The song plays a little, then ends: the next one loads, again from 0:00.
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    const p = (window as unknown as W).__ytPlayer;
    p.t = 42;
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const p = (window as unknown as W).__ytPlayer;
    p.state = 0;
    p.opts.events.onStateChange({ target: p, data: 0 });
  });
  await expect.poll(async () => (await loads()).length).toBe(2);
  const [first, second] = await loads();
  expect(second?.startSeconds ?? 0).toBe(0);
  expect(second?.videoId).not.toBe(first?.videoId);
});

test('?mode=live joins the song in progress at the shared position', async ({ page }) => {
  await page.goto('./?mode=live');
  await page.getByTestId('power').click();
  const loads = () =>
    page.evaluate(
      () => (window as unknown as { __ytLoads?: { startSeconds?: number }[] }).__ytLoads ?? [],
    );
  await expect.poll(async () => (await loads()).length).toBeGreaterThan(0);
  const [first] = await loads();
  expect(first?.startSeconds ?? 0).toBeGreaterThan(0);
});
