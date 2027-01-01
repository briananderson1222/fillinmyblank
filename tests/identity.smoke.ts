import { destination } from '../apps/game/src/home/routes.ts';
import { test } from 'node:test';
import { resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { identityFixture } from './identity-fixture.ts';

for (const blocked of [true, false])
  for (const provider of ['Apple', 'Google'])
    test(
      `${blocked ? 'same-tab' : 'popup'} ${provider} web sign-in, cancellation, linking, sign out and deletion reauthentication`,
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
          const apple = url.origin === 'https://appleid.apple.com';
          if (apple || url.origin === 'https://accounts.google.com') {
            fixture.nonce = url.searchParams.get('nonce') ?? '';
            const params = new URLSearchParams({ state: url.searchParams.get('state') ?? '' });
            if (cancel) params.set('error', 'access_denied');
            else params.set('code', 'synthetic code');
            const callback = apple
              ? await app.request('/v1/identity/callback/apple', {
                  method: 'POST',
                  headers: { 'content-type': 'application/x-www-form-urlencoded' },
                  body: params.toString(),
                })
              : await app.request(`/v1/identity/callback/google?${params}`);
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
          const path = resolve(
            root,
            url.pathname === '/join' || destination(url.pathname)
              ? 'index.html'
              : url.pathname.slice(1),
          );
          if (url.origin !== settings.IDENTITY_WEB_ORIGIN || !path.startsWith(root + sep))
            return route.abort();
          return route.fulfill({ path });
        });
        if (blocked)
          await context.addInitScript(() => {
            window.open = () => null;
          });
        const page = await context.newPage();
        const button = (name: string | RegExp) =>
          page.getByRole('button', { name, exact: typeof name === 'string' });
        await page.goto(settings.IDENTITY_WEB_ORIGIN);
        await expect(button(/recover/i)).toHaveCount(0);
        const signIn = button('Sign in with ' + provider);
        for (const width of [320, 800]) {
          await page.setViewportSize({ width, height: 700 });
          const apple = button('Sign in with Apple');
          const google = button('Sign in with Google');
          await expect(google).toBeVisible();
          await expect
            .poll(async () => {
              const a = await apple.boundingBox();
              const g = await google.boundingBox();
              return (
                a &&
                g &&
                a.width === 48 &&
                g.width === 48 &&
                a.x + a.width + 6 <= g.x &&
                a.y === g.y
              );
            })
            .toBe(true);
          for (const name of [
            /Play with friends/,
            /Practice with 4 bots/,
            /Settings/,
            /Sign in with Apple$/,
            /Sign in with Google$/,
          ]) {
            const control = button(name);
            await expect(control).toBeVisible();
            const box = await control.boundingBox();
            expect(box?.width).toBeLessThanOrEqual(216);
            expect(box?.height).toBeGreaterThanOrEqual(48);
          }
        }
        await page.setViewportSize({ width: 320, height: 700 });
        await button(/Play with friends/).click();
        await page.getByPlaceholder('Your nickname').fill('River');
        await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
        await button(/Start a game/).click();
        await button(/Profile & invites/).click();
        await button('Account & privacy').click();
        await button('Connect Apple or Google').click();
        for (const width of [320, 800]) {
          await page.setViewportSize({ width, height: 700 });
          const boxes = [];
          for (const name of ['Apple', 'Google']) {
            const control = button('Sign in with ' + name);
            await expect(control).toBeVisible();
            await expect
              .poll(() =>
                control.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth),
              )
              .toBeGreaterThan(0);
            const box = await control.boundingBox();
            expect(box?.height).toBe(48);
            expect(box?.width).toBe(48);
            boxes.push(box?.width);
          }
          expect(boxes[0]).toBe(boxes[1]);
        }
        await page.setViewportSize({ width: 320, height: 700 });
        await button(`Sign in with ${provider}`).click();
        await expect(page.getByRole('alert')).toContainText('canceled');
        if (blocked) {
          await expect(page).toHaveURL(/\/profile$/);
          await button('Account & privacy').click();
        } else await button('Cancel').click();
        await button('Connect Apple or Google').click();
        cancel = false;
        await button(`Sign in with ${provider}`).click();
        await expect(page.getByRole('heading', { name: 'River', exact: true })).toBeVisible();
        await button('Account & privacy').click();
        await expect(button(`Disconnect ${provider}`)).toBeVisible();
        expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
        expect(await page.evaluate(() => localStorage.getItem('fimb.linked.v1'))).toMatch(
          /^sealed\./,
        );
        if (provider === 'Google') {
          await button('Add sign-in').click();
          await expect(button('Sign in with Google')).toHaveCount(0);
          await button('Sign in with Apple').click();
          await expect(button('Account & privacy')).toHaveAttribute('aria-expanded', 'false');
          await button('Account & privacy').click();
          await expect(
            page.getByText('Signed in with Google. Also connected to Apple.'),
          ).toBeVisible();
          await expect(button('Add sign-in')).toHaveCount(0);
          await button('Disconnect Google').click();
          await button('Verify Apple').click();
          await expect(button('Account & privacy')).toHaveAttribute('aria-expanded', 'false');
          await button('Account & privacy').click();
          await expect(
            page.getByText('Signed in with Apple. Also connected to Google.'),
          ).toBeVisible();
          await button('Disconnect Google').click();
          await button('Verify and disconnect').click();
          await expect(button('Account & privacy')).toHaveAttribute('aria-expanded', 'false');
          await button('Account & privacy').click();
          await expect(button('Disconnect Google')).toHaveCount(0);
          await expect(button('Disconnect Apple')).toBeVisible();
          expect(fixture.revoked).toEqual(['https://oauth2.googleapis.com/revoke']);
          await button('Add sign-in').click();
          await button('Sign in with Google').click();
          await expect(button('Account & privacy')).toHaveAttribute('aria-expanded', 'false');
        }
        const other = await context.newPage();
        await other.goto(settings.IDENTITY_WEB_ORIGIN);
        await expect(other.getByRole('button', { name: 'River Profile & invites' })).toBeVisible();
        await page.reload();
        await expect(page).toHaveURL(/\/profile$/);
        await button('Account & privacy').click();
        await expect(button(`Disconnect ${provider}`)).toBeVisible();
        await expect(button('Create recovery code')).toHaveCount(0);
        await button('Sign out').click();
        await button('Confirm sign out').click();
        await expect(signIn).toBeVisible();
        await expect(other.getByRole('button', { name: 'Sign in with ' + provider })).toBeVisible();
        await other.close();
        expect(await page.evaluate(() => localStorage.getItem('fimb.linked.v1'))).toBeNull();
        expect(await page.evaluate(() => sessionStorage.getItem('fimb.guest.v1'))).toBeNull();
        await page.goto(`${settings.IDENTITY_WEB_ORIGIN}/?delete=1`);
        await expect(signIn).toBeVisible();
        await expect(button('Create a new profile')).toHaveCount(0);
        await button(`Sign in with ${provider}`).click();
        await expect(page.getByText('Delete River’s account?')).toBeVisible();
        await page.getByLabel('Type DELETE to confirm').fill('DELETE');
        const erase = button('Verify and permanently delete account');
        fixture.subject = 'other account';
        await erase.click();
        await expect(page.getByRole('alert')).toContainText('already linked');
        expect(fixture.revoked).toEqual(
          provider === 'Google' ? ['https://oauth2.googleapis.com/revoke'] : [],
        );
        if (blocked) await page.getByLabel('Type DELETE to confirm').fill('DELETE');
        fixture.subject = 'synthetic subject';
        await erase.click();
        await expect(page.getByText('Account permanently deleted.')).toBeVisible();
        expect(fixture.revoked.at(-1)).toBe('https://appleid.apple.com/auth/revoke');
        expect(await page.evaluate(() => localStorage.getItem('fimb.linked.v1'))).toBeNull();
        expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
        expect(
          await page.evaluate(() =>
            Object.keys(sessionStorage).filter(
              (k) => k.startsWith('fimb.redirect') || k.startsWith('fimb.return'),
            ),
          ),
        ).toEqual([]);
        // A deletion link must never recreate an erased profile.
        await page.goto(settings.IDENTITY_WEB_ORIGIN + '/?delete=1');
        await signIn.click();
        await expect(page.getByRole('alert')).toContainText('No profile');
        const exchanges = fixture.exchanges.length;
        await page.goto(
          settings.IDENTITY_WEB_ORIGIN + '/join#join=aabbeeff-1234-4567-89ab-abcdefabcdef',
        );
        await expect(page.getByText('You’re invited!')).toBeVisible();
        await signIn.click();
        await expect(button(/Join as /)).toBeVisible();
        await expect(page.getByText('No groups yet')).toBeVisible();
        expect((await button('Create or join →').boundingBox())?.width).toBeLessThan(220);
        expect(fixture.exchanges).toHaveLength(exchanges + 1);
        await button('Not now').click();
        await button(/Profile & invites/).click();
        await button('Account & privacy').click();
        const nickname = page.getByLabel('Profile name', { exact: true });
        await expect(nickname).toHaveValue(/^\w+ \w+ \d{4}$/);
        await nickname.fill('Willow');
        await expect(button('Save profile name')).toBeDisabled();
        await page.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
        await button('Save profile name').click();
        await expect(page.getByRole('heading', { name: 'Willow' })).toBeVisible();
        await button('Sign out').click();
        await button('Confirm sign out').click();
        await signIn.click();
        await expect(button('Willow Profile & invites')).toBeVisible();
        expect(fixture.exchanges).toHaveLength(exchanges + 2);
        expect(errors).toEqual([]);
      },
    );
