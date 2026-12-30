import { Image, Platform, Pressable, type ImageSourcePropType } from 'react-native';

export type Action = { act: () => void; disabled: boolean };

// Keep the complete provider artwork at its published aspect ratio, including clear space.
export const providerWidth = Platform.OS === 'ios' ? 48 * (188 / 44) : 216;
export function ProviderButton({
  act,
  disabled,
  label,
  source,
}: Action & { label: string; source: ImageSourcePropType }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => ({
        alignSelf: 'center',
        width: providerWidth,
        maxWidth: '100%',
        height: 48,
        opacity: pressed || disabled ? 0.6 : 1,
      })}
    >
      <Image
        accessible={false}
        aria-hidden
        resizeMode="contain"
        source={source}
        style={{ width: '100%', height: '100%' }}
      />
    </Pressable>
  );
}

export function Google(props: Action) {
  return (
    <ProviderButton
      {...props}
      label="Sign in with Google"
      source={
        Platform.OS === 'ios'
          ? require('../../assets/google-ios.png')
          : require('../../assets/google-signin.png')
      }
    />
  );
}
