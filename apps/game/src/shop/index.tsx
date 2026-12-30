import { actionTarget } from '../action-target';
import type { HomeFeed, ShopCommand, ShopView } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { gold, ink, mint, paper } from '../card-motion';
import { RewardedOffer } from '../ads';
import { DailyGift } from './Gift';
import { Billing } from '../billing';
import { RefreshIcon } from '../home/navigation';
import { SymbolIcon } from '../home/system';
import { useDismissOnBack } from '../feedback/back';
import { ProfileBadge } from './badge';

import { Swatch } from './skins';
import { Portrait, parseAvatar, type AvatarId } from '../home/avatar';
export { CardBack, ShopAvatar } from './skins';
export { ProfileBadge };

interface Props {
  playerId: string;
  visit?: (target: 'daily' | 'rewards') => void;
  portrait?: { id: AvatarId; photo?: string; profile: HomeFeed['profile'] };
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

function Counter({ request, onClose, token, portrait, visit }: Props) {
  const { fontScale } = useWindowDimensions();
  const [view, setView] = useState<ShopView>();
  const [tab, setTab] = useState<'equipped' | 'avatar' | 'cardBack'>('equipped');
  const [selected, setSelected] = useState<string>();
  const [earning, setEarning] = useState(false);
  useDismissOnBack(earning, () => setEarning(false));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [claiming, setClaiming] = useState(false);
  useDismissOnBack(!!selected, () => setSelected(undefined));
  const updates = useRef<BroadcastChannel | null>(null);
  const pending = useRef(false);
  const generation = useRef(0);
  const send = useCallback(
    async (command?: ShopCommand, billing?: (current: () => boolean) => Promise<string>) => {
      if (pending.current) return;
      pending.current = true;
      const current = ++generation.current;
      const claiming = command?.kind === 'gift';
      setClaiming(claiming);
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
        // A lost response can follow a committed gift. Check once without replaying the write.
        const next = await request(command).catch((error) => {
          if (!claiming || current !== generation.current) throw error;
          return request();
        });
        if (current !== generation.current) return;
        setView(next);
        if (feedback) setMessage(feedback);
        if (command?.kind === 'gift') {
          if (next.gift?.claimed) updates.current?.postMessage('refresh');
          if (next.gift?.day === command.day && !next.gift.claimed)
            setMessage('Gift still available. Try again.');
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
          setClaiming(false);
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
  // Tell other open shops to read their own wallet. No IDs or balances leave the tab.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof BroadcastChannel !== 'function' || !gift || gift.claimed)
      return;
    const channel = new BroadcastChannel('fimb.gift');
    updates.current = channel;
    channel.onmessage = (event) => {
      if (event.data === 'refresh') void send();
    };
    return () => {
      updates.current = null;
      channel.close();
    };
  }, [gift, send]);
  // One foreground read at the next daily boundary, even if the shop stays open.
  useEffect(() => {
    if (!gift || busy) return;
    const delay = gift.resetsAt - Date.now();
    if (delay <= 0 || delay > 86_400_000) return;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') void send();
    }, delay + 500);
    return () => clearTimeout(timer);
  }, [gift, busy, send]);
  const items = view?.badges.filter((b) => (b.slot ?? 'equipped') === tab) ?? [];
  const wearing = items.find((b) => b.id.replace(/^avatar-/, '') === view?.[tab]);
  const preview = items.find((item) => item.id === selected);
  const frame = tab === 'cardBack' && preview ? preview.id : view?.cardBack;
  const companion = tab === 'avatar' && preview ? preview.id.slice(7) : view?.avatar;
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
        <Text style={s.note}>Daily Blank +2 · Answer 3 today +5 · Judge 3 this week +20</Text>
        {earning && (
          <View style={s.rules}>
            <Text style={s.rule}>Three answers today pay for a 5-coin pin.</Text>
            <Text style={s.note}>
              Play a card in Daily Blank or finish a goal in Rewards. Coins land automatically.
              Practice and bots don’t count.
            </Text>
            <Text style={s.note}>
              Open one gift a day for 1–3 coins. Goals reset at midnight UTC. A new week starts
              Monday.
            </Text>
            {visit && (
              <View style={[s.row, { justifyContent: 'flex-start' }]}>
                <Action disabled={busy} label="Play Daily" act={() => visit('daily')} />
                <Action disabled={busy} label="My goals" act={() => visit('rewards')} />
              </View>
            )}
          </View>
        )}
      </View>
      {((busy && !claiming) || message) && (
        <Text accessibilityLiveRegion="polite" style={s.status}>
          {busy ? 'Updating shop…' : message}
        </Text>
      )}
      {gift && (
        <DailyGift
          key={gift.day}
          gift={gift}
          claiming={claiming}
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
      <View style={s.row}>
        {preview && tab === 'equipped' && (
          <View style={{ maxWidth: '100%' }} aria-hidden>
            <ProfileBadge badge={preview} />
          </View>
        )}
        {portrait && tab !== 'equipped' && (
          <View style={s.preview} aria-hidden>
            <Portrait
              {...portrait}
              size={62}
              profile={{
                ...portrait.profile,
                companion: parseAvatar(companion),
                frame:
                  frame === 'ripple' || frame === 'eclipse' || frame === 'sundae'
                    ? frame
                    : undefined,
              }}
            />
          </View>
        )}
        <View style={s.copy}>
          <Text style={s.light}>
            {tab === 'avatar'
              ? 'A sidekick sits beside your avatar.'
              : tab === 'cardBack'
                ? 'Your card back appears in Rewards and frames your avatar.'
                : 'Wear a pin on your Rewards page.'}
          </Text>
          <Text style={s.guide}>
            {preview ? 'Preview · ' + preview.name : 'Tap to preview'} · Keep it forever. Swap for
            free. Only you see it.
          </Text>
        </View>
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
                        <>
                          <Text style={s.kicker}>
                            {view.balance - badge.price} left after purchase
                          </Text>
                          <Action
                            disabled={busy}
                            label={`Buy for ${badge.price} coins`}
                            act={() =>
                              send({ kind: 'buy', itemId: badge.id, expectedPrice: badge.price })
                            }
                          />
                        </>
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
  preview: { padding: 9 },
  guide: { color: '#bdd1d8', fontSize: 14 },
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
  art: { minHeight: 62, maxWidth: '100%', justifyContent: 'center' },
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
  detail: { padding: 6, paddingTop: 2, gap: 5, alignItems: 'center' },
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
