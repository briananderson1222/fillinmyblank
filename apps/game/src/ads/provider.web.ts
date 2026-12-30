import type { Build, Video } from './flow';

export const build: Build | undefined = undefined;
export async function load(): Promise<Video> {
  throw new Error('Unavailable');
}
export async function privacy() {
  return false;
}
