import { Friends } from '../social/Friends';
import type { ComponentType } from 'react';
import type { HomeFeed } from '@fimb/contracts';

// Register adapters here as their API and UI ship together. Nothing private goes
// into a route, a URL or persisted navigation state.
export interface HomeFeatureProps {
  feed: HomeFeed;
  token: string;
  reduce: boolean;
  refresh: () => Promise<void>;
  back: () => void;
  openGame: (circleId: string, seatId?: string) => void;
}

export type Feature =
  'social' | 'daily' | 'rewards' | 'highlights' | 'shop' | 'matching' | 'activity';

export const features: Partial<
  Record<
    Feature,
    {
      title: string;
      Screen: ComponentType<HomeFeatureProps>;
    }
  >
> = { social: { title: 'Friends & requests', Screen: Friends } };
