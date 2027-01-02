import { useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { gold, ink, mint, paper } from '../card-motion';
import { SymbolIcon } from './system';
import type { HomeFeed } from '@fimb/contracts';
import { Portrait, type AvatarId } from './avatar';
import { s } from './play';

const ios = Platform.OS === 'ios';

// RN Web publishes a fresh window object on every visual viewport resize.
// During pinch zoom, the layout and the wordmark size usually stay the same.
function subscribe(notify: () => void) {
  const subscription = Dimensions.addEventListener('change', notify);
  return () => subscription.remove();
}

function fitsColumns(width: number, fontScale: number) {
  return width >= 650 && fontScale <= 1.25;
}

function useWebLayout(divided: boolean) {
  const inset = useSafeAreaInsets();
  const getWide = () => {
    const { width, fontScale } = Dimensions.get('window');
    return !divided && fitsColumns(width - inset.left - inset.right, fontScale);
  };
  return { rail: false, wide: useSyncExternalStore(subscribe, getWide, getWide) };
}

// A folding phone can change windows, side insets and orientation in one session.
// Keep the same content mounted as the controls move to the trailing edge.
function useNativeLayout(divided: boolean) {
  const bounds = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const width = bounds.width - inset.left - inset.right;
  const height = bounds.height - inset.top - inset.bottom;
  const rail =
    !divided &&
    ios &&
    (width > height || inset.right >= 60) &&
    width >= 360 &&
    height >= 340 &&
    bounds.fontScale <= 1.2;
  return { rail, wide: !divided && fitsColumns(width - (rail ? 86 : 0), bounds.fontScale) };
}

export const useLayout = Platform.OS === 'web' ? useWebLayout : useNativeLayout;

function wordmarkSize(width: number, reserved: number) {
  return Math.min(23, Math.max(13, (width - reserved) / 10.5));
}

function useWebWordmarkSize(reserved?: number) {
  const getSize = () => reserved && wordmarkSize(Dimensions.get('window').width, reserved);
  return useSyncExternalStore(subscribe, getSize, getSize);
}

function useNativeWordmarkSize(reserved?: number) {
  const { width } = useWindowDimensions();
  return reserved && wordmarkSize(width, reserved);
}

const useWordmarkSize = Platform.OS === 'web' ? useWebWordmarkSize : useNativeWordmarkSize;

type Props = {
  player?: {
    profile: HomeFeed['profile'] & { avatar: AvatarId };
    photo?: string;
    open: () => void;
  };
  wallet?: { balance: number; open: () => void };
  photo?: string;
  profile?: HomeFeed['profile'] & { avatar: AvatarId };
  action: () => void;
  title?: string;
  backLabel?: string;
  refresh?: () => void;
  busy?: boolean;
  refreshing?: boolean;
  wide?: boolean;
};

export function Navigation({
  profile,
  player,
  wallet,
  photo,
  action,
  title,
  backLabel = 'All games',
  refresh,
  busy,
  refreshing,
  wide,
}: Props) {
  const fontSize = useWordmarkSize(title ? undefined : wallet ? 208 : 154);
  return (
    <View style={[n.bar, wide && { maxWidth: 960 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={profile ? `${profile.name} Profile & invites` : backLabel}
        onPress={action}
        disabled={!profile && busy && !refresh}
        style={({ pressed }) => [n.target, profile && n.avatar, pressed && n.pressed]}
      >
        {profile ? (
          <Portrait photo={photo} profile={profile} id={profile.avatar} size={41} />
        ) : (
          <SymbolIcon name="chevron.backward">
            <View aria-hidden style={n.arrow}>
              <View style={n.chevron} />
              <View style={n.shaft} />
            </View>
          </SymbolIcon>
        )}
      </Pressable>
      {title ? (
        <Text accessibilityRole="header" numberOfLines={1} style={n.title}>
          {title}
        </Text>
      ) : (
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          adjustsFontSizeToFit
          allowFontScaling={false}
          style={[s.logo, n.wordmark, { fontSize }]}
        >
          FILL <Text style={{ fontStyle: 'italic', color: mint }}>in my</Text> BLANK
        </Text>
      )}
      {player && !refresh && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${player.profile.name} Profile & invites`}
          onPress={player.open}
          style={({ pressed }) => [n.target, n.avatar, pressed && n.pressed]}
        >
          <Portrait
            id={player.profile.avatar}
            profile={player.profile}
            photo={player.photo}
            size={40}
          />
        </Pressable>
      )}
      {wallet && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${wallet.balance} Laugh Coins, see collectibles`}
          onPress={wallet.open}
          style={({ pressed }) => [n.purse, pressed && n.pressed]}
        >
          <Text style={n.money}>★ {wallet.balance}</Text>
        </Pressable>
      )}
      {refresh ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh games"
          accessibilityState={{ busy: refreshing, disabled: busy }}
          disabled={busy}
          onPress={refresh}
          style={({ pressed }) => [n.target, pressed && n.pressed]}
        >
          {refreshing ? <ActivityIndicator color={mint} /> : <RefreshIcon />}
        </Pressable>
      ) : (
        !wallet && !player && <View style={n.target} />
      )}
    </View>
  );
}

export function RefreshIcon({ color = mint }: { color?: string }) {
  return (
    <SymbolIcon name="arrow.clockwise" color={color}>
      <View
        aria-hidden
        style={[n.refresh, { borderColor: color, borderRightColor: 'transparent' }]}
      >
        <View style={[n.head, { borderColor: color }]} />
      </View>
    </SymbolIcon>
  );
}

const n = StyleSheet.create({
  purse: {
    minWidth: 48,
    minHeight: 48,
    maxWidth: '38%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  money: {
    color: ink,
    backgroundColor: gold,
    paddingHorizontal: 9,
    paddingVertical: 5,
    fontWeight: '900',
    borderRadius: 14,
    overflow: 'hidden',
  },
  bar: {
    width: '100%',
    maxWidth: 490,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: ios ? 2 : 6,
    paddingBottom: 4,
    gap: 5,
  },
  target: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
  avatar: { backgroundColor: '#243f50', borderWidth: 1, borderColor: '#416174' },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: ios ? 17 : 19,
    fontWeight: ios ? '600' : '700',
    color: paper,
  },
  wordmark: { flex: 1, marginVertical: 0 },
  arrow: { width: 22, height: 22, justifyContent: 'center', alignItems: 'center' },
  chevron: {
    width: 13,
    height: 13,
    transform: [{ rotate: '45deg' }],
    borderLeftWidth: 2.5,
    borderBottomWidth: 2.5,
    borderColor: paper,
    borderRadius: 1.5,
  },
  shaft: {
    position: 'absolute',
    backgroundColor: paper,
    height: 2.5,
    width: 20,
    left: 3,
    borderRadius: 2,
  },
  refresh: {
    width: 19,
    height: 19,
    borderWidth: 2.3,
    borderRadius: 10,
    transform: [{ rotate: '18deg' }],
  },
  head: {
    position: 'absolute',
    top: -4,
    right: -1,
    width: 8,
    height: 8,
    borderRightWidth: 2.3,
    borderBottomWidth: 2.3,
    borderRadius: 1,
    transform: [{ rotate: '-10deg' }],
  },
  pressed: { opacity: 0.55, transform: [{ scale: 0.94 }] },
});
