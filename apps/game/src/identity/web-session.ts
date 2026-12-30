// A single non-exportable key per browser origin, with no player information.
// Only connected players persist across tabs. Redirect state stays in the initiating tab.
// Like all browser storage this needs a trusted, script-restricted origin.
let key: Promise<CryptoKey> | undefined;
async function browserKey() {
  const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  return new Promise<CryptoKey>((resolve, reject) => {
    const request = indexedDB.open('fimb.signin', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('keys', 'readwrite');
      const store = tx.objectStore('keys');
      const existing = store.get('session');
      existing.onsuccess = () => {
        if (!existing.result) store.add(candidate, 'session');
      };
      tx.oncomplete = () => resolve(existing.result ?? candidate);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

export async function prepareSession() {
  try {
    key ??= browserKey();
    return await key;
  } catch {
    key = undefined;
    throw new Error(
      'Enable browser storage (cookies/IndexedDB) so we can keep your sign-in secure.',
    );
  }
}

export async function protect(token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await prepareSession(),
    new TextEncoder().encode(token),
  );
  return `sealed.${btoa(String.fromCharCode(...iv, ...new Uint8Array(sealed)))}`;
}
export async function restoreSession(slot: string, storage = sessionStorage) {
  const saved = storage.getItem(slot);
  if (!saved?.startsWith('sealed.')) return saved;
  const key = await prepareSession();
  try {
    const bytes = Uint8Array.from(atob(saved.slice(7)), (letter) => letter.charCodeAt(0));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12) },
      key,
      bytes.slice(12),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    if (storage.getItem(slot) === saved) storage.removeItem(slot);
    throw new Error('This browser session ended. Sign in again.');
  }
}

export const linkedSlot = 'fimb.linked.v1';

export async function readPlayer(slot: string) {
  const guest = await restoreSession(slot);
  if (guest) return guest;
  const saved = localStorage.getItem(linkedSlot);
  if (!saved) return null;
  // A persistent entry must be sealed and contain a linked session.
  const token = saved.startsWith('sealed.') ? await restoreSession(linkedSlot, localStorage) : null;
  if (token?.startsWith('id1.')) return token;
  if (localStorage.getItem(linkedSlot) === saved) localStorage.removeItem(linkedSlot);
  return null;
}

export async function savePlayer(slot: string, token: string | null, previous?: string) {
  if (token?.startsWith('id1.')) {
    const sealed = await protect(token);
    localStorage.setItem(linkedSlot, sealed);
    sessionStorage.removeItem(slot);
    return;
  }
  // A guest in another tab or a late 401 must never forget a newer sign-in.
  if (previous?.startsWith('id1.')) {
    const saved = localStorage.getItem(linkedSlot);
    if (
      saved &&
      (await restoreSession(linkedSlot, localStorage)) === previous &&
      localStorage.getItem(linkedSlot) === saved
    )
      localStorage.removeItem(linkedSlot);
  }
  if (token) sessionStorage.setItem(slot, token);
  else sessionStorage.removeItem(slot);
}
