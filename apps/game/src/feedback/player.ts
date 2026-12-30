// Load the native module only after the player has enabled sound.
const audio = () => require('expo-audio') as typeof import('expo-audio');

let ready: Promise<void> | undefined;
export function prepare() {
  ready ??= audio()
    .setAudioModeAsync({
      playsInSilentMode: false,
      interruptionMode: 'mixWithOthers',
    })
    .catch((error) => {
      ready = undefined;
      throw error;
    });
  return ready;
}

export function effect(source: number, stop: () => void) {
  const player = audio().createAudioPlayer(source, { allowsExternalPlayback: false });
  player.addListener('playbackStatusUpdate', (status) => {
    if (status.didJustFinish || status.error) stop();
  });
  return player;
}
