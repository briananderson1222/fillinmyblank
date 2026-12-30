import { useState, useEffect } from 'react';
import { Text } from 'react-native';
import { isAvailableAsync } from 'expo-apple-authentication';
import { AppleIcon, type Action } from './ProviderButton';
import { s } from '../home/play';

export function Apple(props: Action) {
  const [available, setAvailable] = useState<boolean>();
  useEffect(() => {
    void isAvailableAsync().then(setAvailable, () => setAvailable(false));
  }, []);
  if (!available)
    return available === false ? (
      <Text style={[s.light, { flexShrink: 1 }]}>Apple sign-in is unavailable on this device.</Text>
    ) : null;
  return <AppleIcon {...props} />;
}
