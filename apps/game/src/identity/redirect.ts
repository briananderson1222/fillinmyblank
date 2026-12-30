import type { Challenge, IdentityFinish, IdentityStart } from '@fimb/contracts';
import { destination, paths, type Destination } from '../home/routes';
import type { AdminChallenge } from './use-admin';
import { handoff } from './flow';
import { protect, restoreSession } from './web-session';

export type Context = {
  intent: IdentityStart['intent'];
  createIfMissing?: true;
  invite?: string;
  admin?: AdminChallenge;
};
type Saved = Context &
  Pick<Challenge, 'state' | 'verifier'> & { expires: number; page?: Destination };
const pending = 'fimb.redirect.v1';
const returned = 'fimb.return.v1';

// A browser that blocks popups can still use the full-page provider flow.
// The verifier, intent and pending invite or admin challenge stay sealed in this tab.
export async function redirect(
  flow: Challenge,
  context: Context,
  signal: AbortSignal,
): Promise<never> {
  const saved: Saved = {
    ...context,
    page: destination(location.pathname),
    state: flow.state,
    verifier: flow.verifier,
    expires: Date.now() + 300000,
  };
  const encrypted = await protect(JSON.stringify(saved));
  if (!flow.url || signal.aborted) throw new Error('Sign-in canceled.');
  sessionStorage.removeItem(returned);
  sessionStorage.setItem(pending, encrypted);
  sessionStorage.setItem('fimb.redirect.state', flow.state);
  if (new URLSearchParams(location.search).get('delete') === '1')
    sessionStorage.setItem('fimb.redirect.delete', '1');
  else sessionStorage.removeItem('fimb.redirect.delete');
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Sign-in canceled or expired.')), {
      once: true,
    });
    location.replace(flow.url ?? '');
  });
}

export async function resumeRedirect(
  onInvite: (code: string) => void,
  onAdmin: (challenge: AdminChallenge) => void,
): Promise<IdentityFinish | undefined> {
  const result = sessionStorage.getItem(returned);
  sessionStorage.removeItem(returned);
  sessionStorage.removeItem('fimb.redirect.state');
  sessionStorage.removeItem('fimb.redirect.delete');
  if (!result || !sessionStorage.getItem(pending)?.startsWith('sealed.')) {
    sessionStorage.removeItem(pending);
    return;
  }
  try {
    const saved: Saved = JSON.parse((await restoreSession(pending)) ?? 'null');
    if (!saved || saved.expires <= Date.now()) throw new Error('Sign-in expired. Try again.');
    if (saved.page && Object.hasOwn(paths, saved.page) && saved.page !== 'home' && !location.search)
      history.replaceState(null, '', paths[saved.page]);
    if (saved.admin && (saved.intent === 'signIn' || saved.intent === 'link')) onAdmin(saved.admin);
    if (saved.invite && saved.createIfMissing) onInvite(saved.invite);
    return {
      ...handoff(saved, result),
      createIfMissing: saved.createIfMissing,
      confirm: saved.intent === 'erase' ? 'DELETE' : undefined,
    };
  } finally {
    sessionStorage.removeItem(pending);
  }
}
