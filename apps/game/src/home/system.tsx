import { requireNativeView } from 'expo';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewProps,
  type LayoutRectangle,
} from 'react-native';
import { createContext, useState, type ReactNode } from 'react';
import { mint, paper, Preview } from '../card-motion';
import { Crown } from '../crown';

const TableUI =
  Platform.OS === 'ios'
    ? requireNativeView<
        ViewProps & {
          symbol?: string;
          color?: string;
          observeLayout?: boolean;
          onDivision?: (event: { nativeEvent: LayoutRectangle }) => void;
        }
      >('TableUI')
    : undefined;

export function SymbolIcon({
  name,
  color = mint,
  size = 21,
  children,
}: {
  name: string;
  color?: string;
  size?: number;
  children: ReactNode;
}) {
  return TableUI ? (
    <TableUI
      pointerEvents="none"
      aria-hidden
      symbol={name}
      color={color}
      style={{ width: size, height: size }}
    />
  ) : (
    children
  );
}

type Line = { prompt: string; card?: string };
export const FoldPreview = createContext<((line?: Line) => void) | undefined>(undefined);

// A partially folded window can have the same bounds as a flat one.
// Keep the active scroll view mounted on one uninterrupted surface.
export function useDivision(reduce: boolean) {
  const [division, setDivision] = useState<LayoutRectangle>();
  const [line, showLine] = useState<Line>();
  const vertical = !!division && division.height > division.width;
  const observer = TableUI ? (
    <TableUI
      observeLayout
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      aria-hidden
      onDivision={({ nativeEvent: { x, y, width, height } }) =>
        setDivision(width > 0 && height > 0 ? { x, y, width, height } : undefined)
      }
    />
  ) : null;
  const margin =
    division &&
    (vertical
      ? { marginLeft: division.x + division.width }
      : { marginTop: division.y + division.height });
  const companion = division && (
    <ScrollView
      contentContainerStyle={styles.center}
      style={[
        styles.companion,
        vertical ? { width: division.x, bottom: 0 } : { height: division.y, right: 0 },
      ]}
    >
      <Crown width={line ? 78 : 134} />
      {line ? (
        <View
          style={{
            backgroundColor: paper,
            borderRadius: 18,
            padding: 20,
            width: '90%',
            maxWidth: 450,
          }}
        >
          <Preview
            key={line.card ?? line.prompt}
            prompt={line.prompt}
            card={line.card}
            reduce={reduce}
          />
        </View>
      ) : (
        <Text numberOfLines={1} allowFontScaling={false} style={styles.brand}>
          FILL <Text style={{ color: mint, fontStyle: 'italic' }}>in my</Text> BLANK
        </Text>
      )}
    </ScrollView>
  );
  return { observer, companion, margin, showLine: division ? showLine : undefined };
}
const styles = StyleSheet.create({
  companion: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  center: {
    flexGrow: 1,
    paddingVertical: 16,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 16,
  },
  brand: { fontFamily: 'Slab', fontSize: 23, color: '#fff9ed' },
});
