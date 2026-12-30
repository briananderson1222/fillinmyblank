const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function inviteCode(input: string, origin: string) {
  const prefix = [`${origin}/join#join=`, `${origin}/#join=`, 'fillinmyblank://join#'].find((p) =>
    input.startsWith(p),
  );
  const code = prefix ? input.slice(prefix.length) : input;
  return code.length === 36 && uuid.test(code) ? code.toLowerCase() : undefined;
}

export function inviteLink(code: string, origin: string) {
  // A private API or browser origin may identify the operator's network.
  if (origin !== 'https://fillinmyblank.com' || !uuid.test(code) || code.length !== 36) return;
  return `https://fillinmyblank.com/join#join=${code}`;
}
