import type { ReviewerLogin } from '@fimb/contracts';

export function reviewUsername(platform: string): ReviewerLogin['username'] | undefined {
  return platform === 'ios' ? 'apple-review' : platform === 'android' ? 'play-review' : undefined;
}
export function reviewPassword(value: string) {
  const password = value.trim();
  return /^[A-Za-z0-9_-]{32}$/.test(password) ? password : undefined;
}

// Review sessions live only in this process. Never save them alongside a personal account.
export const demoToken = (token?: string) => !!token?.startsWith('demo.');
let player: string | undefined;
let solo: string | undefined;
export const demoPlayer = () => player;
export const demoGuest = (practice: boolean) => (practice ? solo : player);
export function saveDemo(token: string | null, practice: boolean) {
  if (token && !demoToken(token)) throw new Error('Invalid review session.');
  if (practice) solo = token ?? undefined;
  else {
    player = token ?? undefined;
    solo = undefined;
  }
}
export function demoRoute(path: string, token?: string) {
  if (!demoToken(token)) {
    if (
      player ||
      path === 'account' ||
      path === 'exit' ||
      (path.startsWith('review/') && (token || path !== 'review/start'))
    )
      throw new Error('Sign out of Store review to use your own profile.');
    return { path, token };
  }
  if (!/^[\w-]+(?:\/[\w-]+)*(?:\?[^#]*)?$/.test(path)) throw new Error('Invalid review request.');
  return { path: `review/${path}`, token: token?.slice(5) };
}
