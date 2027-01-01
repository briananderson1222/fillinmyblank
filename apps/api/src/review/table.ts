import type { GroupInfo, IdentityStart, Inbox, Provider, Session } from '@fimb/contracts';
import type { Pool } from 'pg';
import { account } from '../identity/links.ts';
import { finish } from '../identity/store.ts';
import { pilot } from '../pilot.ts';
import { hash } from '../social/router.ts';

// Only the sandbox process uses these subjects. No external email, OAuth or identity tokens.
export async function simulate(
  pool: Pool,
  provider: Provider,
  intent: IdentityStart['intent'],
  token?: string,
) {
  const bearer = token ? await hash(token) : null;
  const player = bearer ? (await account(pool, bearer)).id : null;
  return finish(
    pool,
    {
      provider,
      intent,
      bearer,
      player,
      platform: 'web',
      sealed: null,
      nonce: crypto.randomUUID(),
      expires: String(Date.now() + 30000),
    },
    await hash('fictional:' + provider),
    Date.now,
    { name: 'Sunny Finch' },
  );
}

export async function table(pool: Pool) {
  const player = await simulate(pool, 'email', 'create');
  if (!player) throw new Error('Demo player missing');
  return seedTable(pool, player.token, 'Demo table');
}

export async function seedTable(pool: Pool, owner: string, title: string) {
  const api = pilot(pool);
  async function call<T>(
    path: string,
    token?: string,
    payload?: unknown,
    method = payload ? 'POST' : 'GET',
  ): Promise<T> {
    const response = await api.request('/v1/' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error('Cannot prepare demo table: ' + path + ' ' + response.status);
    return response.json() as Promise<T>;
  }
  const group = await call<GroupInfo>('groups', owner, { title });
  const guests = [];
  for (const name of ['Milo Finch', 'Penny Fox']) {
    const guest = await call<Session>('sessions', undefined, { name, invite: group.invite });
    guests.push(guest.token);
  }
  await call('groups/' + group.circleId + '/invite', owner, undefined, 'DELETE');
  const { seats } = await call<Inbox>('inbox', owner);
  const move = (token: string, kind: 'post' | 'play', seat: string) =>
    call('games/' + group.circleId + '/moves', token, { kind, seat, index: 0 });
  const mine = seats.find((s) => s.mine);
  const theirs = seats.find((s) => s.owner === 'Milo Finch');
  if (!mine || !theirs) throw new Error('Demo seats missing');
  await move(owner, 'post', mine.id);
  for (const guest of guests) await move(guest, 'play', mine.id);
  await move(guests[0], 'post', theirs.id);
  return { api, token: owner };
}
