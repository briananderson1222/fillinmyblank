import { Image } from 'react-native';

export function Crown() {
  return (
    <Image
      accessibilityIgnoresInvertColors
      source={require('../assets/crown.png')}
      style={{ width: 118, height: 112 }}
    />
  );
}
