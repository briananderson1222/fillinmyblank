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
    viewport: { width: 320, height: 720 },
    reducedMotion: 'reduce',
  });
  const dist = resolve(cwd, 'dist');
  let mode = 'sandbox',
    owned = false,
    redirect = 'https://other.test/',
    reached = false;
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
            balance: 0,
            owned: [],
            badges: [],
            products: owned ? ['detour-pack'] : [],
            equipped: null,
            packs: owned ? [{ id: 'detour', name: 'Scenic detour' }] : [],
          },
        });
      expect(url.pathname).toBe('/v1/billing/stripe');
      if (req.method() === 'GET')
        return route.fulfill({
          json: {
            mode,
            binding: 'fixture',
            appId: 'fixture',
            offers: [
              { product: 'detour-pack', sku: 'test' },
              { product: 'winter-pass', sku: 'pass', endsAt },
              { product: 'club', sku: 'monthly' },
            ],
          },
        });
      if (req.postDataJSON().kind === 'restore') {
        owned = true;
        return route.fulfill({ json: { checked: 1, failed: 0 } });
      }
      expect(req.postDataJSON()).toEqual({
        kind: 'checkout',
        product: owned ? 'club' : 'detour-pack',
      });
      return route.fulfill({ json: { url: redirect } });
    }
    const path = resolve(dist, url.pathname.slice(1) || 'index.html');
    return path.startsWith(dist + sep) ? route.fulfill({ path }) : route.abort();
  });
  await page.goto(origin);
  const button = (name: string) => page.getByRole('button', { name });
  const buy = button('Test Scenic Detour pack');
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
  redirect = 'https://checkout.stripe.com/c/pay/cs_test_fixture';
  await expect(buy).toHaveCount(0);
  await expect(button('Test Winter Pass')).toBeVisible();
  await button('Test Club membership').click();
  await page.waitForURL(redirect, { timeout: 5000 });
  expect(reached).toBe(true);
});
