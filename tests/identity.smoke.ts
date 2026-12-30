import { test } from 'node:test';
import { resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { identityFixture } from './identity-fixture.ts';

test(
  'narrow, reduced motion web sign-in, cancellation, linking, sign out and deletion reauthentication',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { app, settings, fixture } = await identityFixture(t);
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const context = await browser.newContext({
      viewport: { width: 320, height: 700 },
      reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(6000);
    const root = resolve('apps/game/dist');
    let cancel = true;
    const errors: string[] = [];
    context.on('weberror', () => errors.push('page error'));
    await context.route('**/*', async (route) => {
      const r = route.request();
      const url = new URL(r.url());
      if (url.origin === 'https://accounts.google.com') {
        fixture.nonce = url.searchParams.get('nonce') ?? '';
        const params = new URLSearchParams({ state: url.searchParams.get('state') ?? '' });
        if (cancel) params.set('error', 'access_denied');
        else params.set('code', 'synthetic code');
        const callback = await app.request(`/v1/identity/callback/google?${params}`);
        const destination = callback.headers.get('location');
        expect(callback.status).toBe(303);
        return route.fulfill({
          contentType: 'text/html',
          body: `<script>location.replace(${JSON.stringify(destination)})</script>`,
        });
      }
      if (url.origin === settings.IDENTITY_API_ORIGIN) {
        const response = await app.request(r.url(), {
          method: r.method(),
          headers: r.headers(),
          body: r.postData() ?? undefined,
        });
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      }
      const path = resolve(root, url.pathname.slice(1) || 'index.html');
      if (url.origin !== settings.IDENTITY_WEB_ORIGIN || !path.startsWith(root + sep))
        return route.abort();
      return route.fulfill({ path });
    });
    const page = await context.newPage();
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    await page.goto(settings.IDENTITY_WEB_ORIGIN);
    await page.getByRole('button', { name: /Play with friends/ }).click();
    await page.getByPlaceholder('Your nickname').fill('River');
    await button(/Start a game/).click();
    await button(/Profile & invites/).click();
    await button('Account & privacy').click();
    await button('Connect Apple or Google').click();
    await expect(button('Continue with Apple')).toBeVisible();
    await button('Continue with Google').click();
    await expect(page.getByRole('alert')).toContainText('canceled');
    await button('Cancel').click();
    await button('Connect Apple or Google').click();
    cancel = false;
    await button('Continue with Google').click();
    await button(/Profile & invites/).click();
    await button('Account & privacy').click();
    await expect(button('Disconnect Google')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toMatch(/^sealed\./);
    await page.reload();
    await button(/Profile & invites/).click();
    await button('Account & privacy').click();
    await expect(button('Disconnect Google')).toBeVisible();
    await expect(button('Create recovery code')).toHaveCount(0);
    await button('Sign out').click();
    await button('Confirm sign out').click();
    await expect(button('Sign in with Apple or Google')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
    await page.goto(`${settings.IDENTITY_WEB_ORIGIN}/?delete=1`);
    await button('Sign in with Apple or Google').click();
    await expect(button('Create a new profile')).toHaveCount(0);
    await button('Continue with Google').click();
    await expect(page.getByText('Delete River’s account?')).toBeVisible();
    await page.getByLabel('Type DELETE to confirm').fill('DELETE');
    const erase = button('Verify and permanently delete account');
    fixture.subject = 'other account';
    await erase.click();
    await expect(page.getByRole('alert')).toContainText('already linked');
    expect(fixture.revoked).toEqual([]);
    fixture.subject = 'synthetic subject';
    await erase.click();
    await expect(page.getByText('Account permanently deleted.')).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
    expect(errors).toEqual([]);
  },
);
