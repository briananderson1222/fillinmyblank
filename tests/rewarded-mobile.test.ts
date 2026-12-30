import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RewardedClaim, RewardedStatus } from '@fimb/contracts';
import {
  adRequest,
  automaticCredit,
  available,
  rewards,
  supported,
  watch,
} from '../apps/game/src/ads/flow.ts';
import { present } from '../apps/game/src/ads/present.ts';

const qa = { mode: 'test' } as const;
const live = {
  mode: 'live',
  platform: 'ios',
  unit: 'ca-app-pub-1111111111111111/2222222222',
} as const;
const offer: RewardedStatus = {
  ...qa,
  treatment: 'adult',
  eligible: true,
  claimed: false,
  coins: 2,
  resetsAt: Date.now() + 600000,
};
const ticket: RewardedClaim = {
  treatment: 'adult',
  claim: 'opaque',
  adUnit: live.unit,
  expiresAt: Date.now() + 60000,
};

test('only explicitly configured native builds can show an offer, never live in development', () => {
  assert.equal(supported(undefined, 'ios', false), undefined);
  assert.equal(supported(qa, 'web', false), undefined);
  assert.equal(supported(qa, 'windows', false), undefined);
  assert.equal(supported(live, 'android', false), undefined);
  assert.equal(supported(live, 'ios', true), undefined);
  assert.equal(supported({ ...live, unit: 'invalid' }, 'ios', false), undefined);
  assert.equal(supported(live, 'ios', false), live);
  assert.equal(supported(qa, 'android', true), qa);
  assert.equal(available(offer, live), false);
});

test('supporters receive a single server credit with no ad, including web', async () => {
  for (const platform of ['web', 'ios', 'android']) {
    const calls: unknown[] = [];
    const api = rewards(
      async <T>(path: string, token: string, body?: object) => {
        calls.push([path, token, body]);
        return (body ? undefined : { ...offer, eligible: false }) as T;
      },
      'session',
      platform,
    );
    await automaticCredit(api, new AbortController().signal, async () => {
      calls.push('refresh');
    });
    assert.deepEqual(calls, [
      [`ads/status?platform=${platform}&review=1`, 'session', undefined],
      [`ads/claim?platform=${platform}&review=1`, 'session', {}],
      'refresh',
    ]);
  }
});

test('supporter path skips settled or changed entitlements and ignores late replies', async () => {
  for (const status of [offer, { ...offer, eligible: false, claimed: true }])
    await automaticCredit(
      { status: async () => status, claim: assert.fail },
      new AbortController().signal,
      assert.fail,
    );
  const controller = new AbortController();
  const status = async () => ({ ...offer, eligible: false });
  await automaticCredit({ status, claim: async () => ticket }, controller.signal, assert.fail);
  await automaticCredit(
    {
      status,
      claim: async () => {
        controller.abort();
        return undefined;
      },
    },
    controller.signal,
    assert.fail,
  );
});

test('stale, unsupported, invalid or changed offers never load the SDK', async () => {
  for (const change of [
    { treatment: undefined },
    { treatment: 'teen' as const },
    { eligible: false },
    { claimed: true },
    { mode: 'live' as const },
    { coins: 3 },
    { coins: 0 },
    { resetsAt: 0 },
    { resetsAt: offer.resetsAt + 1 },
  ]) {
    const api = { status: async () => ({ ...offer, ...change }), claim: assert.fail };
    assert.equal(await watch(api, qa, offer, new AbortController().signal, assert.fail), 'changed');
  }
});

test('consent denial, consent errors and session changes stop before claim', async () => {
  const api = { status: async () => offer, claim: assert.fail };
  const controller = new AbortController();
  const run = (consent: () => Promise<boolean>) =>
    watch(api, qa, offer, controller.signal, async () => ({ consent, play: () => assert.fail() }));
  assert.equal(await run(async () => false), 'blocked');
  await assert.rejects(
    run(async () => {
      throw new Error('offline');
    }),
  );
  assert.equal(
    await run(async () => {
      controller.abort();
      return true;
    }),
    'blocked',
  );
});

test('test ads always use the SDK demo unit, with an opaque SSV claim and no player identifier', async () => {
  const calls: string[] = [];
  const result = await watch(
    {
      status: async () => {
        calls.push('status');
        return offer;
      },
      claim: async () => {
        calls.push('claim');
        return ticket;
      },
    },
    qa,
    offer,
    new AbortController().signal,
    async () => ({
      consent: async () => {
        calls.push('consent');
        return true;
      },
      play: async (claim, build) => {
        calls.push('show');
        assert.deepEqual(adRequest(build, claim, 'sample'), [
          'sample',
          {
            requestNonPersonalizedAdsOnly: true,
            serverSideVerificationOptions: { customData: 'opaque' },
          },
        ]);
        return true;
      },
    }),
  );
  assert.deepEqual(calls, ['status', 'consent', 'claim', 'show']);
  assert.equal(result, 'pending');
});

test('live claims require matching units, a nonempty ticket, and time to show', async () => {
  const status = { ...offer, mode: 'live' as const };
  for (const claim of [
    undefined,
    { ...ticket, treatment: 'teen' as const },
    { ...ticket, claim: '' },
    { ...ticket, expiresAt: 1 },
    { ...ticket, adUnit: 'other' },
  ]) {
    const api = { status: async () => status, claim: async () => claim };
    assert.equal(
      await watch(api, live, status, new AbortController().signal, async () => ({
        consent: async () => true,
        play: () => assert.fail(),
      })),
      'changed',
    );
  }
  assert.equal(adRequest(live, ticket, 'sample')[0], live.unit);
});

function player(show: () => Promise<void> = async () => {}) {
  const events = {
    LOADED: 'rewarded_loaded',
    ERROR: 'error',
    EARNED_REWARD: 'rewarded_earned_reward',
    CLOSED: 'closed',
  } as Parameters<typeof present>[1];
  const handlers = new Map<string, () => void>();
  const controller = new AbortController();
  let destroyed = false;
  let active = true;
  const result = present(
    {
      addAdEventListener(name, callback) {
        handlers.set(name, callback as () => void);
        return () => handlers.delete(name);
      },
      load() {},
      show,
      destroy() {
        handlers.clear();
        destroyed = true;
      },
    },
    events,
    controller.signal,
    () => active && !controller.signal.aborted,
  );
  return {
    emit: (event: string) => handlers.get(event)?.(),
    abort: () => controller.abort(),
    background: () => {
      active = false;
    },
    destroyed: () => destroyed,
    result,
  };
}

test('a reward event alone cannot confirm credit, close settles once and releases the ad', async () => {
  let shows = 0;
  const ad = player(async () => {
    shows++;
  });
  ad.emit('rewarded_loaded');
  ad.emit('rewarded_loaded');
  ad.emit('rewarded_earned_reward');
  assert.equal(shows, 1);
  assert.equal(ad.destroyed(), false);
  ad.emit('closed');
  assert.equal(await ad.result, true);
  assert.equal(ad.destroyed(), true);
  const skipped = player();
  skipped.emit('rewarded_loaded');
  skipped.emit('closed');
  assert.equal(await skipped.result, false);
});

test('load errors, rejected shows, cancellation, expiry and background release the ad', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const reason of ['error', 'cancel', 'timeout', 'show', 'background']) {
    const ad = player(async () => {
      throw new Error('show failed');
    });
    if (reason === 'error') ad.emit('error');
    else if (reason === 'cancel') ad.abort();
    else if (reason === 'timeout') t.mock.timers.tick(30001);
    else {
      if (reason === 'background') ad.background();
      ad.emit('rewarded_loaded');
    }
    await assert.rejects(ad.result);
    assert.equal(ad.destroyed(), true);
  }
});
