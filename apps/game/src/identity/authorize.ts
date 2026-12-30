import type { Challenge, IdentityFinish } from '@fimb/contracts';
import { prepareSession } from './web-session';
import { handoff } from './flow';

// Open in the click handler, before the first await. Keep the proof in the
// initiating tab. A provider may isolate the popup with COOP.
export async function authorize(
  start: () => Promise<Challenge>,
  signal: AbortSignal,
): Promise<IdentityFinish> {
  const popup = window.open('about:blank', '_blank', 'popup,width=500,height=700');
  if (!popup) throw new Error('Allow pop-ups for this site and try signing in again.');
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
