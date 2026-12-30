import type { AdEventType, RewardedAd, RewardedAdEventType } from 'react-native-google-mobile-ads';

type Events = Pick<typeof AdEventType, 'ERROR' | 'CLOSED'> & typeof RewardedAdEventType;

export async function present(
  ad: Pick<RewardedAd, 'addAdEventListener' | 'load' | 'show' | 'destroy'>,
  event: Events,
  signal: AbortSignal,
  current: () => boolean,
) {
  let cancel: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<boolean>((resolve, reject) => {
      let earned = false;
      let showing = false;
      const fail = () => reject(new Error());
      cancel = fail;
      signal.addEventListener('abort', cancel);
      timeout = setTimeout(cancel, 30000);
      ad.addAdEventListener(event.ERROR, cancel);
      ad.addAdEventListener(event.EARNED_REWARD, () => {
        earned = true;
      });
      ad.addAdEventListener(event.CLOSED, () => resolve(earned));
      ad.addAdEventListener(event.LOADED, async () => {
        if (showing) return;
        if (!current()) return fail();
        showing = true;
        clearTimeout(timeout);
        try {
          await ad.show();
        } catch {
          fail();
        }
      });
      if (current()) ad.load();
      else fail();
    });
  } finally {
    clearTimeout(timeout);
    if (cancel) signal.removeEventListener('abort', cancel);
    ad.destroy();
  }
}
