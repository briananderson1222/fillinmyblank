const publicGame = 'https://fillinmyblank.com';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

// Native pilot builds serve the game and API on one origin. A release build
// uses separate hosts. Never put capabilities in paths, queries or telemetry.
export function gameOrigin(api?: string) {
  if (!api || api === 'https://api.fillinmyblank.com') return publicGame;
  return new URL(api).origin;
}

export function inviteCode(input: string, origin: string) {
  const prefix = [`${origin}/#join=`, 'fillinmyblank://join#'].find((p) => input.startsWith(p));
  const code = prefix ? input.slice(prefix.length) : input;
  return code.length === 36 && uuid.test(code) ? code.toLowerCase() : undefined;
}

export function inviteLink(code: string, origin: string) {
  if (!origin.startsWith('https://') || !uuid.test(code) || code.length !== 36) return;
  return `${origin}/#join=${code}`;
}
