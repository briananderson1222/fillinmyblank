import { useEffect, useEffectEvent } from 'react';
import { BackHandler, Platform } from 'react-native';

// Register only while a transient action is open, above the dashboard's route handler.
export function useDismissOnBack(open: boolean, dismiss: () => void) {
  const close = useEffectEvent(dismiss);
  useEffect(() => {
    if (!open || Platform.OS !== 'android') return;
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => handler.remove();
  }, [open]);
}
