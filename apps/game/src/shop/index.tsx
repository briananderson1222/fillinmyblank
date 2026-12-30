import { actionTarget } from '../action-target';
import type { ShopCommand, ShopView } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { gold, ink, mint, paper } from '../card-motion';
import { RewardedOffer } from '../ads';
import { DailyGift } from './Gift';
import { Billing } from '../billing';
import { RefreshIcon } from '../home/navigation';
import { SymbolIcon } from '../home/system';
import { useDismissOnBack } from '../feedback/back';
import { ProfileBadge } from './badge';

import { Swatch } from './skins';
export { CardBack, ShopAvatar } from './skins';
export { ProfileBadge };

interface Props {
  playerId: string;
  token?: string;
  request: (command?: ShopCommand) => Promise<ShopView>;
  onClose?: () => void;
}

function Action({
  label,
  act,
  disabled = false,
}: {
  label: string;
  act: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [s.action, (pressed || disabled) && s.dim]}
    >
      <Text style={s.label}>{label}</Text>
    </Pressable>
  );
}

export function ShopScreen(props: Props) {
  return <Counter key={props.playerId} {...props} />;
}

function Counter({ request, onClose, token }: Props) {
  const { fontScale } = useWindowDimensions();
  const [view, setView] = useState<ShopView>();
  const [tab, setTab] = useState<'equipped' | 'avatar' | 'cardBack'>('equipped');
  const [selected, setSelected] = useState<string>();
  const [earning, setEarning] = useState(false);
  useDismissOnBack(earning, () => setEarning(false));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useDismissOnBack(!!selected, () => setSelected(undefined));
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
        if (command?.kind === 'gift') {
          if (!next.gift?.claimed) setMessage('Refresh to check today’s gift.');
        } else if (command) {
          const name = next.badges.find((b) => b.id === command.itemId)?.name;
          if (command.kind === 'buy') setMessage(`Unlocked ${name}! Ready to equip.`);
          else {
            setSelected(undefined);
            setMessage(
              command.itemId
                ? `${name} equipped.`
                : !command.slot || command.slot === 'equipped'
                  ? 'Badge removed.'
                  : 'Style removed.',
            );
          }
        }
      } catch {
        if (current !== generation.current) return;
        setSelected(undefined);
        setView(undefined);
        setMessage(
          command
            ? 'Couldn’t confirm that change. Refresh to check your collection.'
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

  const gift = view?.gift;
  const items = view?.badges.filter((b) => (b.slot ?? 'equipped') === tab) ?? [];
  const wearing = items.find((b) => b.id.replace(/^avatar-/, '') === view?.[tab]);
  const mode = process.env.EXPO_PUBLIC_BILLING_MODE;
  return (
    <View style={s.page}>
      {onClose && (
        <Pressable accessibilityRole="button" onPress={onClose} style={s.remove}>
          <Text style={s.light}>‹ Back</Text>
        </Pressable>
      )}
      <View style={[s.hero, s.row]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: earning }}
          onPress={() => setEarning(!earning)}
          style={({ pressed }) => [s.earn, pressed && s.dim]}
        >
          <Text style={s.title}>
            {view ? `${view.balance} Laugh Coin${view.balance === 1 ? '' : 's'}` : 'Laugh Coins'}
          </Text>
          <View style={s.hint}>
            <Text style={s.label}>How to earn</Text>
            <SymbolIcon name={earning ? 'chevron.up' : 'chevron.down'} color={ink} size={14}>
              <View aria-hidden style={[s.chevron, earning && s.up]} />
            </SymbolIcon>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh"
          disabled={busy}
          onPress={() => send()}
          style={({ pressed }) => [s.refresh, (pressed || busy) && s.dim]}
        >
          <RefreshIcon color={ink} />
        </Pressable>
        {earning && (
          <View style={s.rules}>
            <Text style={s.rule}>+1–3 · Open your daily gift</Text>
            <Text style={s.rule}>+2 · Enter Daily Blank</Text>
            <Text style={s.rule}>+5 · Answer 3 blanks in a day</Text>
            <Text style={s.rule}>+20 · Crown 3 winners in a week</Text>
            <Text style={s.note}>
              Practice and bot games don’t earn coins. Days reset at midnight UTC. Weeks start
              Monday.
            </Text>
          </View>
        )}
      </View>
      {gift && (
        <DailyGift
          key={gift.day}
          gift={gift}
          busy={busy}
          open={() => send({ kind: 'gift', day: gift.day })}
        />
      )}
      {token && view && (
        <RewardedOffer
          key={gift?.day}
          token={token}
          disabled={busy}
          refresh={send}
          supporter={view.products?.includes('supporter') ?? false}
        />
      )}
      <Text style={s.light}>
        Equip a sidekick or card back to style your avatar. Pins appear in Rewards. Only you see
        your collection.
      </Text>
      <View style={s.tabs}>
        {(['equipped', 'avatar', 'cardBack'] as const).map((slot, i) => (
          <Pressable
            key={slot}
            accessibilityRole="button"
            accessibilityState={{ selected: slot === tab }}
            disabled={busy}
            onPress={() => {
              setTab(slot);
              setMessage('');
              setSelected(undefined);
            }}
            style={[s.tab, slot === tab && { backgroundColor: mint }]}
          >
            <Text style={[s.label, slot !== tab && s.light]}>
              {['Pins', 'Sidekicks', 'Card backs'][i]}
            </Text>
          </Pressable>
        ))}
      </View>
      {wearing && (
        <View style={[s.row, s.wearing]}>
          <Swatch item={wearing} />
          <View style={s.copy}>
            <Text style={s.kicker}>EQUIPPED</Text>
            <Text style={s.name}>{wearing.name}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => send({ kind: 'equip', slot: tab, itemId: null })}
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
          <View style={s.gallery}>
            {items.map((badge) => {
              const owned = view.owned.includes(badge.id);
              const equipped = badge.id === wearing?.id;
              const open = selected === badge.id;
              const short = badge.price - view.balance;
              const label = equipped ? 'Equipped' : owned ? 'Owned' : `${badge.price} coins`;
              return (
                <View
                  key={badge.id}
                  style={[
                    s.card,
                    fontScale > 1.25 && { width: '100%' },
                    (open || equipped) && { borderColor: badge.color },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    accessibilityLabel={`${badge.name}, ${label}`}
                    disabled={busy || equipped}
                    onPress={() => {
                      setMessage('');
                      setSelected(open ? undefined : badge.id);
                    }}
                    style={({ pressed }) => [s.option, pressed && s.dim]}
                  >
                    <View aria-hidden style={s.art}>
                      <Swatch item={badge} />
                    </View>
                    <Text style={[s.name, s.center]}>{badge.name}</Text>
                    <View style={[s.tag, owned && { backgroundColor: mint }]}>
                      <Text style={[s.kicker, s.center]}>{equipped ? '✓ Equipped' : label}</Text>
                    </View>
                  </Pressable>
                  {open && !equipped && (
                    <View style={s.detail}>
                      {owned ? (
                        <Action
                          disabled={busy}
                          label={
                            tab === 'avatar'
                              ? 'Equip sidekick'
                              : tab === 'cardBack'
                                ? 'Equip card back'
                                : 'Equip badge'
                          }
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
          </View>
          {token && (mode === 'sandbox' || mode === 'live') && (
            <Billing
              mode={mode}
              owned={view.products ?? []}
              token={token}
              disabled={busy}
              run={(action) => send(undefined, action)}
            />
          )}
          {view.packs.length > 0 && (
            <>
              <Text style={s.section}>YOUR CARD PACKS (SHARED WITH GROUPS)</Text>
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
    padding: 12,
    borderRadius: 18,
  },
  earn: { minHeight: 48, flexShrink: 1, alignItems: 'flex-start', gap: 4 },
  title: { fontFamily: 'Slab', fontSize: 23, color: ink },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chevron: {
    width: 8,
    height: 8,
    borderBottomWidth: 2,
    borderRightWidth: 2,
    borderColor: ink,
    transform: [{ rotate: '45deg' }],
  },
  up: { transform: [{ rotate: '225deg' }] },
  rules: { width: '100%', gap: 5 },
  rule: { fontSize: 16, fontWeight: '800', color: ink },
  note: { fontSize: 15, color: ink },
  copy: { flexGrow: 1, flexBasis: 110, gap: 5 },
  light: { color: paper, fontSize: 16 },
  refresh: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  tabs: {
    backgroundColor: '#243e50',
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 4,
    borderRadius: 16,
  },
  tab: {
    flexGrow: 1,
    maxWidth: '100%',
    minHeight: 48,
    paddingHorizontal: 6,
    justifyContent: 'center',
    borderRadius: 13,
  },
  section: { color: mint, fontWeight: '900', fontSize: 13, letterSpacing: 1, marginTop: 6 },
  status: { color: gold, fontSize: 16, fontWeight: '700' },
  wearing: { padding: 12, borderRadius: 16, backgroundColor: mint },
  remove: { ...actionTarget, padding: 5 },
  gallery: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    justifyContent: 'space-between',
  },
  card: {
    width: '48.5%',
    backgroundColor: paper,
    borderRadius: 16,
    borderWidth: 3,
    borderColor: paper,
  },
  option: { padding: 8, gap: 6, alignItems: 'center', flexGrow: 1 },
  art: { height: 62, justifyContent: 'center' },
  center: { textAlign: 'center', maxWidth: '100%' },
  tag: {
    marginTop: 'auto',
    backgroundColor: gold,
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  name: { fontFamily: 'Slab', fontSize: 17, color: ink },
  kicker: { fontSize: 13, fontWeight: '800', color: '#314856' },
  detail: { padding: 6, paddingTop: 2 },
  action: {
    ...actionTarget,
    alignSelf: 'center',
    borderRadius: 14,
    backgroundColor: mint,
    padding: 5,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderColor: ink,
  },
  dim: { opacity: 0.6 },
  label: { textAlign: 'center', fontSize: 16, fontWeight: '900', color: ink },
});
