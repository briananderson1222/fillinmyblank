import { Daily, Shop, Activity, History, Awards, Matches } from './pilot';
import { Friends } from '../social/Friends';
import type { ComponentType } from 'react';
import type { HomeFeed } from '@fimb/contracts';

// Register adapters here as their API and UI ship together. Nothing private goes
// into a route, a URL or persisted navigation state.
export interface HomeFeatureProps {
  feed: HomeFeed;
  consumeInstant?: () => boolean;
  onRecap?: (ready: boolean) => void;
  onWallet?: import('../shop').ReportWallet;
  equipDisabled?: boolean;
  portrait?: { id: import('./avatar').AvatarId; photo?: string };
  visit?: (target: 'daily' | 'rewards' | 'shop' | 'social', group?: string) => void;
  initialCircle?: string;
  token: string;
  reduce: boolean;
  refresh: () => Promise<void>;
  back: () => void;
  openGame: (circleId: string, seatId?: string) => void;
}

export type Feature = Exclude<import('./routes').Destination, 'home' | 'profile' | 'turn'>;

export const features: Partial<
  Record<
    Feature,
    {
      title: string;
      Screen: ComponentType<HomeFeatureProps>;
    }
  >
> = {
  social: { title: 'Friends & requests', Screen: Friends },
  highlights: { title: 'Winning moments', Screen: History },
  daily: { title: 'Daily Blank', Screen: Daily },
  rewards: { title: 'Rewards & standings', Screen: Awards },
  shop: { title: 'Shop', Screen: Shop },
  activity: { title: 'Activity & reminders', Screen: Activity },
  matching: { title: 'Quick play & parties', Screen: Matches },
};
