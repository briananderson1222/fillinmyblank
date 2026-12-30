import { Stack } from 'expo-router';
import { useFonts, AlfaSlabOne_400Regular } from '@expo-google-fonts/alfa-slab-one';
export default function Layout() {
  const [ready, error] = useFonts({ Slab: AlfaSlabOne_400Regular });
  if (!ready && !error) return null;
  return <Stack screenOptions={{ headerShown: false }} />;
}
