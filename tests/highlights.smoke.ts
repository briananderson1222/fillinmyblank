import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import type { Highlight, HighlightAction } from '@fimb/contracts';

// Isolate the unmounted panel from the shared Expo route tree. All requests
// stay in the test process. Run with tsx --test tests/highlights.smoke.ts.
async function panel(t: TestContext) {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'no-preference',
  });
  const errors: Error[] = [];
  page.on('pageerror', (err) => errors.push(err));
  await page.route('**/*', (route) => route.abort());
  const server = {
    allowed: true,
    products: [] as string[],
    shopDown: false,
    holdShop: false,
    shopReads: 0,
  };
  const calls: (HighlightAction | undefined)[] = [];
  const round: Highlight = {
    roundId: 'round',
    decidedAt: 42,
    prompt: 'A very long afternoon at the library ended with ____ and a book.',
    winner: {
      id: 'entry',
      author: 'A really long name',
      card: 'a very persuasive pigeon wearing an oversized hat',
      automated: false,
      counts: {},
      canReact: true,
    },
    others: [],
    favorite: false,
    canPreviewLine: true,
  };
  const more: Highlight[] = [];
  let done!: () => void;
  const pending = new Promise<void>((resolve) => {
    done = resolve;
  });
  await page.exposeFunction('transport', async (path: string, action?: HighlightAction) => {
    calls.push(action);
    if (path === 'shop?view=products') {
      assert.equal(action, undefined);
      server.shopReads++;
      if (server.shopDown) throw new Error('Unavailable');
      const products = server.products;
      if (server.holdShop) await pending;
      return { products, owned: ['souvenir'] };
    }
    if (path.includes('/late/')) return { rounds: [] };
    if (!action) return { rounds: [round, ...more] };
    if (action.kind === 'preview')
      return {
        preview:
          server.allowed && action.includeLine
            ? { redacted: false, prompt: round.prompt, card: round.winner.card }
            : { redacted: true },
      };
    if (action.kind === 'favorite') round.favorite = action.saved;
    if (action.kind === 'react') {
      await pending;
      round.winner.canReact = false;
      round.winner.mine = action.reaction;
    }
    return { round };
  });
  const bundle = await build({
    stdin: {
      contents: `
      import {createRoot} from 'react-dom/client';
      import {Highlights} from './apps/game/src/highlights';
      import slab from '@expo-google-fonts/alfa-slab-one/400Regular/AlfaSlabOne_400Regular.ttf';
      const font = new FontFace('Slab', 'url(' + slab + ')');
      document.fonts.add(font);
      const root=createRoot(document.getElementById('root'));
      window.show = (circleId, playerId = 'guest') => root.render(<Highlights tint="eclipse" playerId={playerId} circleId={circleId} request={window.transport}/>);
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', {
      value: async (data: ShareData) => {
        const file = data.files?.[0];
        if (!file) throw new Error();
        const bytes = await file.arrayBuffer();
        const png = new DataView(bytes);
        const kinds = [];
        for (let i = 8; i < bytes.byteLength; i += png.getUint32(i) + 12) {
          kinds.push(String.fromCharCode(...new Uint8Array(bytes, i + 4, 4)));
        }
        const bitmap = await createImageBitmap(file);
        document.body.dataset.shared = JSON.stringify({
          keys: Object.keys(data),
          files: data.files?.length,
          name: file.name,
          type: file.type,
          width: bitmap.width,
          height: bitmap.height,
          metadata: kinds.filter((k) => ['tEXt', 'iTXt', 'zTXt', 'eXIf'].includes(k)),
        });
        bitmap.close();
      },
    });
      font.load().then(() => window.show('first'));
    `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    jsx: 'automatic',
    bundle: true,
    write: false,
    alias: { 'react-native': 'react-native-web' },
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    loader: { '.png': 'dataurl', '.ttf': 'dataurl' },
  });
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const button = (name: string | RegExp) => page.getByRole('button', { name });
  t.after(() => assert.deepEqual(errors, []));
  return { button, page, calls, server, round, more, done };
}

test('narrow highlights panel, replay, reduced motion and a late response after switching', async (t) => {
  const { button, page, calls, server, done } = await panel(t);
  await expect(button('Replay reveal')).toBeVisible();
  await button('Replay reveal').click();
  assert.equal(calls.length, 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button('Replay reveal')).toHaveCount(0);

  await button('Saved moments · 0').click();
  await expect(page.getByText(/No saved moments/)).toBeVisible();
  await button('Show all moments').click();
  await button(/Save moment/).click();
  await expect(button(/★ Saved/)).toBeVisible();
  await button('Saved moments · 1').click();
  await button('Preview share card').click();
  await expect(page.getByText(/Classic is free/)).toBeVisible();
  await expect(button('High Tide')).toHaveCount(0);
  await expect(page.getByText(/stays in the group/)).toBeVisible();
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  const image = page.locator('img[src^="blob:"]');
  await expect(image).toBeVisible();
  await button('Use my card colors').click();
  await expect(image).toBeVisible();
  assert.deepEqual(
    await image.evaluate((img: HTMLImageElement) => {
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }),
    [192, 178, 255, 255],
  );
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-shared');
  await button('Share image').click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-shared',
    JSON.stringify({
      keys: ['files'],
      files: 1,
      name: 'fill-in-my-blank.png',
      type: 'image/png',
      width: 1080,
      height: 1080,
      metadata: [],
    }),
  );
  await page.evaluate(() => {
    delete document.body.dataset.shared;
  });
  await button('Include winning line').click();
  await expect(page.getByText(/pigeon/).first()).toBeVisible();
  await expect(page.getByText(/A really long name/)).toHaveCount(0);
  await expect(image).toBeVisible();
  server.allowed = false;
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Sharing permissions changed');
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-shared');
  await expect(image).toBeVisible();
  await page.evaluate("Object.defineProperty(navigator,'canShare',{value:()=>false})");
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Download PNG');
  await button('Close preview').click();
  await button(/React hilarious/).click();
  await expect(button(/React hilarious/)).toBeDisabled();
  await page.evaluate("window.show('late')");
  await expect(page.getByText(/The first winning line goes here/)).toBeVisible();
  done();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  assert.equal(calls.filter((c) => c?.kind === 'react').length, 1);
});

test('souvenir previews and PNGs use only the approved line and current products', async (t) => {
  const { button, page, calls, server, round } = await panel(t);
  await expect(button('Replay reveal')).toBeVisible();
  // Use a reviewed evergreen pairing, distinct from the synthetic long line.
  round.prompt = 'The museum just paid millions for ____.';
  round.winner.card = 'a very persuasive pigeon';
  server.products = ['souvenir'];
  await button('Refresh').click();
  await expect(page.getByText(/The museum/).first()).toBeVisible();
  assert.equal(server.shopReads, 0);
  await button('Preview share card').click();
  await expect(button('Classic')).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 900, height: 850 });
  const enlarged = await page.addStyleTag({
    content: 'button > div { font-size: 24px !important; }',
  });
  for (const name of ['High Tide', 'Starstruck', 'Encore']) {
    const rect = await button(name).boundingBox();
    assert.ok(rect && rect.width >= 48 && rect.width < 300 && rect.height >= 48);
  }
  await page.setViewportSize({ width: 320, height: 740 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await enlarged.evaluate((el) => {
    el.parentNode?.removeChild(el);
  });
  const image = page.locator('img[src^="blob:"]');
  const download = button('Download PNG');
  await button('High Tide').click();
  await expect(page.getByText(/stays in the group/)).toBeVisible();
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  await expect(button('Replay animation')).toBeEnabled();
  const before = calls.length;
  await button('Replay animation').click();
  await expect(page.getByTestId('postcard-motion')).toBeVisible();
  assert.equal(calls.length, before);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button('Replay animation')).toHaveCount(0);
  await expect(page.getByTestId('postcard-motion')).toHaveCount(0);
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      document.body.dataset.drawn += `${args[0]} `;
      draw.apply(this, args);
    };
  });
  await button('Include winning line').click();
  const sentence = 'The museum just paid millions for a very persuasive pigeon.';
  await expect(page.getByText(sentence)).toBeVisible();
  await expect(page.getByText(round.winner.author)).toHaveCount(0);
  for (const [name, color] of [
    ['Classic', [99, 235, 193]],
    ['High Tide', [8, 124, 134]],
    ['Starstruck', [64, 48, 99]],
    ['Encore', [145, 30, 64]],
  ] as const) {
    await page.evaluate(() => {
      document.body.dataset.drawn = '';
    });
    await button(name).click();
    await expect(button(name)).toHaveAttribute('aria-pressed', 'true');
    await expect(download).toBeEnabled();
    await expect(button('Replay animation')).toHaveCount(0);
    await expect(page.locator('body')).toHaveAttribute('data-drawn', new RegExp(sentence));
    await expect(page.locator('body')).not.toHaveAttribute(
      'data-drawn',
      /A really long name|guest|entry|first/,
    );
    const preview = await image.evaluate(async (img: HTMLImageElement) => {
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(img, 10, 1050, 1, 1, 0, 0, 1, 1);
      const response = await fetch(img.src);
      const blob = await response.blob();
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return {
        base64,
        width: img.naturalWidth,
        height: img.naturalHeight,
        color: Array.from(ctx.getImageData(0, 0, 1, 1).data),
      };
    });
    assert.equal(preview.width, 1080);
    assert.equal(preview.height, 1080);
    assert.deepEqual(preview.color, [...color, 255]);
    const reads: number = server.shopReads;
    const requestCount = calls.length;
    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    const data = await readFile(await file.path());
    assert.ok(data.equals(Buffer.from(preview.base64, 'base64')));
    assert.equal(server.shopReads - reads, name === 'Classic' ? 0 : 1);
    assert.deepEqual(calls.slice(requestCount).filter(Boolean), [
      { kind: 'preview', includeLine: true },
    ]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }
  server.allowed = false;
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Sharing permissions changed');
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  await expect(button('Encore')).toHaveAttribute('aria-pressed', 'true');
  server.products = ['souvenir-extra'];
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Review Classic');
  await expect(button('Encore')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-shared');
  await button('Close preview').click();
  server.shopDown = true;
  await button('Preview share card').click();
  await expect(download).toBeEnabled();
  await expect(button('High Tide')).toHaveCount(0);
  await button('Share image').click();
  await expect(page.locator('body')).toHaveAttribute('data-shared', /image\/png/);
});

test('a lost ownership check blocks paid export and a late one cannot follow a player switch', async (t) => {
  const { button, page, server, done } = await panel(t);
  server.products = ['souvenir'];
  await button('Preview share card').click();
  await button('High Tide').click();
  server.shopDown = true;
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Review Classic');
  await expect(button('High Tide')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-shared');
  assert.equal(server.shopReads, 2);
  await button('Close preview').click();

  // Hold the previous player's successful product response while Classic loads.
  server.shopDown = false;
  server.holdShop = true;
  await button('Preview share card').click();
  await expect.poll(() => server.shopReads).toBe(3);
  await expect(button('Download PNG')).toBeEnabled();
  server.products = [];
  server.holdShop = false;
  await page.evaluate("window.show('first', 'other')");
  await button('Preview share card').click();
  await expect(page.getByText(/Classic is free/)).toBeVisible();
  done();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await expect(button('High Tide')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-shared');
});

test('most laughs follows saved moments and favorite cards stay private to the group', async (t) => {
  const { button, page, round, more, calls } = await panel(t);
  await expect(button('Refresh')).toBeEnabled();
  round.favorite = true;
  round.winner.counts = { legendary: 8 };
  round.others = [{ ...round.winner, id: 'other', counts: { hilarious: 9 } }];
  more.push(
    {
      ...round,
      roundId: 'saved',
      winner: { ...round.winner, author: 'River', counts: { hilarious: 2 } },
    },
    {
      ...round,
      roundId: 'unsaved',
      favorite: false,
      winner: { ...round.winner, author: 'Sky', counts: { hilarious: 5 }, card: 'a tiny parade' },
    },
  );
  await button('Refresh').click();
  await expect(button('Most laughs, 5')).toBeEnabled();
  const before = calls.length;
  await button('Most laughs, 5').click();
  await expect(page.getByText('Sky won!')).toBeVisible();
  await expect(button('Most laughs, 5')).toBeDisabled();
  await button('Saved moments · 2').click();
  await expect(page.getByText(/Favorite card .*pigeon.*2 saved moments/)).toBeVisible();
  await button('Most laughs, 2').click();
  await expect(page.getByText('River won!')).toBeVisible();
  assert.equal(calls.length, before);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await button('Preview share card').click();
  await expect(page.getByText(/stays in the group/)).toBeVisible();
  await expect(page.getByText(/Favorite card|pigeon|River/)).toHaveCount(0);
  await page.evaluate("window.show('late')");
  await expect(page.getByText(/The first winning line goes here/)).toBeVisible();
  await expect(button(/Most laughs/)).toHaveCount(0);
  await expect(page.getByText(/Favorite card/)).toHaveCount(0);
});
