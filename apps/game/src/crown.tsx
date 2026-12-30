import { Image } from 'react-native';

export function Crown({ width = 118 }: { width?: number }) {
  return (
    <Image
      accessibilityIgnoresInvertColors
      source={require('../assets/crown.png')}
      style={{ width, height: width * 0.95 }}
    />
  );
}
