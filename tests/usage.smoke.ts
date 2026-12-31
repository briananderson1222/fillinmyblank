import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';

test('web visit card remembers either choice and honors withdrawal across tabs', async (t) => {
  // Never put a testing stream in the normal release export.
  const root = mkdtempSync(join(tmpdir(), 'fimb-usage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stream = 'G-0123456789';
  const game = 'https://game.fillinmyblank.com';
  const api = 'https://api.fillinmyblank.com';
  execFileSync(
    resolve('node_modules/.bin/expo'),
    ['export', '--platform', 'web', '--output-dir', root],
    {
      cwd: 'apps/game',
      env: {
        ...process.env,
        EXPO_NO_DOTENV: '1',
        EXPO_PUBLIC_GAME_GA4: stream,
        EXPO_PUBLIC_API_URL: api,
      },
    },
  );
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 320, height: 740 },
    serviceWorkers: 'block',
  });
  let tags = 0;
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === api)
      return route.fulfill({
        json: { providers: [] },
        headers: { 'access-control-allow-origin': '*' },
      });
    if (url.href === `https://www.googletagmanager.com/gtag/js?id=${stream}`) {
      tags++;
      return route.fulfill({
        contentType: 'text/javascript',
        body: '',
        headers: { 'access-control-allow-origin': '*' },
      });
    }
    const path = resolve(root, url.pathname.slice(1) || 'index.html');
    if (url.origin !== game || !path.startsWith(root + sep)) return route.abort();
    return route.fulfill({ path });
  });
  const page = await context.newPage();
  const allow = page.getByRole('button', { name: 'Allow analytics' });
  const deny = page.getByRole('button', { name: 'Essential only' });
  const toggle = page.getByRole('switch', { name: 'Share web analytics' });
  const settings = () => page.getByRole('button', { name: 'Settings' }).click({ timeout: 5000 });
  const stored = () => page.evaluate(() => localStorage.getItem('fimb.usage.v1'));
  await page.goto(`${game}/?private=example`);
  await expect(page.getByText('a tiny lawyer')).toBeVisible();
  await expect(allow).toHaveCount(0);
  await page.goto(`${game}/`);
  await expect(deny).toBeVisible();
  // Both decisions get the same space, even on a small phone with larger text.
  const large = await page.addStyleTag({
    content: '[role="button"] > div { font-size: 21px !important; }',
  });
  const no = await deny.boundingBox();
  const yes = await allow.boundingBox();
  expect(
    no &&
      yes &&
      no.width === yes.width &&
      no.height === yes.height &&
      yes.height >= 48 &&
      no.x >= 0 &&
      yes.x + yes.width <= 320,
  ).toBe(true);
  await large.evaluate((el) => el.parentNode?.removeChild(el));
  await page.getByRole('button', { name: /What we collect/ }).click();
  await expect(page.getByText(/IP address/)).toBeVisible();
  expect(await stored()).toBeNull();
  await deny.click();
  await page.reload();
  await expect(page.getByText('a tiny lawyer')).toBeVisible();
  await expect(allow).toHaveCount(0);
  expect(await stored()).toBeNull();
  expect(tags).toBe(0);
  await settings();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect.poll(() => tags).toBe(1);
  const other = await context.newPage();
  await other.goto(`${game}/`);
  await expect.poll(() => tags).toBe(2);
  await toggle.click();
  await expect(other.locator('iframe')).toHaveCount(0);
  expect(await stored()).toBeNull();
  await other.close();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await allow.click({ timeout: 5000 });
  await expect.poll(() => tags).toBe(3);
  await expect(deny).toHaveCount(0);
  await settings();
  await expect(toggle).toBeChecked();
  await page.goto(`${game}/?private=example`);
  await expect(page.getByText('a tiny lawyer')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  expect(tags).toBe(3);
  await page.evaluate(() => {
    const key = 'fimb.usage.v1';
    const value = localStorage.getItem(key);
    if (!value) throw new Error('Missing consent');
    const entry = JSON.parse(value);
    localStorage.setItem(key, JSON.stringify({ ...entry, until: Date.now() - 1 }));
  });
  await page.goto(`${game}/`);
  await expect(allow).toBeVisible();
  expect(await stored()).toBeNull();
  expect(tags).toBe(3);
});
