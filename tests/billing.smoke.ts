// Exercise the opt-in UI without compiling a tester or billing flag into shipped builds.
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect } from '@playwright/test';

test('narrow sandbox shop navigates only to Stripe and refreshes verified ownership', async (t) => {
  await mkdir('.local', { recursive: true });
  const cwd = await mkdtemp(resolve('.local/billing-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const path of ['app.json', 'package.json', 'assets', 'src'])
    await cp(resolve('apps/game', path), resolve(cwd, path), { recursive: true });
  await mkdir(resolve(cwd, 'app'));
  await writeFile(
    resolve(cwd, 'app/index.tsx'),
    `
    import { ShopScreen } from '../src/shop';
    import { ScrollView } from 'react-native';
    import { request } from '../src/client';
    const load = () => request('shop','test');
    export default function Fixture() {
      return <ScrollView><ShopScreen token="test" playerId="fixture" request={load} onClose={()=>{}}/></ScrollView>
    }`,
  );
  const origin = 'https://local.test';
  await promisify(execFile)(
    resolve('node_modules/.bin/expo'),
    ['export', '--platform', 'web', '--max-workers', '1'],
    {
      cwd,
      env: {
        ...process.env,
        EXPO_NO_DOTENV: '1',
        EXPO_NO_TELEMETRY: '1',
        CI: '1',
        EXPO_PUBLIC_API_URL: origin,
        EXPO_PUBLIC_BILLING_MODE: 'sandbox',
      },
    },
  );
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    locale: 'en-US',
    viewport: { width: 320, height: 720 },
    reducedMotion: 'reduce',
  });
  const dist = resolve(cwd, 'dist');
  let mode = 'sandbox',
    owned = false,
    club = false,
    supporterPrice = 399,
    redirect = 'https://other.test/',
    reached = false;
  let bonusClaims = 0;
  const endsAt = Date.now() + 7200000;
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === 'https://checkout.stripe.com') {
      reached = true;
      return route.fulfill({ body: 'Test checkout' });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/v1/')) {
      expect(req.headers().authorization).toBe('Bearer test');
      if (url.pathname === '/v1/shop')
        return route.fulfill({
          json: {
            balance: bonusClaims * 2,
            owned: [],
            badges: [],
            products: club ? ['club'] : owned ? ['detour-pack', 'supporter'] : [],
            equipped: null,
            packs: owned ? [{ id: 'detour', name: 'Scenic detour' }] : [],
          },
        });
      if (url.pathname.startsWith('/v1/ads/')) {
        expect(owned).toBe(true);
        expect(url.searchParams.get('platform')).toBe('web');
        if (url.pathname === '/v1/ads/status') {
          expect(req.method()).toBe('GET');
          return route.fulfill({
            json: {
              eligible: false,
              claimed: bonusClaims > 0,
              coins: 2,
              mode: 'test',
              resetsAt: Date.now() + 60000,
            },
          });
        }
        expect(url.pathname).toBe('/v1/ads/claim');
        expect(req.method()).toBe('POST');
        expect(req.postDataJSON()).toEqual({});
        bonusClaims++;
        return route.fulfill({ status: 204 });
      }
      expect(url.pathname).toBe('/v1/billing/stripe');
      if (req.method() === 'GET')
        return route.fulfill({
          json: {
            mode,
            binding: 'fixture',
            appId: 'fixture',
            offers: [
              { product: 'detour-pack', sku: 'test', price: { amount: 125, currency: 'usd' } },
              {
                product: 'winter-pass',
                sku: 'pass',
                endsAt,
                price: { amount: 200, currency: 'usd' },
              },
              { product: 'club', sku: 'monthly', price: { amount: 500, currency: 'usd' } },
              {
                product: 'supporter',
                sku: 'adfree',
                price: { amount: supporterPrice, currency: 'usd' },
              },
              { product: 'souvenir', sku: 'frames', price: { amount: 99, currency: 'usd' } },
            ],
          },
        });
      if (req.postDataJSON().kind === 'restore') {
        owned = true;
        return route.fulfill({ json: { checked: 2, failed: 0 } });
      }
      expect(req.postDataJSON()).toEqual({
        kind: 'checkout',
        product: club ? 'souvenir' : owned ? 'club' : 'detour-pack',
      });
      return route.fulfill({ json: { url: redirect } });
    }
    const path = resolve(dist, url.pathname.slice(1) || 'index.html');
    return path.startsWith(dist + sep) ? route.fulfill({ path }) : route.abort();
  });
  await page.goto(origin);
  const button = (name: string) => page.getByRole('button', { name });
  const buy = button('Test Scenic Detour pack');
  const supporter = button('Test Supporter · $3.99');
  const souvenir = button('Test Souvenir · $0.99');
  await expect(souvenir).toBeVisible();
  supporterPrice = 499;
  await supporter.click();
  await expect(
    page.getByText('Store details changed. Reopen the shop before you buy.'),
  ).toBeVisible();
  supporterPrice = 399;
  await buy.click({ timeout: 5000 });
  await expect(page.getByText(/Couldn’t confirm all purchases/)).toBeVisible();
  mode = 'live';
  await buy.click();
  await expect(
    page.getByText('Store details changed. Reopen the shop before you buy.'),
  ).toBeVisible();
  mode = 'sandbox';
  await button('Restore test purchases').click();
  await expect(page.getByText('Scenic detour', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.getByText('2 Laugh Coins', { exact: true })).toBeVisible();
  expect(bonusClaims).toBe(1);
  await expect(buy).toHaveCount(0);
  await expect(supporter).toHaveCount(0);
  await expect(souvenir).toBeVisible();
  await expect(button('Test Winter Pass')).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 750 });
  await page.addStyleTag({ content: '[dir="auto"] { font-size: 26px !important; }' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1000);
  await button('Test Club membership').click();
  await expect(page.getByText(/Couldn’t confirm all purchases/)).toBeVisible();
  redirect = 'https://checkout.stripe.com/c/pay/cs_test_fixture';
  club = true;
  await button('Refresh').click();
  await expect(page.getByText('Included with Club')).toHaveCount(2);
  await expect(supporter).toBeVisible();
  await souvenir.click();
  await page.waitForURL(redirect, { timeout: 5000 });
  expect(reached).toBe(true);
});
