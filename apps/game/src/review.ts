// Demo sessions live only in this process. Never save them alongside a real account.
export const demoToken = (token?: string) => !!token?.startsWith('demo.');
let player: string | undefined;
let solo: string | undefined;
export const demoPlayer = () => player;
export const demoGuest = (practice: boolean) => (practice ? solo : player);
export function saveDemo(token: string | null, practice: boolean) {
  if (token && !demoToken(token)) throw new Error('Invalid demo session.');
  if (practice) solo = token ?? undefined;
  else {
    player = token ?? undefined;
    solo = undefined;
  }
}
export function demoRoute(path: string, token?: string) {
  if (!demoToken(token)) {
    if (player || (path.startsWith('review/') && (token || path !== 'review/start')))
      throw new Error('Exit the demo to use your own profile.');
    return { path, token };
  }
  if (!/^[\w-]+(?:\/[\w-]+)*(?:\?[^#]*)?$/.test(path)) throw new Error('Invalid demo request.');
  return { path: 'review/' + path, token: token?.slice(5) };
}
