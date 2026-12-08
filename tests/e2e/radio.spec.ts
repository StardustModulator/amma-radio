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

type MinItem = { id: string; channelId: string; kind?: string; lang?: string; category?: string };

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

test('loads, powers on, plays in a visible ≥200×200 picture window', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('h1')).toContainText('Amruthadhara Radio');
  await expect(page.locator('h1')).toContainText('అమృతధార రేడియో');
  await expect(page.locator('html')).toHaveAttribute('lang', 'te');
  const lamp = page.getByTestId('onair');
  await expect(lamp).toHaveAttribute('data-on', 'false');

  await page.getByTestId('power').click();
  await expect(lamp).toHaveAttribute('data-on', 'true');
  await expect(page.getByTestId('now-title')).not.toHaveText(/^…?$/);
  const loads = await page.evaluate(
    () => (window as unknown as { __ytLoads: unknown[] }).__ytLoads,
  );
  expect(loads.length).toBeGreaterThan(0);

  // default station: Amma Mix at 88.6
  await expect(page.getByTestId('needle')).toHaveAttribute('data-freq', '88.6');
  await expect(key(page, 'mix')).toHaveAttribute('aria-pressed', 'true');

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

  // switch station with the TUNING knob's keyboard → Bhakti at 91.2
  await page.getByRole('slider', { name: /ట్యూనింగ్|TUNING/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('needle')).toHaveAttribute('data-freq', '91.2');
  await expect(key(page, 'bhakti')).toHaveAttribute('aria-pressed', 'true');

  // English toggle
  await page
    .getByRole('group', { name: /ప్రదర్శన భాష|Display language/ })
    .getByRole('button', { name: 'English' })
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('station-name')).toContainText('Bhakti');
});

test('usable at 360px wide', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('./');
  await expect(page.getByTestId('station-keys')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('one key per station with songs; each key plays only its own songs', async ({ page }) => {
  await page.goto('./');
  const cat = await catalog(page);
  const keys = page.getByTestId('station-keys').getByRole('button');
  const ids = await keys.evaluateAll((els) => els.map((e) => e.getAttribute('data-station')));
  // stations with nothing to play yet (French) are hidden until her first upload
  expect(ids).toContain('mix');
  expect(ids).toContain('bhakti');
  expect(ids).toContain('spanish');
  if (!cat.some((c) => c.lang === 'fr')) expect(ids).not.toContain('french');

  await page.getByTestId('power').click();
  await expect(page.getByTestId('onair')).toHaveAttribute('data-on', 'true');

  const cases: [string, string, (c: MinItem) => boolean][] = [
    ['spanish', '101.6', (c) => c.kind === 'song' && c.lang === 'es'],
    ['bhakti', '91.2', (c) => c.kind === 'song' && c.category === 'bhakti'],
    ['telugu', '93.8', (c) => c.kind === 'song' && c.lang === 'te' && c.category === 'general'],
    ['english', '99', (c) => c.kind === 'song' && c.lang === 'en'],
    ['katha', '106.8', (c) => c.kind === 'katha'],
  ];
  for (const [id, freq, belongs] of cases) {
    const allowed = new Set(cat.filter(belongs).map((c) => c.id));
    expect(allowed.size, id).toBeGreaterThan(0);
    await key(page, id).click();
    await expect(key(page, id)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('needle')).toHaveAttribute('data-freq', freq);
    await expect(page.getByTestId('coming-soon')).toHaveCount(0);
    await expect
      .poll(async () => allowed.has((await lastLoad(page)) ?? ''), { message: id })
      .toBe(true);
  }
  // remembered for next time
  await page.reload();
  await expect(page.getByTestId('needle')).toHaveAttribute('data-freq', '106.8');
});

test('a shared link opens on its station', async ({ page }) => {
  await page.goto('./?station=spanish');
  await expect(page.getByTestId('freq-value')).toHaveText('101.6');
  await expect(key(page, 'spanish')).toHaveAttribute('aria-pressed', 'true');
});

test('the #status page shows what the last refresh saw', async ({ page }) => {
  await page.goto('./#status');
  const status = page.getByTestId('status-page');
  await expect(status).toBeVisible();
  await expect(status).toContainText('Last checked');
  await expect(status).toContainText('Amma Mix');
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

  // ▶ walks every station on the dial and wraps around
  const onDial = await page
    .getByTestId('station-keys')
    .getByRole('button')
    .evaluateAll((els) => els.length);
  const seen: string[] = [];
  for (let i = 0; i < onDial + 1; i++) {
    await page.getByTestId('station-next').click();
    await expect(page.getByTestId('dial')).toHaveAttribute('data-tuning', 'true');
    seen.push((await page.getByTestId('freq-value').textContent()) ?? '');
  }
  expect(seen).toContain('106.8'); // Katha, the last station
  expect(seen[seen.length - 1]).toBe('91.2'); // wrapped past Mix back to Bhakti
  expect(new Set(seen).size).toBe(onDial);

  // a dial marker tunes the station and its key follows
  await page.locator('.dial__stations [data-station="hindi"]').click();
  await expect(key(page, 'hindi')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('freq-value')).toHaveText('96.4');

  // ← → anywhere on the page
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ArrowLeft');
  await expect(key(page, 'telugu')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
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
