import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, expect } from '@playwright/test';
import './build.mjs';

const origin = 'https://fillinmyblank.com';
const game = 'https://game.fillinmyblank.com/';
const root = join(import.meta.dirname, 'dist');
const files = new Map();
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  files.set(
    path
      .slice(root.length)
      .replaceAll('\\', '/')
      .replace(/index\.html$/, ''),
    readFileSync(path),
  );
}
const read = (name) => files.get(name).toString();
let total = 0;
let landing = 0;
for (const [name, data] of files) {
  total += data.length;
  if (name === '/' || name.startsWith('/assets/') || name === '/icon.png')
    landing += gzipSync(data).length;
  if (name.endsWith('.js'))
    assert.ok(gzipSync(data).length <= 1600, 'Demo JS exceeds 1600 gzip bytes');
}
console.log('Site bytes', total, '/ 204800. Home with assets (gzip)', landing, '/ 55296');
assert.ok(total <= 204800 && landing <= 55296);
assert.match(read('/AlfaSlabOne-OFL.txt'), /SIL OPEN FONT LICENSE/);
assert.match(read('/app-ads.txt'), /^google[.]com, *pub-[0-9]{16}, *DIRECT, *[0-9a-f]{16}\n$/);
assert.ok(read('/robots.txt').includes(origin + '/sitemap.xml'));
for (const [name, w, h] of [
  ['share', 1200, 630],
  ['icon', 32, 32],
  ['touch', 180, 180],
]) {
  const data = files.get('/' + name + '.png');
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [w, h]);
}

const headers = Object.fromEntries(
  read('/_headers')
    .split('\n\n')[0]
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(': ')),
);
const csp = headers['Content-Security-Policy'];
for (const directive of ['default-src', 'connect-src', 'form-action', 'frame-ancestors'])
  assert.ok(csp.includes(directive + " 'none'"));
assert.doesNotMatch(csp, /unsafe-/);
assert.equal(headers['Referrer-Policy'], 'no-referrer');
const errors = [];
const browser = await chromium.launch({ channel: 'chrome' });

async function open(options = {}, site = origin) {
  const page = await browser.newPage({
    viewport: { width: 320, height: 640 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    ...options,
  });
  page.setDefaultTimeout(3000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  // Intercept every request. This check needs no socket, DNS lookup or deployed site.
  await page.route('**/*', (route) => {
    const req = route.request();
    const { origin: host, pathname, search } = new URL(req.url());
    if (
      host !== site ||
      search ||
      req.method() !== 'GET' ||
      !files.has(pathname) ||
      (pathname !== '/icon.png' &&
        !['document', 'font', 'script', 'stylesheet', 'image'].includes(req.resourceType()))
    ) {
      errors.push(req.url());
      return route.abort();
    }
    const path = join(root, pathname, pathname.endsWith('/') ? 'index.html' : '');
    return route.fulfill({ path, headers });
  });
  await page.goto(site);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function layout(page) {
  const issues = await page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > innerWidth) problems.push('horizontal scroll');
    for (const el of document.querySelectorAll('button:not([hidden]),.cta,.play,footer a')) {
      const box = el.getBoundingClientRect();
      if (box.width && (box.height < 48 || box.left < 0 || box.right > innerWidth))
        problems.push(el.textContent);
    }
    if (document.querySelector('.card')) {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const crown = box('.character');
      for (const other of ['.play', '.copy a', '.copy p']) {
        const rect = box(other);
        if (
          rect.right > crown.left &&
          rect.bottom > crown.top &&
          rect.top < crown.bottom &&
          rect.left < crown.right
        )
          problems.push('crown over ' + other);
      }
      if (box('.card').bottom > box('.intro').bottom) problems.push('card outside hero');
    }
    return problems;
  });
  assert.deepEqual(
    issues,
    [],
    'Layout at ' + page.viewportSize().width + 'px: ' + issues.join(', '),
  );
}

try {
  const page = await open();
  const buttons = page.locator('.choices button');
  const action = page.locator('#go');
  const status = page.getByRole('status');
  await expect(
    page.getByRole('heading', { name: /five-year plan revolves around blank/ }),
  ).toBeVisible();
  assert.equal(await page.evaluate(() => document.fonts.check('16px Alfa')), true);
  for (const width of [320, 360, 390, 580, 704, 705, 768, 1200]) {
    await page.setViewportSize({ width, height: 720 });
    for (let n = 0; n < 3; n++) {
      await expect(action).toHaveAccessibleName('New prompt');
      const cardHeight = await page.locator('.card').evaluate((el) => el.offsetHeight);
      for (const index of [1 - (n % 2), n % 2]) {
        const pick = buttons.nth(index);
        await pick.click();
        await expect(action).toHaveAccessibleName('Crown it');
        await expect(pick).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('[aria-pressed=true]')).toHaveCount(1);
        const reply = await pick.locator('span').innerText();
        await expect(page.locator('#prompt')).toContainText(reply);
        await expect(status).toContainText(reply);
        await layout(page);
        assert.ok(
          Math.abs((await page.locator('.card').evaluate((el) => el.offsetHeight)) - cardHeight) <
            8,
          'Reply moved controls at ' + width,
        );
      }
      await action.click();
      await expect(status).toContainText(n % 2 ? 'Dot wins!' : 'Pip wins!');
      await expect(page.locator('.choices button:disabled')).toHaveCount(2);
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
      await page.getByRole('button', { name: 'Next blank' }).click();
      await expect(buttons.first()).toBeFocused();
      await expect(page.locator('[aria-pressed=true]')).toHaveCount(0);
    }
  }
  assert.deepEqual(await page.context().storageState({ indexedDB: true }), {
    cookies: [],
    origins: [],
  });
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  await action.click();
  await expect(page.locator('#prompt')).toContainText('tooth fairy');
  await page.reload();
  await expect(page.locator('#prompt')).toContainText('five-year plan');
  for (const path of ['/', '/support/', '/privacy/', '/404.html']) {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(origin + path);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('form,input,textarea,iframe,[contenteditable]')).toHaveCount(0);
    const play = page.locator(path === '/' ? '.copy .cta' : 'header .play');
    await expect(play).toHaveAccessibleName('Play now');
    await expect(play).toHaveAttribute('href', game);
    const account = page.getByRole('link', { name: 'My account', exact: true });
    await expect(account).toHaveAttribute('href', game + 'profile');
    await expect(account).toBeVisible();
    if (path === '/support/')
      await expect(page.getByRole('link', { name: 'Open the game' })).toHaveAttribute('href', game);
    if (path === '/privacy/')
      await expect(page.getByRole('link', { name: 'Delete my account' })).toHaveAttribute(
        'href',
        game + '?delete=1',
      );
    for (const href of await page.locator('a').evaluateAll((links) => links.map((a) => a.href))) {
      if (
        href === game ||
        href === game + 'profile' ||
        (path === '/privacy/' &&
          href === 'https://policies.google.com/technologies/partner-sites') ||
        (path === '/privacy/' && href === game + '?delete=1') ||
        (['/support/', '/privacy/'].includes(path) && href === 'mailto:hello@kontourai.io')
      )
        continue;
      const url = new URL(href);
      assert.ok(url.origin === origin && !url.search && files.has(url.pathname), href);
      if (url.hash) assert.ok(read(url.pathname).includes('id="' + url.hash.slice(1) + '"'));
    }
    if (path !== '/404.html') {
      await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', origin + path);
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        origin + '/share.png',
      );
      assert.ok(read('/sitemap.xml').includes('<loc>' + origin + path + '</loc>'));
    }
    await layout(page);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 640 });
      await layout(page);
    }
  }

  const keyboard = await open({ reducedMotion: 'no-preference' });
  await keyboard.getByRole('button', { name: 'a haunted air fryer' }).focus();
  await keyboard.evaluate(() => {
    window.sawConfetti = false;
    new MutationObserver(() => {
      if (document.querySelector('.piece')) window.sawConfetti = true;
    }).observe(document.querySelector('.stage'), { childList: true });
  });
  for (const key of ['Space', 'Tab', 'Space', 'Tab', 'Enter']) await keyboard.keyboard.press(key);
  await expect(keyboard.getByRole('status')).toContainText('Dot wins!');
  await expect(keyboard.locator('.piece')).toHaveCount(0);
  assert.ok(await keyboard.evaluate(() => window.sawConfetti));
  await keyboard.keyboard.press('Enter');
  await expect(keyboard.locator('.choices button').first()).toBeFocused();

  const alias = 'https://fillinmyblank.app';
  // Sample in the click task so even a slow CI worker sees the deal and the flight.
  const demo = await open({ reducedMotion: 'no-preference' }, alias);
  const motion = await demo.evaluate(() => {
    const [first, second] = document.querySelectorAll('.choices button');
    const next = document.querySelector('#go');
    next.click();
    const deals = [first, second].map((el) =>
      el
        .getAnimations()
        .find((a) => a.effect.getKeyframes().some((k) => k.transform))
        ?.effect.getTiming(),
    );
    first.click();
    second.click();
    const flight = document.querySelector('.flight');
    const [start, end] = flight.getAnimations()[0].effect.getKeyframes();
    const answer = document.querySelector('.word');
    const reply = flight.textContent;
    const copies = document.querySelectorAll('.flight').length;
    const hidden = flight.getAttribute('aria-hidden');
    const source = start.transform.includes(
      `translate(${second.offsetLeft}px, ${second.offsetTop}px)`,
    );
    const target = end.transform.includes(
      `translate(${answer.offsetLeft}px, ${answer.offsetTop}px)`,
    );
    next.click();
    const cheers = document
      .querySelector('.character')
      .getAnimations()
      .map((a) => a.animationName);
    const pieces = [...document.querySelectorAll('.piece')].map((piece) => {
      const tumble = piece
        .getAnimations({ subtree: true })
        .find((a) => a.animationName === 'tumble');
      const [start, end] = tumble.effect.getKeyframes();
      return [start.transform, end.transform, start.easing, tumble.effect.getTiming().duration];
    });
    return { deals, copies, reply, hidden, source, target, cheers, pieces };
  });
  assert.ok(motion.deals[0].delay < motion.deals[1].delay);
  assert.ok(motion.deals.every((deal) => deal.duration < 500 && deal.iterations === 1));
  assert.equal(motion.copies, 1);
  assert.equal(motion.reply, 'an airtight alibi');
  assert.equal(motion.hidden, 'true');
  assert.ok(motion.source && motion.target);
  assert.ok(motion.cheers.includes('cheer'));
  assert.equal(motion.pieces.length, 20);
  for (const piece of motion.pieces)
    assert.deepEqual(piece, ['rotate(0deg)', 'rotate(390deg)', 'ease-out', 740]);
  await demo.emulateMedia({ reducedMotion: 'reduce' });
  await expect(demo.locator('.piece, .flight')).toHaveCount(0);
  await expect.poll(() => demo.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(demo.getByRole('status')).toContainText('Dot wins!');
  await demo.getByRole('button', { name: 'Next blank' }).click();
  await expect(demo.locator('#prompt')).toContainText('wedding fund');
  await expect(demo.locator('.choices button').first()).toBeFocused();
  assert.equal(await demo.evaluate(() => document.getAnimations().length), 0);
  await layout(demo);
  await demo.emulateMedia({ reducedMotion: 'no-preference' });
  await demo.evaluate(() => {
    document.querySelector('.choices button').click();
    document.querySelector('#go').click();
    document.querySelector('#go').click();
  });
  await expect(demo.locator('.piece, .flight')).toHaveCount(0);
  await expect(demo.locator('.choices button:enabled')).toHaveCount(2);
  await expect(demo.locator('#prompt')).toContainText('five-year plan');
  await expect.poll(() => demo.evaluate(() => document.getAnimations().length)).toBe(0);
  await layout(demo);

  const fallback = await open({ javaScriptEnabled: false }, alias);
  await expect(fallback.locator('#go')).toBeHidden();
  await expect(fallback.locator('link[rel=canonical]')).toHaveAttribute('href', origin + '/');
  await expect(fallback.locator('.copy a')).toHaveAttribute('href', game);
  await fallback.locator('header .play').click();
  await expect(fallback).toHaveURL(alias + '/#how');
  await fallback.getByRole('link', { name: 'Game help' }).click();
  await fallback.getByRole('link', { name: /full privacy policy/ }).click();
  await expect(fallback.getByRole('heading', { name: 'How to delete your account' })).toBeVisible();
  await expect(fallback.getByRole('link', { name: 'Delete my account' })).toHaveAttribute(
    'href',
    game + '?delete=1',
  );
  assert.deepEqual(errors, []);
  console.log(
    'Demo, keyboard, motion, layout, no-JS navigation, privacy and metadata checks passed.',
  );
} finally {
  await browser.close();
}
