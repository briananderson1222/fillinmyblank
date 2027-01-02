import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showPrivacyChoices } from '../apps/game/src/ads/privacy.ts';

const loading = {
  code: 'privacy-options-form-error',
  message: 'A privacy options form is being loaded. Please try again later.',
};

test('first privacy tap waits for iOS and Android UMP preloading without reopening a saved form', async () => {
  for (const message of [
    loading.message,
    'Privacy options form is being loading. Please try again later.',
  ]) {
    let attempts = 0;
    const delays: number[] = [];
    const shown = await showPrivacyChoices(
      async () => {
        if (++attempts < 3) throw Object.assign(new Error(message), { code: loading.code });
      },
      () => true,
      async (ms) => {
        delays.push(ms);
      },
    );
    assert.equal(shown, true);
    assert.equal(attempts, 3);
    assert.deepEqual(delays, [400, 1000]);
  }
});

test('leaving the shop or losing foreground during preload cancels presentation', async () => {
  let active = true;
  let calls = 0;
  const shown = await showPrivacyChoices(
    async () => {
      calls++;
      throw loading;
    },
    () => active,
    async () => {
      active = false;
    },
  );
  assert.equal(shown, false);
  assert.equal(calls, 1);
  assert.equal(
    await showPrivacyChoices(
      assert.fail,
      () => false,
      () => assert.fail(),
    ),
    false,
  );
});

test('privacy preload retries are bounded and never swallow unrelated errors', async () => {
  for (const error of [
    loading,
    { ...loading, code: 'other' },
    { ...loading, message: 'Form dismissed' },
    null,
  ]) {
    let attempts = 0;
    await assert.rejects(
      showPrivacyChoices(
        async () => {
          attempts++;
          throw error;
        },
        () => true,
        async () => {},
      ),
      (e: unknown) => e === error,
    );
    assert.equal(attempts, error === loading ? 4 : 1);
  }
});
