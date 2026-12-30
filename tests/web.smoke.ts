import { test } from 'node:test';
import { resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { api } from '../apps/api/src/http.ts';
import { Memory } from '../apps/api/src/store.ts';

test('web guest joins a private circle and resumes on reload', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 375, height: 780 } });
  const app = api(new Memory());
  const dir = resolve('apps/game/dist');
  // The production origins are intercepted. No DNS, dev server or external services.
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === 'https://api.fillinmyblank.com') {
      const result = await app.request(req.url(), {
        method: req.method(),
        headers: req.headers(),
        body: req.postData() ?? undefined,
      });
      return route.fulfill({
        status: result.status,
        headers: Object.fromEntries(result.headers),
        body: await result.text(),
      });
    }
    if (url.origin !== 'https://fillinmyblank.com') return route.abort();
    const path = resolve(dir, url.pathname.slice(1) || 'index.html');
    if (!path.startsWith(dir + sep)) return route.abort();
    return route.fulfill({ path });
  });
  await page.goto('https://fillinmyblank.com/');
  await page.getByPlaceholder('Your nickname').fill('Ari');
  await page.getByRole('button', { name: /Start a game/ }).click();
  await expect(page.getByText('Invite two friends')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Ari.*★/)).toBeVisible();
});
