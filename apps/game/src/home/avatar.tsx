import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { HomeFeed } from '@fimb/contracts';
import { ShopAvatar } from '../shop/skins';
import * as SecureStore from 'expo-secure-store';
import { gold, ink, mint, paper, useEntrance } from '../card-motion';
import { feedback } from '../feedback';

export const avatarIds = ['sprout', 'miso', 'sunny', 'pipkin'] as const;
export type AvatarId = (typeof avatarIds)[number];
export const parseAvatar = (value: unknown) => avatarIds.find((id) => id === value);
const names = { sprout: 'Sprout', miso: 'Miso', sunny: 'Sunny', pipkin: 'Pipkin' };
const colors = { sprout: mint, miso: '#ff9879', sunny: gold, pipkin: '#c6b2ff' };

// Use a 64-unit drawing surface so the same faces work in the picker and on cards.
export function Avatar({ id, size = 48 }: { id: AvatarId; size?: number }) {
  const color = colors[id];
  const cat = id === 'miso';
  const bunny = id === 'pipkin';
  const shades = id === 'sunny';
  return (
    <View
      aria-hidden
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      <View style={{ width: 64, height: 64, transform: [{ scale: size / 64 }] }}>
        {[-1, 1].map((side) => (
          <View
            key={side}
            style={[
              a.ear,
              cat ? a.point : bunny ? a.long : shades ? a.ray : a.leaf,
              {
                backgroundColor: color,
                left: side < 0 ? 11 : 37,
                transform: [{ rotate: `${side * (cat ? 15 : bunny ? 14 : 54)}deg` }],
              },
            ]}
          >
            {bunny && <View style={a.inner} />}
          </View>
        ))}
        <View style={[a.face, { backgroundColor: color }, cat && a.cat, shades && a.toast]}>
          <View style={a.glint} />
          {shades && <View style={a.bridge} />}
          {[-1, 1].map((side) => (
            <View
              key={side}
              style={[
                a.eye,
                { left: side < 0 ? 12 : 33 },
                shades && a.shades,
                cat && side > 0 && a.wink,
              ]}
            >
              {shades && <View style={a.reflection} />}
            </View>
          ))}
          <View style={[a.cheek, { left: 5 }]} />
          <View style={[a.cheek, { right: 5 }]} />
          <View style={[a.mouth, bunny && a.round]}>{!bunny && <View style={a.tongue} />}</View>
          {cat && <View style={a.nose} />}
        </View>
      </View>
    </View>
  );
}

const frames = {
  ripple: { color: mint, name: 'Pool party' },
  eclipse: { color: '#c0b2ff', name: 'Midnight sun' },
  sundae: { color: '#ff9479', name: 'Cherry on top' },
};

// Cosmetics decorate the owner's portrait only. They never identify an answer.
export function Portrait({
  profile,
  photo,
  id,
  size,
}: {
  profile: HomeFeed['profile'];
  photo?: string;
  id: AvatarId;
  size: number;
}) {
  const [failed, setFailed] = useState<string>();
  const diameter = profile.frame ? size * 0.84 : size;
  const companion = parseAvatar(profile.companion);
  const frame = profile.frame && frames[profile.frame];
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', width: size, height: size }}>
      {frame && (
        <View
          aria-hidden
          style={{
            ...StyleSheet.absoluteFill,
            borderRadius: size / 2,
            borderWidth: 2,
            borderColor: frame.color,
            backgroundColor: '#213644',
          }}
        />
      )}
      {profile.provider && photo && photo !== failed ? (
        <Image
          aria-hidden
          source={{ uri: photo }}
          onError={() => setFailed(photo)}
          style={{ width: diameter, height: diameter, borderRadius: diameter / 2 }}
        />
      ) : (
        <Avatar id={id} size={diameter} />
      )}
      {companion && (
        <View
          aria-hidden
          style={{
            position: 'absolute',
            width: 56,
            height: 62,
            bottom: -31 + size * 0.13,
            right: -28 + size * 0.12,
            transform: [{ scale: size / 104 }],
          }}
        >
          <ShopAvatar id={companion} />
        </View>
      )}
    </View>
  );
}

export function portraitDetails({ frame, companion }: HomeFeed['profile']) {
  const buddy = parseAvatar(companion);
  return [
    buddy && `${names[buddy]} sidekick`,
    frame && frames[frame] && `${frames[frame].name} frame`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function Bounce({ reduce, children }: { reduce: boolean; children: React.ReactNode }) {
  const beat = useEntrance(!reduce, 350);
  const inputRange = [0, 0.38, 0.72, 1];
  const translateY = beat.interpolate({ inputRange, outputRange: [3, -6, 1, 0] });
  const rotate = beat.interpolate({ inputRange, outputRange: ['-7deg', '6deg', '-2deg', '0deg'] });
  return (
    <Animated.View style={!reduce && { transform: [{ translateY }, { rotate }] }}>
      {children}
    </Animated.View>
  );
}

export function AvatarPicker({
  value,
  choose,
  reduce,
  disabled,
}: {
  value: AvatarId;
  choose: (id: AvatarId) => void;
  reduce: boolean;
  disabled?: boolean;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={a.label} accessibilityLiveRegion="polite">
        Your avatar · {names[value]}
      </Text>
      <View style={a.row}>
        {avatarIds.map((id) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            disabled={disabled}
            accessibilityLabel={`${names[id]} avatar`}
            accessibilityState={{ selected: id === value }}
            onPress={() => {
              if (value !== id) {
                feedback('pick');
                choose(id);
              }
            }}
            style={({ pressed }) => [
              a.option,
              id === value && a.active,
              pressed && { opacity: 0.8 },
            ]}
          >
            {id === value ? (
              <Bounce reduce={reduce}>
                <Avatar id={id} />
              </Bounce>
            ) : (
              <Avatar id={id} />
            )}
            {id === value && (
              <Text allowFontScaling={false} style={a.check}>
                ✓
              </Text>
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// Serialize fast taps and deletion. Only an allowlisted illustration ID is stored.
const avatarKey = (profile: string) => `fimb.avatar.v1.${profile}`;
let saving = Promise.resolve();
function store(profile: string, id?: AvatarId) {
  const key = avatarKey(profile);
  const write = saving.then(async () => {
    if (Platform.OS === 'web') {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } else if (id) await SecureStore.setItemAsync(key, id);
    else await SecureStore.deleteItemAsync(key);
  });
  saving = write.catch(() => {});
  return write;
}

export function useAvatar(
  profile: string | undefined,
  serverId: AvatarId | undefined,
  deleted: boolean,
) {
  const [saved, setSaved] = useState<{ profile: string; id: AvatarId; failed?: boolean }>();
  const previous = useRef<string | undefined>(undefined);
  const created = useRef<AvatarId | undefined>(undefined);
  const current = useRef(0);
  const choose = useCallback(
    (id: AvatarId) => {
      if (!profile) return;
      const turn = ++current.current;
      setSaved({ profile, id });
      if (serverId) return;
      store(profile, id).catch(() => {
        if (turn === current.current) setSaved({ profile, id, failed: true });
      });
    },
    [profile, serverId],
  );
  useEffect(() => {
    const turn = ++current.current;
    if (deleted && previous.current) {
      void store(previous.current);
      previous.current = undefined;
    }
    setSaved(undefined);
    if (!profile) return;
    previous.current = profile;
    if (serverId) {
      created.current = undefined;
      return;
    }
    if (created.current) {
      choose(created.current);
      created.current = undefined;
      return;
    }
    const key = avatarKey(profile);
    void saving
      .then(async () => {
        const raw =
          Platform.OS === 'web' ? sessionStorage.getItem(key) : await SecureStore.getItemAsync(key);
        const id = parseAvatar(raw);
        if (turn === current.current && id) setSaved({ profile, id });
      })
      .catch(() => {});
  }, [profile, deleted, choose, serverId]);
  const active = saved?.profile === profile ? saved : undefined;
  return {
    value: active?.id ?? serverId ?? 'sprout',
    serverId,
    failed: active?.failed,
    choose,
    onCreated: (id: AvatarId) => {
      created.current = id;
    },
  };
}

const outline = { borderColor: ink, borderWidth: 3 };
const a = StyleSheet.create({
  label: { color: paper, fontWeight: '800', fontSize: 15 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  option: {
    flexGrow: 1,
    minWidth: 52,
    minHeight: 62,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: '#294252',
    borderColor: '#476070',
    borderWidth: 2,
  },
  active: { borderColor: mint, backgroundColor: paper },
  check: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    color: ink,
    fontSize: 13,
    fontWeight: '900',
    textAlign: 'center',
    width: 20,
    lineHeight: 18,
    backgroundColor: mint,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: ink,
    overflow: 'hidden',
  },
  ear: {
    ...outline,
    position: 'absolute',
    alignItems: 'center',
    width: 16,
    height: 26,
    top: 1,
    borderRadius: 12,
  },
  long: { height: 34, top: 0 },
  inner: { width: 5, height: 20, top: 3, backgroundColor: '#f497b7', borderRadius: 6 },
  point: { top: 8, borderRadius: 4, width: 18, height: 32 },
  ray: { top: 9, height: 20, width: 13 },
  leaf: { top: 0, borderTopLeftRadius: 1, borderBottomRightRadius: 1 },
  face: {
    ...outline,
    position: 'absolute',
    left: 5,
    bottom: 2,
    width: 54,
    height: 45,
    borderRadius: 23,
    borderBottomWidth: 5,
  },
  cat: { height: 45, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  toast: { borderRadius: 13, height: 49 },
  glint: {
    position: 'absolute',
    top: 4,
    left: 10,
    backgroundColor: '#ffffff99',
    borderRadius: 5,
    width: 10,
    height: 4,
    transform: [{ rotate: '-16deg' }],
  },
  eye: {
    position: 'absolute',
    top: 12,
    width: 5,
    height: 10,
    borderRadius: 6,
    backgroundColor: ink,
  },
  wink: { height: 4, top: 16, width: 9, transform: [{ rotate: '-14deg' }] },
  bridge: { position: 'absolute', top: 12, left: 2, right: 2, height: 4, backgroundColor: ink },
  shades: {
    width: 18,
    height: 13,
    marginLeft: -7,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  reflection: {
    backgroundColor: paper,
    width: 3,
    height: 7,
    top: 2,
    left: 4,
    transform: [{ rotate: '32deg' }],
  },
  cheek: {
    position: 'absolute',
    top: 23,
    width: 10,
    height: 5,
    backgroundColor: '#f35a62',
    borderRadius: 4,
  },
  nose: {
    position: 'absolute',
    top: 19,
    left: 21,
    width: 6,
    height: 4,
    backgroundColor: ink,
    borderRadius: 4,
  },
  mouth: {
    position: 'absolute',
    left: 17,
    top: 24,
    width: 15,
    height: 10,
    backgroundColor: ink,
    borderRadius: 8,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    overflow: 'hidden',
  },
  round: { borderRadius: 7, width: 8, left: 20 },
  tongue: { width: 11, height: 6, top: 6, left: 2, backgroundColor: '#ff8d9b', borderRadius: 5 },
});
