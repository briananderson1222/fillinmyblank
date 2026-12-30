import type { ShopBadge, ShopCommand, ShopView } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { gold, ink, mint, paper } from '../card-motion';
import { Billing } from '../billing';
import { Crown } from '../crown';

interface Props {
  playerId: string;
  token?: string;
  request: (command?: ShopCommand) => Promise<ShopView>;
  onClose: () => void;
}

export function ProfileBadge({ badge }: { badge: ShopBadge }) {
  return (
    <View
      accessible
      accessibilityLabel={badge.name}
      style={[s.stamp, { backgroundColor: badge.color }]}
    >
      <View style={s.ring}>
        <Text allowFontScaling={false} style={s.mark}>
          {badge.mark}
        </Text>
      </View>
    </View>
  );
}

function Action({
  label,
  act,
  disabled = false,
  quiet = false,
}: {
  label: string;
  act: () => void;
  disabled?: boolean;
  quiet?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [s.action, quiet && s.quiet, (pressed || disabled) && s.dim]}
    >
      <Text style={[s.label, quiet && s.light]}>{label}</Text>
    </Pressable>
  );
}

export function ShopScreen(props: Props) {
  return <Counter key={props.playerId} {...props} />;
}

function Counter({ request, onClose, token }: Props) {
  const [view, setView] = useState<ShopView>();
  const [selected, setSelected] = useState<string>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const send = useCallback(
    async (command?: ShopCommand, billing?: (current: () => boolean) => Promise<string>) => {
      if (pending.current) return;
      pending.current = true;
      const current = ++generation.current;
      setBusy(true);
      setMessage('');
      try {
        let feedback = '';
        if (billing) {
          try {
            feedback = await billing(() => current === generation.current);
          } catch {
            feedback = 'Couldn’t confirm all purchases. Try restoring again.';
          }
          if (current !== generation.current) return;
        }
        const next = await request(command);
        if (current !== generation.current) return;
        setView(next);
        if (feedback) setMessage(feedback);
        if (command) {
          const name = next.badges.find((b) => b.id === command.itemId)?.name;
          if (command.kind === 'buy') setMessage(`${name} unlocked. Ready to equip!`);
          else {
            setSelected(undefined);
            setMessage(command.itemId ? `${name} equipped.` : 'Badge removed.');
          }
        }
      } catch {
        if (current !== generation.current) return;
        setSelected(undefined);
        setView(undefined);
        setMessage(
          command
            ? 'Couldn’t confirm that change. Refresh to check your badges.'
            : 'Couldn’t load the shop. Try refreshing.',
        );
      } finally {
        if (current === generation.current) {
          pending.current = false;
          setBusy(false);
        }
      }
    },
    [request],
  );

  useEffect(() => {
    void send();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void send();
    });
    return () => {
      generation.current++;
      pending.current = false;
      subscription.remove();
    };
  }, [send]);

  const wearing = view?.badges.find((b) => b.id === view.equipped);
  return (
    <View style={s.page}>
      <View style={s.row}>
        <Action quiet label="‹ Back" act={onClose} />
        <Action quiet label="Refresh" disabled={busy} act={() => send()} />
      </View>
      <View style={[s.hero, s.row]}>
        <View style={s.copy}>
          <Text accessibilityRole="header" style={s.title}>
            Badge shop
          </Text>
          <Text style={s.balance}>
            {view ? `${view.balance} Laugh Coin${view.balance === 1 ? '' : 's'}` : 'Laugh Coins'}
          </Text>
        </View>
        <Crown width={78} />
      </View>
      <Text style={s.light}>
        Earn coins by playing with friends. Pick a badge for your profile.
      </Text>
      {wearing && (
        <View style={[s.row, s.wearing]}>
          <ProfileBadge badge={wearing} />
          <View style={s.copy}>
            <Text style={s.kicker}>EQUIPPED</Text>
            <Text style={s.name}>{wearing.name}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => send({ kind: 'equip', itemId: null })}
            style={s.remove}
          >
            <Text style={s.label}>Remove</Text>
          </Pressable>
        </View>
      )}
      {(message || busy) && (
        <Text accessibilityLiveRegion="polite" style={s.status}>
          {busy ? 'Updating shop…' : message}
        </Text>
      )}
      {view && (
        <>
          <Text style={s.section}>
            YOUR COLLECTION · {view.owned.length} / {view.badges.length}
          </Text>
          {view.badges.map((badge) => {
            const owned = view.owned.includes(badge.id);
            const equipped = badge.id === view.equipped;
            const open = selected === badge.id;
            const short = badge.price - view.balance;
            const label = equipped ? 'Equipped' : owned ? 'Owned' : `${badge.price} coins`;
            return (
              <View key={badge.id} style={[s.card, open && { borderColor: badge.color }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${badge.name}, ${label}`}
                  disabled={busy || equipped}
                  onPress={() => {
                    setMessage('');
                    setSelected(open ? undefined : badge.id);
                  }}
                  style={({ pressed }) => [s.row, s.option, pressed && s.dim]}
                >
                  <ProfileBadge badge={badge} />
                  <View style={s.copy}>
                    <Text style={s.name}>{badge.name}</Text>
                    <Text style={s.kicker}>{label}</Text>
                  </View>
                  <Text style={s.label}>{equipped ? '✓' : open ? '−' : '+'}</Text>
                </Pressable>
                {open && !equipped && (
                  <View style={s.detail}>
                    {owned ? (
                      <Action
                        disabled={busy}
                        label="Equip badge"
                        act={() => send({ kind: 'equip', itemId: badge.id })}
                      />
                    ) : short > 0 ? (
                      <Text style={s.label}>
                        Earn {short} more {short === 1 ? 'coin' : 'coins'} to unlock.
                      </Text>
                    ) : (
                      <Action
                        disabled={busy}
                        label={`Buy for ${badge.price} coins`}
                        act={() =>
                          send({ kind: 'buy', itemId: badge.id, expectedPrice: badge.price })
                        }
                      />
                    )}
                  </View>
                )}
              </View>
            );
          })}
          {token && process.env.EXPO_PUBLIC_BILLING_MODE === 'sandbox' && (
            <Billing token={token} disabled={busy} run={(action) => send(undefined, action)} />
          )}
          {view.packs.length > 0 && (
            <>
              <Text style={s.section}>PACKS YOU SHARE WITH FRIENDS</Text>
              {view.packs.map((pack) => (
                <Text key={pack.id} style={s.light}>
                  {pack.name}
                </Text>
              ))}
            </>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  page: {
    width: '100%',
    maxWidth: 490,
    alignSelf: 'center',

    paddingBottom: 48,
    gap: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  hero: {
    backgroundColor: gold,
    padding: 16,
    borderRadius: 20,
    borderBottomWidth: 5,
    borderColor: '#d38926',
  },
  title: { fontFamily: 'Slab', fontSize: 26, color: ink },
  balance: {
    alignSelf: 'flex-start',
    backgroundColor: ink,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    color: paper,
    fontSize: 15,
    fontWeight: '900',
  },
  copy: { flexGrow: 1, flexBasis: 110, gap: 5 },
  light: { color: paper, fontSize: 16 },
  section: { color: mint, fontWeight: '900', fontSize: 13, letterSpacing: 1, marginTop: 6 },
  status: { color: gold, fontSize: 16, fontWeight: '700' },
  wearing: { padding: 12, borderRadius: 16, backgroundColor: mint },
  remove: { minHeight: 46, justifyContent: 'center', padding: 5 },
  card: { backgroundColor: paper, borderRadius: 16, borderWidth: 3, borderColor: paper },
  option: { padding: 10 },
  stamp: {
    height: 52,
    width: 52,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderColor: ink,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-10deg' }],
  },
  ring: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mark: { color: ink, fontFamily: 'Slab', fontSize: 17 },
  name: { fontFamily: 'Slab', fontSize: 17, color: ink },
  kicker: { fontSize: 13, fontWeight: '800', color: '#314856' },
  detail: { padding: 10, paddingTop: 2 },
  action: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: mint,
    justifyContent: 'center',
    padding: 10,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderColor: ink,
  },
  quiet: { backgroundColor: ink },
  dim: { opacity: 0.6 },
  label: { textAlign: 'center', fontSize: 16, fontWeight: '900', color: ink },
});
