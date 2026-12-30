import type { Challenge, IdentityFinish } from '@fimb/contracts';
import { signInAsync } from 'expo-apple-authentication';
import { openAuthSessionAsync } from 'expo-web-browser';
import { handoff } from './flow';

const redirect = 'fillinmyblank://identity';

export async function authorize(
  start: () => Promise<Challenge>,
  signal: AbortSignal,
): Promise<IdentityFinish> {
  const flow = await start();
  try {
    if (signal.aborted) throw new Error();
    if (!flow.url) {
      const { state, authorizationCode } = await signInAsync({
        nonce: flow.nonce,
        state: flow.state,
        requestedScopes: [],
      });
      if (state !== flow.state || !authorizationCode) throw new Error();
      return { state, verifier: flow.verifier, code: authorizationCode };
    }
    const result = await openAuthSessionAsync(flow.url, redirect);
    if (result.type !== 'success' || !result.url.startsWith(`${redirect}#`)) throw new Error();
    return handoff(flow, result.url.slice(redirect.length + 1));
  } catch {
    throw new Error('Sign-in canceled or unavailable. Try again.');
  }
}
