import type { PushConfig, PushSettings } from './devices.ts';
import type { Candidate } from './worker.ts';

export type Transport = (url: string, init: RequestInit) => Promise<Response>;
type Outcome = 'accepted' | 'failed' | 'limited' | 'unregistered' | 'unknown';
const turnAlert = { title: 'You’re up!', body: 'A blank needs your answer or your verdict.' };
const recap = {
  title: 'Fill in my Blank',
  body: 'New game activity. Your questionable judgment is requested.',
};
const activity = { screen: 'activity' };

export function provider(
  config: PushConfig,
  settings: PushSettings,
  transport: Transport,
  androidOnly = false,
) {
  const apple = settings.APNS_PROVIDER_TOKEN;
  const google = settings.FCM_ACCESS_TOKEN;
  if (
    (!androidOnly && (!apple || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(apple))) ||
    !google ||
    !/^[A-Za-z0-9_.~+/=-]{16,4096}$/.test(google) ||
    google === apple
  )
    throw new Error('Missing direct push credentials');
  let blocked = false;
  function check() {
    if (blocked) throw new Error('Provider rejected push credentials');
  }
  async function send(
    platform: 'ios' | 'android',
    token: string,
    now: number,
    channel: Candidate['channel'],
  ): Promise<Outcome> {
    check();
    const ios = platform === 'ios';
    if (ios && androidOnly) throw new Error('Android delivery only');
    const apns =
      config.mode === 'direct-production' ? 'api.push.apple.com' : 'api.sandbox.push.apple.com';
    const url = ios
      ? 'https://' + apns + '/3/device/' + token
      : 'https://fcm.googleapis.com/v1/projects/' + config.firebase + '/messages:send';
    // Both native serializers unpack "body" into content.data. Keep the visible
    // text separate, so taps have exactly one allowed destination.
    const turn = channel === 'turn';
    const alert = turn ? turnAlert : recap;
    const payload = ios
      ? { aps: turn ? { alert, sound: 'default' } : { alert }, body: activity }
      : {
          message: {
            token,
            notification: alert,
            data: { body: JSON.stringify(activity) },
            android: turn
              ? {
                  ttl: '900s',
                  priority: 'high',
                  notification: { channel_id: 'turns', sound: 'default' },
                }
              : { ttl: '900s', notification: { channel_id: 'activity' } },
          },
        };
    const headers: Record<string, string> = {
      authorization: 'Bearer ' + (ios ? apple : google),
      'content-type': 'application/json',
    };
    if (ios) {
      headers['apns-topic'] = config.appId;
      headers['apns-push-type'] = 'alert';
      headers['apns-expiration'] = String(Math.floor(now / 1000) + 900);
    }
    const response = await transport(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers,
      body: JSON.stringify(payload),
    });
    if (response.status === 429) return 'limited';
    if (response.status === 401 || response.status === 403) blocked = true;
    if (response.status === 200 && ios) return 'accepted';
    const result = (await response.json().catch(() => null)) as {
      name?: unknown;
      reason?: unknown;
      error?: { details?: unknown };
    } | null;
    if (
      response.status === 200 &&
      typeof result?.name === 'string' &&
      result.name.startsWith('projects/' + config.firebase + '/messages/') &&
      !result.name.endsWith('/')
    )
      return 'accepted';
    if (ios && response.status === 410 && result?.reason === 'Unregistered') return 'unregistered';
    const details = result?.error?.details;
    if (
      !ios &&
      response.status === 404 &&
      Array.isArray(details) &&
      details.some(
        (d) =>
          d?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' &&
          d.errorCode === 'UNREGISTERED',
      )
    )
      return 'unregistered';
    return response.status >= 400 && response.status < 500 ? 'failed' : 'unknown';
  }
  return Object.assign(send, { check });
}
