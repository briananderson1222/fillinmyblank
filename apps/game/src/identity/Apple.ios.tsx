import { useState, useEffect } from 'react';
import { Text } from 'react-native';
import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
  isAvailableAsync,
} from 'expo-apple-authentication';
import { s } from '../home/play';

export function Apple({ act, disabled }: { act: () => void; disabled: boolean }) {
  const [available, setAvailable] = useState<boolean>();
  useEffect(() => {
    void isAvailableAsync().then(setAvailable, () => setAvailable(false));
  }, []);
  if (!available)
    return available === false ? (
      <Text style={s.light}>Apple sign-in is unavailable on this device.</Text>
    ) : null;
  return (
    <AppleAuthenticationButton
      buttonStyle={AppleAuthenticationButtonStyle.WHITE}
      buttonType={AppleAuthenticationButtonType.CONTINUE}
      cornerRadius={12}
      style={{ height: 52, opacity: disabled ? 0.55 : 1 }}
      accessibilityState={{ disabled }}
      onPress={() => {
        if (!disabled) act();
      }}
    />
  );
}
