import type { HomeFeed } from '@fimb/contracts';

export const sets = [
  ['Snow glow', 'eclipse', 'owl'],
  ['First bloom', 'ripple', 'avatar-sprout'],
  ['Sugar rush', 'sundae', 'sunny'],
  ['Night shift', 'eclipse', 'avatar-miso'],
] as const;

// Gift confetti is private, never changes inventory or depends on a payment.
export function giftMark(day: string) {
  return ['✸', '♦', '✪', '☀', '☘', '♫', '☾'][new Date(day).getUTCDay()];
}
export function winBurst(
  frame: HomeFeed['profile']['frame'],
  owned: string[] = [],
  burstDay?: string,
  now = Date.now(),
) {
  const marks = ['❄', '✿', '♥', '✦'];
  const pieces = sets.flatMap(([, back, piece], i) =>
    back === frame && owned.includes(piece) ? [marks[i]] : [],
  );
  if (burstDay && burstDay === new Date(now).toISOString().slice(0, 10)) {
    const mark = giftMark(burstDay);
    if (!pieces.includes(mark)) pieces.push(mark);
  }
  return pieces.length ? pieces : undefined;
}
