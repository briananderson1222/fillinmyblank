import { randomBytes, randomUUID } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { jwtVerify } from 'jose';
import { adminRouter } from '../apps/api/src/identity/admin.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { identityFixture } from './identity-fixture.ts';

test(
  'admin handoff waits for confirmation after same-tab sign-in and replaces the game URL',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const game = 'https://game.fillinmyblank.com';
    const admin = 'https://admin.fillinmyblank.com';
    const { pool, app, fixture, settings } = await identityFixture(t, false, game);
    const key = randomBytes(32);
    const nonce = randomBytes(32).toString('base64url');
    const player = randomUUID();
    app.route(
      '/',
      adminRouter(pool, key.toString('base64url'), () => fixture.now),
    );
    await pool.query("INSERT INTO players(id,name) VALUES ($1,'Sky')", [player]);
    await pool.query('INSERT INTO sessions(player,digest) VALUES ($1,$2)', [
      player,
      await hash(randomUUID()),
    ]);
    await pool.query("INSERT INTO identities(player,provider,subject) VALUES ($1,'google',$2)", [
      player,
      await hash(JSON.stringify(['google', fixture.subject])),
    ]);

    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    const context = await browser.newContext({
      viewport: { width: 320, height: 700 },
      reducedMotion: 'reduce',
    });
    context.setDefaultTimeout(10000);
    await context.addInitScript(() => {
      window.open = () => null;
    });
    const root = resolve('apps/game/dist');
    let signIns = 0;
    let posts = 0;
    let navigations = 0;
    let invalid = true;
    await context.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      expect(url.href.includes(nonce)).toBe(false);
      expect(url.href.includes('ticket=')).toBe(false);
      if (url.origin === admin) {
        navigations++;
        expect(url.href).toBe(`${admin}/`);
        expect(req.headers().authorization).toBeUndefined();
        return route.fulfill({ contentType: 'text/html', body: 'Admin fixture' });
      }
      if (url.origin === 'https://accounts.google.com') {
        signIns++;
        fixture.nonce = url.searchParams.get('nonce') ?? '';
        const params = new URLSearchParams({
          state: url.searchParams.get('state') ?? '',
          code: 'synthetic code',
        });
        const callback = await app.request(`/v1/identity/callback/google?${params}`);
        return route.fulfill({
          contentType: 'text/html',
          body: `<script>location.replace(${JSON.stringify(callback.headers.get('location'))})</script>`,
        });
      }
      if (url.origin === settings.IDENTITY_API_ORIGIN) {
        if (url.pathname === '/v1/admin/handoff' && req.method() === 'POST') {
          posts++;
          expect(req.postDataJSON()).toEqual({ nonce });
          expect(req.headers().origin).toBe(game);
          expect(req.headers().referer).toBeUndefined();
          expect(req.headers().authorization?.startsWith('Bearer id1.')).toBe(true);
          expect(req.headers().cookie).toBeUndefined();
          if (invalid)
            return route.fulfill({
              headers: { 'Access-Control-Allow-Origin': game },
              json: { ticket: 'malformed', redirect: 'https://example.invalid' },
            });
        }
        const response = await app.request(req.url(), {
          method: req.method(),
          headers: req.headers(),
          body: req.postData() ?? undefined,
        });
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        });
      }
      const path = resolve(
        root,
        url.pathname === '/profile' ? 'index.html' : url.pathname.slice(1) || 'index.html',
      );
      if (url.origin !== game || !path.startsWith(root + sep)) return route.abort();
      return route.fulfill({ path });
    });
    let page = await context.newPage();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    let proceed = button('Continue to admin');
    await page.goto(`${game}/#admin=invalid`);
    await expect(button('Sign in with Google')).toBeVisible();
    await expect(page).toHaveURL(`${game}/`);
    await expect(page.getByText('Admin sign-in')).toHaveCount(0);
    // A different tab's guest can connect or sign out, never continue directly.
    const other = await context.newPage();
    await other.goto(game);
    await other.getByRole('button', { name: /Play with friends/ }).click();
    await other.getByPlaceholder('Your nickname').fill('River');
    await other.getByRole('checkbox', { name: 'I agree to the community rules' }).click();
    await other.getByRole('button', { name: /Start a game/ }).click();
    await expect(other.getByRole('button', { name: /Profile & invites/ })).toBeVisible();
    await other.goto(`${game}/#admin=${nonce}`);
    await expect(other.getByText(/Guests can’t continue/)).toBeVisible();
    await expect(other.getByRole('button', { name: 'Continue to admin' })).toHaveCount(0);
    await other.close();
    await page.goto(`${game}/#admin=${nonce}`);
    await expect(page.getByText('Admin sign-in')).toBeVisible();
    await expect(page).toHaveURL(`${game}/`);
    await expect(proceed).toHaveCount(0);
    await button('Sign in with Google').click();
    await expect(proceed).toBeVisible();
    await expect(page.getByText(/Continue as Sky/)).toBeVisible();
    expect(posts).toBe(0);
    await button('Back to game').click();
    await expect(button('Sky Profile & invites')).toBeVisible();
    // The public site's My account link and a fresh admin tab both reuse the game login.
    const account = await context.newPage();
    await account.goto(game + '/profile');
    await expect(account.getByRole('button', { name: 'Account & privacy' })).toBeVisible();
    await page.close();
    page = await context.newPage();
    proceed = button('Continue to admin');
    await page.goto(`${game}/#admin=${nonce}`);
    await expect(proceed).toBeVisible();
    expect(posts).toBe(0);
    expect(navigations).toBe(0);
    for (const width of [800, 320]) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '22px';
      });
      expect((await proceed.boundingBox())?.height).toBeGreaterThanOrEqual(48);
      expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    }
    expect(
      await page.evaluate((n) => JSON.stringify([localStorage, sessionStorage]).includes(n), nonce),
    ).toBe(false);
    await proceed.click();
    await expect(page.getByRole('alert')).toContainText('Start again');
    expect(navigations).toBe(0);
    invalid = false;
    const before = await page.evaluate(() => history.length);
    await proceed.click();
    await page.waitForURL((url) => url.origin === admin);
    const url = new URL(page.url());
    expect(url.search).toBe('');
    const { payload } = await jwtVerify(url.hash.slice('#ticket='.length), key, {
      algorithms: ['HS256'],
      audience: admin,
      issuer: settings.IDENTITY_API_ORIGIN,
      currentDate: new Date(fixture.now),
    });
    expect(payload.nonce).toBe(nonce);
    expect(payload.sub).toBe(player);
    expect(await page.evaluate(() => history.length)).toBe(before);
    expect(posts).toBe(2);
    expect(navigations).toBe(1);
    expect(signIns).toBe(1);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    const pending = await context.newPage();
    await pending.goto(game + '/#admin=' + randomBytes(32).toString('base64url'));
    await expect(pending.getByText(/Continue as Sky/)).toBeVisible();
    for (const name of ['Account & privacy', 'Sign out', 'Confirm sign out'])
      await account.getByRole('button', { name, exact: true }).click();
    await expect(pending.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    await expect(pending.getByText(/Continue as Sky/)).toHaveCount(0);
    expect(posts).toBe(2);
  },
);
