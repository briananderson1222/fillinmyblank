const publicGame = 'https://fillinmyblank.com';
// Native pilot builds serve the game and API on one origin. A release build
// uses separate hosts. Never put capabilities in paths, queries or telemetry.
export function gameOrigin(api?: string) {
  if (!api || api === 'https://api.fillinmyblank.com') return publicGame;
  return new URL(api).origin;
}
