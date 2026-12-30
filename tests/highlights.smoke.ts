import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import type { Highlight, HighlightAction } from '@fimb/contracts';

// Isolate the unmounted panel from the shared Expo route tree. All requests
// stay in the test process. Run with tsx --test tests/highlights.smoke.ts.
test('narrow highlights panel, replay, reduced motion and a late response after switching', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 740 },
    reducedMotion: 'no-preference',
  });
  const errors: Error[] = [];
  page.on('pageerror', (err) => errors.push(err));
  await page.route('**/*', (route) => route.abort());
  let allowed = true;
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
  let done!: () => void;
  const pending = new Promise<void>((resolve) => {
    done = resolve;
  });
  await page.exposeFunction('transport', async (path: string, action?: HighlightAction) => {
    calls.push(action);
    if (path.includes('/late/')) return { rounds: [] };
    if (!action) return { rounds: [round] };
    if (action.kind === 'preview')
      return {
        preview:
          allowed && action.includeLine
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
      const root=createRoot(document.getElementById('root'));
      window.show = circleId => root.render(<Highlights playerId="guest" circleId={circleId} request={window.transport}/>);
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
      window.show('first');
    `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    jsx: 'automatic',
    bundle: true,
    write: false,
    alias: { 'react-native': 'react-native-web' },
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
    loader: { '.png': 'dataurl' },
  });
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const button = (name: string | RegExp) => page.getByRole('button', { name });
  await expect(button('Replay reveal')).toBeVisible();
  await button('Replay reveal').click();
  assert.equal(calls.length, 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button('Replay reveal')).toHaveCount(0);

  await button('Saved moments · 0').click();
  await expect(page.getByText(/No saved moments/)).toBeVisible();
  await button('Show all moments').click();
  await button(/Favorite moment/).click();
  await expect(button(/Remove favorite/)).toBeVisible();
  await button('Saved moments · 1').click();
  await button('Preview share card').click();
  await expect(page.getByText(/stays in the group/)).toBeVisible();
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  const image = page.locator('img[src^="blob:"]');
  await expect(image).toBeVisible();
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
  allowed = false;
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Permission changed');
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-shared');
  await expect(image).toBeVisible();
  await page.evaluate("Object.defineProperty(navigator,'canShare',{value:()=>false})");
  await button('Share image').click();
  await expect(page.getByRole('alert')).toContainText('Try Download PNG');
  await button('Close preview').click();
  await button(/React hilarious/).click();
  await expect(button(/React hilarious/)).toBeDisabled();
  await page.evaluate("window.show('late')");
  await expect(page.getByText(/appear here after/)).toBeVisible();
  done();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await expect(page.getByText(/pigeon/)).toHaveCount(0);
  assert.deepEqual(errors, []);
  assert.equal(calls.filter((c) => c?.kind === 'react').length, 1);
});
