import { ProviderButton, type Action } from './ProviderButton';

export function Apple(props: Action) {
  return (
    <ProviderButton
      {...props}
      label="Sign in with Apple"
      source={require('../../assets/apple-signin.png')}
    />
  );
}
