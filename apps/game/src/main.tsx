import { registerRootComponent } from 'expo';
import { FontDisplay } from 'expo-font';
import { useFonts, AlfaSlabOne_400Regular } from '@expo-google-fonts/alfa-slab-one';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CrashBoundary } from './CrashBoundary';
import { installDiagnostics } from './diagnostics';
import Game from '../app/index';

installDiagnostics();

function App() {
  const [ready, error] = useFonts({
    Slab:
      Platform.OS === 'web'
        ? { uri: AlfaSlabOne_400Regular, display: FontDisplay.SWAP }
        : AlfaSlabOne_400Regular,
  });
  if (Platform.OS !== 'web' && !ready && !error) return null;
  return (
    <SafeAreaProvider>
      <CrashBoundary>
        <Game />
      </CrashBoundary>
    </SafeAreaProvider>
  );
}

registerRootComponent(App);
