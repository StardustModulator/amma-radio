import { expect, test, type Page } from '@playwright/test';
import { t } from '../../src/lib/i18n';

// A YouTube stub that can refuse every video (`__refuse`) and whose playback time really moves.
const YT_STUB = `
(function () {
  window.__loads = [];
  function Player(el, opts) {
    var self = this;
    this.opts = opts; this.state = -1; this.from = 0; this.at = 0; this.vid = '';
    this.f = document.createElement('iframe'); el.replaceWith(this.f);
    setTimeout(function () { opts.events.onReady({ target: self }); }, 30);
  }
  Player.prototype = {
    loadVideoById: function (o) {
      var self = this;
      window.__loads.push(o);
      this.vid = o.videoId; this.from = o.startSeconds || 0; this.at = Date.now();
      this.state = window.__refuse ? -1 : 1;
      if (window.__refuse) setTimeout(function () { self.opts.events.onError({ data: 150 }); }, 20);
    },
    getCurrentTime: function () { return this.state === 1 ? this.from + (Date.now() - this.at) / 1000 : 0; },
    getPlayerState: function () { return this.state; },
    getVideoUrl: function () { return 'https://www.youtube.com/watch?v=' + this.vid; },
    getDuration: function () { return 0; },
    stopVideo: function () { this.state = 5; },
    playVideo: function () {}, pauseVideo: function () {}, seekTo: function () {},
    setVolume: function () {}, mute: function () {}, unMute: function () {}, destroy: function () {},
  };
  window.YT = { Player: Player };
  setTimeout(function () { window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(); }, 0);
})();`;

// (a service worker would answer some requests before page.route sees them)
test.use({ serviceWorkers: 'block' });

const API = 'https://www.youtube.com/iframe_api';
const panel = (page: Page) => page.getByTestId('station-recovery');
const retry = (page: Page) => panel(page).getByRole('button', { name: 'Try again' });
const loads = (page: Page) =>
  page.evaluate(() => (window as unknown as { __loads?: unknown[] }).__loads?.length ?? 0);
const refuse = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { __refuse: boolean }).__refuse = true;
  });
/** In one step: the radio also recovers by itself, which could remove the button first. */
const allowAndPress = (page: Page, selector: string) =>
  page.evaluate((s) => {
    (window as unknown as { __refuse: boolean }).__refuse = false;
    document.querySelector<HTMLElement>(s)!.click();
  }, selector);

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ body: '' }));
  await page.route(API, (r) => r.fulfill({ contentType: 'text/javascript', body: YT_STUB }));
  await page.addInitScript(() => localStorage.setItem('amma-radio:lang', 'en'));
});

test('station list fails: retry loads it, and the radio stays off and silent', async ({ page }) => {
  let down = true;
  await page.route('**/data/schedule.json', (r) => (down ? r.abort() : r.continue()));
  await page.goto('./');
  await expect(panel(page)).toContainText('The station list did not load');
  await expect(page.getByTestId('coming-soon')).toHaveCount(0);

  await retry(page).click();
  await expect(panel(page)).toContainText('Still not available');
  await expect(page.getByTestId('recovery-status')).toContainText('Still not available');
  await expect(retry(page)).toBeFocused();

  down = false;
  await page.keyboard.press('Enter');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.screen')).toBeFocused();
  await expect(page.getByTestId('power')).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(700);
  expect(await loads(page)).toBe(0);
});

test('player blocked: links to her channels, and retry opens it without playing', async ({
  page,
}) => {
  let down = true;
  await page.route(API, (r) => (down ? r.abort() : r.fallback()));
  await page.goto('./');
  await expect(panel(page)).toContainText('The YouTube player did not open');
  await expect(panel(page).getByRole('link').first()).toHaveAttribute('href', /youtube\.com/);

  down = false;
  await retry(page).click();
  await expect(panel(page)).toHaveCount(0);
  await page.waitForTimeout(700);
  expect(await loads(page)).toBe(0);
});

test('station refuses to play: real alternatives, retry, and recovery when it is heard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('./');
  await expect(page.locator('.turnon')).toBeEnabled();
  await refuse(page);
  await page.getByTestId('power').click();
  await expect(panel(page)).toContainText('This station is not playing right now', {
    timeout: 10_000,
  });
  await expect(page.getByTestId('onair')).toHaveAttribute('data-on', 'false');

  // fits a narrow phone, in the bundled font, with each station named in both languages
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  expect(
    await page.evaluate(async () => (await document.fonts.load('16px "Dune Rise"')).length),
  ).toBe(1);
  const option = panel(page).locator('[data-recovery-station="telugu"]');
  await expect(option).toContainText('Telugu Songs');
  await expect(option).toContainText('తెలుగు పాటలు');

  // she retries: the same station comes back, and the panel goes once playback really moves
  await allowAndPress(page, '.recovery__retry');
  await expect(panel(page)).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId('freq-value')).toHaveText('88.6');
  await expect(page.getByTestId('onair')).toHaveAttribute('data-on', 'true');
});

test('choosing an alternative tunes to it', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.turnon')).toBeEnabled();
  await refuse(page);
  await page.getByTestId('power').click();
  const selector = '[data-recovery-station="telugu"]';
  await expect(panel(page).locator(selector)).toBeVisible({ timeout: 10_000 });
  await allowAndPress(page, selector);
  await expect(page.getByTestId('freq-value')).toHaveText('90.2');
  await expect(panel(page)).toHaveCount(0);
});

test('offline says so, offers no stations, and clears when the connection returns', async ({
  page,
  context,
}) => {
  await page.goto('./');
  await expect(page.locator('.turnon')).toBeEnabled();
  await context.setOffline(true);
  await expect(panel(page)).toContainText('No internet connection');
  await expect(panel(page).locator('.recovery__option')).toHaveCount(0);
  await context.setOffline(false);
  await expect(panel(page)).toHaveCount(0);
  expect(await loads(page)).toBe(0);
});

for (const size of [
  { name: 'phone', width: 360, height: 740 },
  { name: 'desktop', width: 1280, height: 900 },
]) {
  test(`Telugu, offline (${size.name}): whole text, both fonts, retry stays silent`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.addInitScript(() => localStorage.setItem('amma-radio:lang', 'te'));
    await page.goto('./');
    await expect(page.locator('.turnon')).toBeEnabled();
    // really loads the bundled files (a missing one rejects)
    for (const font of ['16px "Dune Rise"', '16px Roboto', '500 16px Roboto', '700 16px Roboto'])
      expect(await page.evaluate(async (f) => (await document.fonts.load(f)).length, font)).toBe(1);

    await context.setOffline(true);
    const title = panel(page).getByRole('heading', { name: t('te', 'offlineTitle') });
    const body = panel(page).getByText(t('te', 'offlineBody'));
    await expect(title).toHaveCSS('font-family', /^"?Dune Rise/);
    await expect(body).toHaveCSS('font-family', /^"?Roboto/);
    await expect(body).toHaveCSS('font-size', '16px');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    await panel(page)
      .getByRole('button', { name: t('te', 'retry') })
      .click();
    await expect(panel(page)).toContainText(t('te', 'retryFailed'));

    await context.setOffline(false);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByTestId('power')).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(700);
    expect(await loads(page)).toBe(0);
  });
}
