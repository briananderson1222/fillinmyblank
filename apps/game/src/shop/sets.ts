import type { HomeFeed } from '@fimb/contracts';

export const sets = [
  ['Snow glow', 'eclipse', 'owl'],
  ['First bloom', 'ripple', 'avatar-sprout'],
  ['Sugar rush', 'sundae', 'sunny'],
  ['Night shift', 'eclipse', 'avatar-miso'],
] as const;

export function winBurst(frame: HomeFeed['profile']['frame'], owned: string[] = []) {
  const marks = ['❄', '✿', '♥', '✦'];
  const pieces = sets.flatMap(([, back, piece], i) =>
    back === frame && owned.includes(piece) ? [marks[i]] : [],
  );
  return pieces.length ? pieces : undefined;
}
