// Expo exports the WAVs as same-origin asset URLs. Leave the native media stack out of web.
export function prepare() {
  return undefined;
}

export function effect(source: string, stop: () => void) {
  const element = new Audio(source);
  element.onended = element.onerror = stop;
  return {
    play() {
      void element.play().catch(stop);
    },
    release() {
      element.onended = element.onerror = null;
      element.pause();
      element.removeAttribute('src');
      element.load();
    },
  };
}
