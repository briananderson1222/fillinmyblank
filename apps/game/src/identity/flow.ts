import type { Challenge, IdentityFinish } from '@fimb/contracts';

export function handoff(
  flow: Pick<Challenge, 'state' | 'verifier'>,
  fragment: string,
): IdentityFinish {
  const [state, ticket, ...rest] = fragment.split('.');
  if (state !== flow.state || rest.length || !/^[\w-]{43}$/.test(ticket ?? ''))
    throw new Error('Sign-in canceled or expired. Try again.');
  return { state, ticket, verifier: flow.verifier };
}
