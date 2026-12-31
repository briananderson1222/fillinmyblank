// This public ID must belong to the game-only stream. Ordinary builds leave it unset.
const stream = process.env.EXPO_PUBLIC_GAME_GA4;
export const available =
  location.origin === 'https://game.fillinmyblank.com' &&
  window.top === window &&
  !!stream &&
  /^G-[A-Z0-9]{10}$/.test(stream);
const key = 'fimb.usage.v1';
const lifetime = 30 * 86400000;
// Snapshot this before navigation can remove a private challenge or invite.
const cleanLaunch = location.href === 'https://game.fillinmyblank.com/';
const listeners = new Set<() => void>();
let frame: HTMLIFrameElement | undefined;
let client = '';
let expiry: ReturnType<typeof setTimeout> | undefined;

function saved() {
  try {
    const entry = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      entry?.stream === stream &&
      typeof entry?.client === 'string' &&
      /^[a-f0-9]{32}$/.test(entry.client) &&
      Number.isSafeInteger(entry.until) &&
      entry.until > Date.now() &&
      entry.until <= Date.now() + lifetime
    ) {
      clearTimeout(expiry);
      // Thirty days exceeds the largest browser timeout. Recheck in bounded steps.
      expiry = setTimeout(() => update(saved()), Math.min(2_000_000_000, entry.until - Date.now()));
      return entry.client as string;
    }
    if (entry) localStorage.removeItem(key);
  } catch {
    // A blocked or invalid preference cannot authorize collection.
  }
  return '';
}

function update(value: string) {
  if (client === value) return;
  if (!value) clearTimeout(expiry);
  frame?.remove();
  frame = undefined;
  client = value;
  for (const notify of listeners) notify();
  if (!client || !cleanLaunch || location.href !== 'https://game.fillinmyblank.com/') return;
  const child = document.createElement('iframe');
  child.hidden = true;
  child.title = 'Optional web analytics';
  child.sandbox.add('allow-scripts');
  child.referrerPolicy = 'no-referrer';
  child.src = '/usage.html';
  child.addEventListener(
    'load',
    () => {
      if (frame !== child || saved() !== value) return;
      // Sandboxed frames have an opaque origin. Send only these two validated fields.
      child.contentWindow?.postMessage({ stream, client: value }, '*');
    },
    { once: true },
  );
  frame = child;
  document.body.appendChild(child);
}

export const enabled = () => !!client;
export function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}
export function toggleUsage() {
  if (!available) return;
  const off = enabled();
  if (off) update('');
  try {
    if (off) localStorage.removeItem(key);
    else {
      const entry = {
        stream,
        client: crypto.randomUUID().replaceAll('-', ''),
        until: Date.now() + lifetime,
      };
      localStorage.setItem(key, JSON.stringify(entry));
      update(saved());
    }
  } catch {
    window.alert(
      off
        ? 'Off for this visit. Clear site data to remove the saved choice.'
        : 'Web analytics stayed off. This browser could not save your choice.',
    );
  }
}

if (available) {
  const refresh = () => update(saved());
  window.addEventListener('storage', (event) => {
    if (!event.key || event.key === key) refresh();
  });
  window.addEventListener('pageshow', refresh);
  window.addEventListener('pagehide', () => update(''));
  refresh();
}
