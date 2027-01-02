import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import type { ShopView } from '@fimb/contracts';
import {
  type EntitlementProvider,
  type Receipt,
  type VerifiedReceipt,
  MemoryShop,
  postgresShop,
  shopRouter,
  shopService,
  type ShopStore,
} from '../apps/api/src/shop/index.ts';
import { connect } from '../apps/api/src/pool.ts';
import { giftAt } from '../apps/api/src/shop/gifts.ts';
import gifts from '../apps/api/src/shop/gift-calendar.json' with { type: 'json' };
import { migrate } from '../apps/api/src/migrate.ts';

class LocalProvider implements EntitlementProvider {
  constructor(readonly id = 'test') {}
  readonly expectedAppId = 'game.test';
  readonly expectedAccountId = 'shared-publisher';
  private proofs = new Map<string, VerifiedReceipt>();
  issue(
    receipt: Receipt,
    scope: Partial<Pick<VerifiedReceipt, 'appId' | 'accountId' | 'environment'>> = {},
  ) {
    const proof = crypto.randomUUID();
    this.proofs.set(proof, {
      ...receipt,
      appId: this.expectedAppId,
      accountId: this.expectedAccountId,
      environment: 'sandbox',
      ...scope,
    });
    return proof;
  }
  async verify(proof: unknown) {
    return typeof proof === 'string' ? (this.proofs.get(proof) ?? null) : null;
  }
}

async function exercise(store: ShopStore, pool?: ReturnType<typeof connect>) {
  const [a, b, practice, bot, circle] = Array.from({ length: 5 }, () => crypto.randomUUID());
  await pool?.query("INSERT INTO players(id,name) VALUES ($1,'First'),($2,'Second')", [a, b]);
  let members = [a, b];
  let now = 1000;
  const service = shopService(
    store,
    {
      isPlayer: async (id) => id === a || id === b,
      members: async (_, id) => (id === circle ? members : []),
    },
    () => now,
  );
  const sessions = new Map([
    ['one', { playerId: a }],
    ['two', { playerId: b }],
    ['solo', { playerId: practice, practice: true }],
    ['robot', { playerId: bot, automated: true }],
    ['inactive', { playerId: crypto.randomUUID() }],
  ]);
  const app = new Hono().route(
    '/v1',
    shopRouter(service, async (token) => sessions.get(token)),
  );
  async function send(token: string, body?: unknown, path = '') {
    const response = await app.request(`/v1/shop${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response;
  }
  async function view(token = 'one', body?: unknown) {
    const response = await send(token, body);
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as ShopView;
  }
  assert.equal((await send('unknown')).status, 401);
  const products = (token = 'one') => send(token, undefined, '?view=products');
  assert.equal((await products('unknown')).status, 401);
  assert.equal((await products('inactive')).status, 403);
  for (const [token, player] of [
    ['solo', practice],
    ['robot', bot],
  ]) {
    assert.equal((await send(token)).status, 403);
    assert.equal((await products(token)).status, 403);
    await assert.rejects(service.award(player, 10, 'practice'), /Set up a profile to use the shop/);
    assert.equal((await store.wallet(player)).balance, 0);
  }
  const initial = await view();
  assert.deepEqual(initial, {
    balance: 0,
    badges: initial.badges,
    gift: initial.gift,
    owned: [],
    equipped: null,
    avatar: null,
    cardBack: null,
    products: [],
    packs: [],
  });
  const [first, second, third] = initial.badges;
  const buy = (item: typeof first) => ({ kind: 'buy', itemId: item.id, expectedPrice: item.price });
  const equip = { kind: 'equip', itemId: first.id };
  for (const forged of [
    { kind: 'award', amount: 10 },
    { kind: 'receipt' },
    { ...buy(first), playerId: b },
    { kind: 'equip', itemId: 'club' },
    { kind: 'buy', itemId: 'detour-pack', expectedPrice: 1 },
  ])
    assert.equal((await send('one', forged)).status, 400);
  assert.equal((await send('one', equip)).status, 409);
  assert.equal((await send('one', buy(first))).status, 409);
  for (const bad of [0, -1, 0.5, NaN, Infinity, 2147483648])
    await assert.rejects(service.award(a, bad, 'bad'), /Invalid reward/);
  await assert.rejects(service.award(a, 1, ''), /Invalid reward/);
  const award = service.award;
  await Promise.all(Array.from({ length: 8 }, () => award(a, first.price + third.price, first.id)));
  await award(a, 100, first.id);
  await award(b, 1, first.id);
  assert.equal((await view()).balance, first.price + third.price);
  assert.equal((await view('two')).balance, 1);
  assert.equal((await send('one', { ...buy(first), expectedPrice: 1 })).status, 409);
  const duplicates = await Promise.all(Array.from({ length: 6 }, () => view('one', buy(first))));
  for (const result of duplicates) {
    assert.deepEqual(result.owned, [first.id]);
    assert.equal(result.balance, third.price);
    assert.equal(result.equipped, null);
  }
  assert.equal((await view('one', equip)).equipped, first.id);
  assert.equal((await send('two', equip)).status, 409);
  assert.equal((await view('one', { kind: 'equip', itemId: null })).equipped, null);
  const attempts = await Promise.all([send('one', buy(second)), send('one', buy(third))]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const winner = attempts[0].ok ? second : third;
  const result = await view('one', { kind: 'equip', itemId: winner.id });
  assert.equal(result.equipped, winner.id);
  assert.equal(result.balance, third.price - winner.price);
  assert.deepEqual(result.owned, [first.id, winner.id].sort());
  assert.deepEqual((await view('two')).owned, []);

  const provider = new LocalProvider();
  const receipt: Receipt = {
    transactionId: `p-${a}`,
    playerId: a,
    product: 'detour-pack',
    expiresAt: null,
    refunded: false,
  };
  for (const id of ['apple', 'play', 'stripe']) {
    const verifier = new LocalProvider(id);
    for (const scope of [
      { appId: 'sibling.test' },
      { accountId: 'another-sandbox' },
      { environment: 'live' as const },
    ]) {
      await assert.rejects(
        service.reconcile(verifier, verifier.issue(receipt, scope), a),
        /Invalid purchase/,
      );
    }
    assert.deepEqual((await view()).packs, []);
    // The same transaction ID is independent in each verified sandbox.
    await service.reconcile(verifier, verifier.issue(receipt), a);
    assert.equal((await view()).packs.length, 1);
    await assert.rejects(
      service.reconcile(
        verifier,
        verifier.issue({ ...receipt, refunded: true }, { environment: 'live' }),
      ),
      /Invalid purchase/,
    );
    assert.equal((await view()).packs.length, 1);
    await service.reconcile(verifier, verifier.issue({ ...receipt, refunded: true }));
    assert.deepEqual((await view()).packs, []);
  }
  const proof = provider.issue(receipt);
  const reconcile = (p: unknown, expected?: string) => service.reconcile(provider, p, expected);
  const souvenir = { ...receipt, transactionId: `frame-${a}`, product: 'souvenir' };
  await reconcile(provider.issue(souvenir));
  assert.deepEqual(await (await products()).json(), { products: ['souvenir'] });
  assert.deepEqual(await (await products('two')).json(), { products: [] });
  await reconcile(provider.issue({ ...souvenir, refunded: true }));
  assert.deepEqual(await (await products()).json(), { products: [] });
  await assert.rejects(reconcile(receipt), /Invalid purchase/);
  await assert.rejects(reconcile(proof, b), /Invalid purchase/);
  for (const product of ['club', 'winter-pass', 'fake'])
    await assert.rejects(reconcile(provider.issue({ ...receipt, product })), /Invalid purchase/);
  await Promise.all([reconcile(proof, a), reconcile(proof, a)]);
  await assert.rejects(reconcile(provider.issue({ ...receipt, playerId: b }), b), /Conflicting/);
  await assert.rejects(
    reconcile(provider.issue({ ...receipt, playerId: b, refunded: true })),
    /Conflicting/,
  );
  assert.deepEqual((await view('two')).packs, []);
  assert.equal((await view()).packs.length, 1);
  const group = () => send('two', undefined, `/groups/${circle}`);
  assert.deepEqual(await (await group()).json(), {
    packs: [{ id: 'detour', name: 'Scenic detour' }],
  });
  members = [a];
  assert.equal((await group()).status, 403);
  members = [b];
  assert.deepEqual(await (await group()).json(), { packs: [] });
  members = [a, b];
  const refund = provider.issue({ ...receipt, refunded: true });
  await Promise.all([reconcile(refund), reconcile(refund), reconcile(proof)]);
  await reconcile(proof);
  assert.deepEqual(await (await group()).json(), { packs: [] });
  const pass = { ...receipt, transactionId: `pass-${a}`, product: 'winter-pass', expiresAt: 1100 };
  await reconcile(provider.issue({ ...pass, refunded: true }));
  await reconcile(provider.issue(pass));
  assert.deepEqual((await view()).packs, []);
  await reconcile(provider.issue({ ...pass, transactionId: `second-${a}` }));
  assert.deepEqual(
    (await view()).packs.map((p) => p.id),
    ['snow-day'],
  );
  const subscription = { ...pass, product: 'club', transactionId: `sub-${a}`, expiresAt: 1050 };
  await reconcile(provider.issue(subscription));
  assert.equal((await view()).packs.length, 2);
  await assert.rejects(
    reconcile(provider.issue({ ...subscription, expiresAt: 2000 })),
    /Conflicting/,
  );
  now = 1050;
  assert.deepEqual(await (await products()).json(), { products: ['winter-pass'] });
  assert.equal((await view()).packs.length, 1);
  await reconcile(
    provider.issue({ ...subscription, transactionId: `renew-${a}`, expiresAt: 1200 }),
  );
  await reconcile(provider.issue({ ...subscription, refunded: true }));
  now = 1100;
  assert.equal((await view()).packs.length, 2);
  now = 1200;
  assert.deepEqual(await (await products()).json(), { products: [] });
  assert.deepEqual(await view(), result);
  assert.deepEqual(await (await group()).json(), { packs: [] });
  // Parallel credits must survive a concurrent debit, without replacing the newer balance.
  const next = await view('two');
  await award(b, first.price, 'start');
  await Promise.all([
    view('two', buy(first)),
    ...Array.from({ length: 12 }, (_, i) => award(b, 1, `award-${i}`)),
  ]);
  assert.equal((await view('two')).balance, next.balance + 12);
  await award(b, 30, 'collection');
  for (const [id, slot, expected] of [
    ['avatar-sunny', 'avatar', 'sunny'],
    ['ripple', 'cardBack', 'ripple'],
  ] as const) {
    const item = initial.badges.find((i) => i.id === id);
    assert.ok(item);
    assert.equal((await send('two', { ...equip, itemId: id })).status, 409);
    await view('two', buy(item));
    assert.equal((await send('two', { ...equip, itemId: id, slot: 'equipped' })).status, 400);
    assert.equal((await view('two', { ...equip, itemId: id }))[slot], expected);
  }
  const dressed = await view('two', equip);
  assert.equal(dressed.avatar, 'sunny');
  assert.equal(dressed.cardBack, 'ripple');
  assert.equal(dressed.equipped, first.id);
  const removed = await view('two', { kind: 'equip', slot: 'avatar', itemId: null });
  assert.equal(removed.avatar, null);
  assert.equal(removed.cardBack, 'ripple');
  now = Date.parse('2027-01-01T23:59:59.999Z');
  const daily = { kind: 'gift', day: '2027-01-01' };
  const before = await view('two');
  assert.equal(before.gift?.claimed, false);
  assert.equal(before.gift?.coins, 3);
  assert.equal((await send('two', { ...daily, coins: 100 })).status, 400);
  for (const token of ['solo', 'robot']) assert.equal((await send(token, daily)).status, 403);
  const claims = await Promise.all(Array.from({ length: 8 }, () => view('two', daily)));
  assert.ok(claims.every((x) => x.balance === before.balance + 3 && x.gift?.claimed));
  assert.equal(claims.filter((x) => x.gift?.credited).length, 1);
  assert.equal((await view('two')).gift?.credited, undefined);
  assert.equal((await view('two', daily)).gift?.credited, undefined);
  assert.equal((await view()).gift?.claimed, false);
  now++;
  assert.equal((await send('two', daily)).status, 409);
  const saturday = await view('two');
  assert.equal(saturday.gift?.claimed, false);
  assert.equal(saturday.gift?.theme, 'weekend');
  assert.equal((await view('two', { ...daily, day: '2027-01-02' })).balance, before.balance + 5);
  await store.award(a, 1, 'gift/2027-01-02');
  const original = await view('one', { ...daily, day: '2027-01-02' });
  assert.equal(original.gift?.coins, 1);
  assert.equal(original.gift?.claimed, true);
  assert.deepEqual(
    original.gift.week?.map((d) => d.coins),
    [1, 1, 1, 3, 3, 1, 2],
  );
  const week = (await view('two')).gift?.week;
  assert.deepEqual(
    week?.map((d) => d.claimed),
    [false, false, false, false, true, true, false],
  );
  assert.deepEqual(
    week?.map((d) => d.coins),
    [1, 1, 1, 3, 3, 2, 2],
  );
  now = Date.parse('2027-01-04T00:00:00Z');
  assert.deepEqual(
    (await view('two')).gift?.week?.map((d) => d.claimed),
    Array(7).fill(false),
  );
  sessions.delete('one');
  assert.equal((await products()).status, 401);
  assert.equal((await send('one', equip)).status, 401);
  return { player: a, result };
}

test('shop contract in memory', async () => {
  await exercise(new MemoryShop());
});
const url = process.env.TEST_DATABASE_URL;
test(
  'shop contract, atomic ledger and persistent inventory in Postgres',
  { skip: !url },
  async (t) => {
    if (!url) throw new Error('Test database required');
    const pool = connect(url, 4);
    t.after(() => pool.end());
    await migrate(pool);
    const { player, result } = await exercise(postgresShop(pool), pool);
    const ledger = await pool.query(
      'SELECT count(*)::int AS entries, sum(amount)::int AS balance FROM shop_ledger WHERE player_id=$1',
      [player],
    );
    assert.deepEqual(ledger.rows, [{ entries: 4, balance: result.balance + 1 }]);
    assert.deepEqual(await postgresShop(pool).wallet(player), {
      balance: result.balance + 1,
      owned: result.owned,
      equipped: result.equipped,
      avatar: null,
      cardBack: null,
    });
    for (const sql of [
      'UPDATE shop_ledger SET amount=1 WHERE player_id=$1',
      'DELETE FROM shop_ledger WHERE player_id=$1',
    ])
      await assert.rejects(pool.query(sql, [player]), /append-only/);
    const receipt = await pool.query(
      'SELECT count(*)::int AS n FROM shop_receipt WHERE player_id=$1 AND product=$2 AND provider=$3',
      [player, 'detour-pack', JSON.stringify(['test', 'shared-publisher', 'game.test', 'sandbox'])],
    );
    assert.equal(receipt.rows[0].n, 1);
    t.diagnostic(`Shop response ${Buffer.byteLength(JSON.stringify(result))} bytes`);
  },
);

test('approved gift artwork runs for one UTC day independently of card releases', () => {
  assert.equal(new Set(gifts.map((g) => g.eventDate)).size, gifts.length);
  for (const event of gifts) {
    const start = Date.parse(event.eventDate);
    const end = Date.parse(event.expiresAt);
    assert.equal(end - start, 86400000);
    assert.equal(new URL(event.sourceUrl).protocol, 'https:');
    assert.equal(giftAt(start).title, event.title);
    assert.equal(giftAt(start).resetsAt, end);
    assert.equal(giftAt(end - 1).coins, 3);
    assert.notEqual(giftAt(start - 1).title, event.title);
    assert.notEqual(giftAt(end).title, event.title);
    for (const change of [
      { status: 'draft' },
      { status: 'withdrawn' },
      { reviewedAt: event.expiresAt },
      { expiresAt: event.eventDate },
    ]) {
      assert.notEqual(giftAt(start, [{ ...event, ...change }]).title, event.title);
    }
  }
  assert.equal(giftAt(Date.parse('2027-08-03')).coins, 1);
  assert.equal(giftAt(Date.parse('2027-10-31')).coins, 3);
});
