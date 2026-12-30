import type { Random } from './index.ts';

// Partial Fisher-Yates. Keep only displaced indices, even for a full eight-player table.
export function draw<T>(pool: readonly T[], count: number, random: Random, exclude?: T) {
  const result: T[] = [];
  const moved = new Map<number, number>();
  for (let i = 0; i < pool.length && result.length < count; i++) {
    const j = pool.length - 1 - random.index(pool.length - i);
    const item = pool[moved.get(j) ?? j];
    moved.set(j, moved.get(i) ?? i);
    if (item !== exclude) result.push(item);
  }
  return result;
}
