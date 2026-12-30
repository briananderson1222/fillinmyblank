import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { type Config, open } from './claim.ts';

const endpoint = 'https://www.gstatic.com/admob/reward/verifier-keys.json';

async function download(transport: typeof fetch) {
  const response = await transport(endpoint, {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok || !response.body) throw new Error('Missing verifier keys');
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 16384) throw new Error('Oversized verifier response');
    chunks.push(chunk);
  }
  const { keys } = JSON.parse(Buffer.concat(chunks).toString()) as {
    keys: { keyId: number; pem: string }[];
  };
  if (!Array.isArray(keys) || !keys.length || keys.length > 16)
    throw new Error('Invalid verifier keys');
  const result = new Map<string, KeyObject>();
  for (const { keyId, pem } of keys) {
    const key = createPublicKey(pem);
    if (
      !Number.isSafeInteger(keyId) ||
      result.has(String(keyId)) ||
      key.asymmetricKeyType !== 'ec' ||
      key.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
    )
      throw new Error('Invalid verifier key');
    result.set(String(keyId), key);
  }
  return result;
}

// Share one refresh across requests, including unknown key IDs. No timer
// keeps the server awake and an outage never extends an expired key.
export function verifier(config: Config, transport: typeof fetch = fetch) {
  let keys = new Map<string, KeyObject>();
  let expires = 0,
    retry = 0;
  let refreshing: Promise<void> | undefined;
  async function lookup(id: string, now: number) {
    if (now < expires && keys.has(id)) return keys.get(id);
    if (!refreshing && now >= retry) {
      retry = now + 60_000;
      refreshing = download(transport)
        .then((result) => {
          keys = result;
          expires = now + 6 * 3600_000;
        })
        .finally(() => {
          refreshing = undefined;
        });
    }
    await refreshing;
    if (now >= expires) throw new Error('Verifier unavailable');
    return keys.get(id);
  }

  return async (query: string, now: number) => {
    if (query.length > 2048) return;
    // Google signs the exact query bytes preceding the final two fields.
    const trailer = /&signature=([\w-]{88,100}(?:=|%3[Dd]){0,2})&key_id=(\d{1,10})$/.exec(query);
    if (!trailer) return;
    const signed = query.slice(0, trailer.index);
    const event = parse(config, new URLSearchParams(signed), now);
    if (!event) return;
    const key = await lookup(trailer[2], now);
    const signature = Buffer.from(decodeURIComponent(trailer[1]), 'base64url');
    if (!key || !verify('sha256', Buffer.from(signed), key, signature)) return;
    return event;
  };
}

function parse(config: Config, fields: URLSearchParams, now: number) {
  const unit = fields.get('ad_unit');
  const claim = fields.get('custom_data');
  // AdMob requires a signed URL check before a unit can save its SSV
  // settings. The reserved test string never identifies a claim or player.
  if (!claim || fields.has('user_id') || fields.getAll('custom_data').length !== 1) return;
  if (claim === 'fimb-verify') return 'verified' as const;
  const transaction = fields.get('transaction_id');
  const time = fields.get('timestamp') ?? '';
  if (
    fields.size !== 7 ||
    !unit ||
    !transaction ||
    !/^[0-9a-f]{16,128}$/i.test(transaction) ||
    !/^\d{1,20}$/.test(fields.get('ad_network') ?? '') ||
    fields.get('reward_amount') !== '2' ||
    fields.get('reward_item') !== 'coins' ||
    !/^\d{13}(?:\d{3})?$/.test(time)
  )
    return;
  // The guide specifies milliseconds but also shows a microsecond example.
  const binding = open(config, unit, claim, Number(time.slice(0, 13)), now);
  if (binding) return { ...binding, transaction: transaction.toLowerCase() };
}
