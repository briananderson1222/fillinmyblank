import { Image, Platform, Pressable, type ImageSourcePropType } from 'react-native';

export type Action = { act: () => void; disabled: boolean };

function ProviderButton({
  act,
  disabled,
  label,
  source,
}: Action & { label: string; source: ImageSourcePropType }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed || disabled ? 0.6 : 1,
      })}
    >
      {/* Apple specifies 44 pt for logo-only PNGs. Keep equal artwork and larger touch areas. */}
      <Image
        accessible={false}
        aria-hidden
        resizeMode="contain"
        source={source}
        style={{ width: 44, height: 44 }}
      />
    </Pressable>
  );
}

export function AppleIcon(props: Action) {
  return (
    <ProviderButton
      {...props}
      label="Sign in with Apple"
      source={require('../../assets/apple-signin.png')}
    />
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
