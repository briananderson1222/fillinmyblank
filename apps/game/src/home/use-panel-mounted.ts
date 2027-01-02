import { useLayoutEffect, useRef } from 'react';

// A return to the same screen starts a new visit. Retire the old one during
// unmount so a late response cannot start more work for it before effect cleanup.
export function usePanelMounted() {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
