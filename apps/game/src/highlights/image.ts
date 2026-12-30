import type { ShareCard } from '@fimb/contracts';
import type { Ref } from 'react';

export const privateLine = 'This punchline stays in the group.';
export const caption = (card: ShareCard) =>
  card.redacted ? privateLine : card.prompt.replace('____', () => card.card);
export type ExportImage = { share: () => Promise<void>; download?: () => void };
export type ImageProps = { card: ShareCard; ref: Ref<ExportImage>; onReady: () => void };
