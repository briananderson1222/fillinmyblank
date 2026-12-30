import { Component, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { report } from './diagnostics';
import { Button, s } from './home/play';

export class CrashBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    report('render');
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={[s.screen, { justifyContent: 'center', padding: 24, gap: 16 }]}>
        <Text accessibilityRole="alert" style={s.light}>
          Something tripped up this screen. Reopen your games to check your last turn before sending
          anything again.
        </Text>
        <Button title="Reopen my games" act={() => this.setState({ failed: false })} />
      </View>
    );
  }
}
