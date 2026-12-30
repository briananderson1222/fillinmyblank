import type { Challenge, IdentityFinish, IdentityStart } from '@fimb/contracts';
import { prepareSession } from './web-session';
import { redirect } from './redirect';
import { handoff } from './flow';

// Open in the click handler, before the first await. Keep the proof in the
// initiating tab. A provider may isolate the popup with COOP.
export async function authorize(
  start: () => Promise<Challenge>,
  signal: AbortSignal,
  context: { intent: IdentityStart['intent']; name?: string },
): Promise<IdentityFinish> {
  const popup =
    typeof BroadcastChannel === 'function' &&
    window.open('about:blank', '_blank', 'popup,width=500,height=700');
  if (!popup) {
    await prepareSession();
    return redirect(await start(), context, signal);
  }
  try {
    popup.opener = null;
    popup.sessionStorage.clear();
    await prepareSession();
    const flow = await start();
    if (!flow.url || signal.aborted) throw new Error('Sign-in canceled.');
    const channel = new BroadcastChannel(`fimb-login-${flow.state}`);
    try {
      const fragment = await new Promise<string>((resolve, reject) => {
        const cancel = () => reject(new Error('Sign-in canceled or expired.'));
        signal.addEventListener('abort', cancel, { once: true });
        channel.onmessage = (event) => {
          if (typeof event.data === 'string') resolve(event.data);
        };
        popup.location.replace(flow.url ?? '');
      });
      return handoff(flow, fragment);
    } finally {
      channel.close();
    }
  } finally {
    if (!popup.closed) popup.close();
  }
}
