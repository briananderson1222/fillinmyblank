import { registerRootComponent } from 'expo';
import { useFonts, AlfaSlabOne_400Regular } from '@expo-google-fonts/alfa-slab-one';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Game from '../app/index';

function App() {
  const [ready, error] = useFonts({ Slab: AlfaSlabOne_400Regular });
  if (!ready && !error) return null;
  return (
    <SafeAreaProvider>
      <Game />
    </SafeAreaProvider>
  );
}

registerRootComponent(App);
