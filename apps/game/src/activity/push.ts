// Metro selects push.native.ts for iOS and Android. Web never loads the SDK.
import type { ActivityFeed } from '@fimb/contracts';

type Offer = NonNullable<ActivityFeed['push']>;
export const supportsPush = (_offer: Offer) => false;
export const enablePush = async (
  _offer: Offer,
  _token: string,
  _revision: number,
  _current: () => boolean,
) => false;
export async function forgetPush() {}
export function useActivityPush(_token: string | undefined, _onOpenActivity: () => void) {}
