import { Image } from 'react-native';

export function Crown({ width = 118 }: { width?: number }) {
  return (
    <Image
      aria-hidden
      accessibilityIgnoresInvertColors
      source={require('../assets/crown.png')}
      style={{ width, height: width * 0.95 }}
    />
  );
}

// Raster exports of the original drawings in docs/design at twice the SVG viewBox.
export function CardFace({ laughing, width = 68 }: { laughing: boolean; width?: number }) {
  return (
    <Image
      aria-hidden
      accessibilityIgnoresInvertColors
      source={laughing ? require('../assets/giggle.png') : require('../assets/peek.png')}
      style={{ width, height: width * 0.725 }}
    />
  );
}
