// A single non-exportable key per browser origin, with no player information.
// Ciphertext stays in sessionStorage so each tab still owns its own session.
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
export async function restoreSession(slot: string) {
  const saved = sessionStorage.getItem(slot);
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
    if (sessionStorage.getItem(slot) === saved) sessionStorage.removeItem(slot);
    throw new Error('This browser session ended. Sign in again.');
  }
}
