import { type ComponentRef, useImperativeHandle, useRef } from 'react';
import { View, Image, Text, StyleSheet, Platform } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { palette } from './frames';
import { ink, paper, Preview } from '../card-motion';
import { privateLine, type ImageProps } from './image';

export function Poster({ tint, card, frame, ref, onReady }: ImageProps) {
  const { art, color, accent } = palette(frame, tint);
  const poster = useRef<ComponentRef<typeof View>>(null);
  useImperativeHandle(
    ref,
    () => ({
      async share() {
        if (!(await isAvailableAsync()) || !poster.current) throw new Error();
        // Capture only the opaque artwork. Never capture the screen, parent or controls.
        const png = await captureRef(poster, { format: 'png', result: 'base64' });
        if (!poster.current) return;
        const temporary = new Directory(Paths.cache, `poster-${Date.now()}`);
        temporary.create();
        try {
          const file = new File(temporary, 'fill-in-my-blank.png');
          file.create();
          file.write(png, { encoding: 'base64' });
          await shareAsync(file.uri, { mimeType: 'image/png', UTI: 'public.png' });
        } finally {
          // Android can return as soon as a destination is chosen, before it
          // has opened the URI. Give the recipient a short read window.
          function cleanup() {
            try {
              if (temporary.exists) temporary.delete();
            } catch {
              // Cache files can be reclaimed by the OS at any point.
            }
          }
          if (Platform.OS === 'android') setTimeout(cleanup, 60_000);
          else cleanup();
        }
      },
    }),
    [],
  );
  return (
    <View ref={poster} collapsable={false} style={[s.canvas, { backgroundColor: color }]}>
      {art ? (
        <Image
          onLoad={onReady}
          fadeDuration={0}
          source={art}
          style={{ width: '100%', height: undefined, aspectRatio: 2 }}
        />
      ) : (
        <>
          <Text style={s.brand}>FILL IN MY BLANK</Text>
          <View style={s.row}>
            <Text style={s.star}>✦</Text>
            <Image
              onLoad={onReady}
              fadeDuration={0}
              style={s.crown}
              source={require('../../assets/crown.png')}
            />
            <Text style={s.star}>✦</Text>
          </View>
        </>
      )}
      <View style={s.quote}>
        <Text style={[s.tag, { backgroundColor: accent }]}>★ WINNING MOMENT</Text>
        {card.redacted ? (
          <Text style={s.line}>{privateLine}</Text>
        ) : (
          <Preview reduce prompt={card.prompt} card={card.card} />
        )}
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  canvas: { paddingBottom: 16, gap: 8, alignItems: 'center' },
  brand: {
    marginTop: 16,
    marginHorizontal: 16,
    color: ink,
    fontFamily: 'Slab',
    fontSize: 17,
    textAlign: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  star: { color: ink, fontSize: 22 },
  crown: { width: 108, height: 103 },
  quote: {
    alignSelf: 'stretch',
    marginHorizontal: 16,
    padding: 14,
    borderWidth: 3,
    borderBottomWidth: 8,
    borderRadius: 18,
    borderColor: ink,
    backgroundColor: paper,
    gap: 10,
  },
  line: { color: ink, fontSize: 22, fontFamily: 'Slab' },
  tag: {
    fontWeight: '900',
    color: ink,
    fontSize: 12,
    alignSelf: 'flex-start',
    padding: 5,
    borderRadius: 6,
  },
});
