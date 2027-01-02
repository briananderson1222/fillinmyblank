import { actionTarget } from '../action-target';
import type { HomeFeed, ShopCommand, ShopView } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  ScrollView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { gold, ink, mint, paper, useReducedMotion } from '../card-motion';
import { RewardedOffer } from '../ads';
import { Balance, Showcase, Collections } from './Showcase';
import { DailyGift } from './Gift';
import { Billing } from '../billing';
import { RefreshIcon } from '../home/navigation';
import { SymbolIcon } from '../home/system';
import { feedback as cue } from '../feedback';
import { useDismissOnBack } from '../feedback/back';
import { ProfileBadge } from './badge';

import { Swatch } from './skins';
import { Portrait, parseAvatar, type AvatarId } from '../home/avatar';
export { CardBack, ShopAvatar } from './skins';
export { ProfileBadge };

export type ReportWallet = (shop: ShopView, command?: ShopCommand) => void;

interface Props {
  playerId: string;
  visit?: (target: 'daily' | 'rewards') => void;
  portrait?: { id: AvatarId; photo?: string; profile: HomeFeed['profile'] };
  token?: string;
  request: (command?: ShopCommand) => Promise<ShopView>;
  onWallet?: ReportWallet;
  equipDisabled?: boolean;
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

function Counter({ request, onWallet, equipDisabled, onClose, token, portrait, visit }: Props) {
  const { height, fontScale, width: screenWidth } = useWindowDimensions();
  const [view, setView] = useState<ShopView>();
  const [tab, setTab] = useState<'equipped' | 'avatar' | 'cardBack'>('equipped');
  const [selected, setSelected] = useState<string>();
  const [earning, setEarning] = useState(false);
  useDismissOnBack(earning, () => setEarning(false));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [claiming, setClaiming] = useState(false);

  const updates = useRef<BroadcastChannel | null>(null);
  const pending = useRef(false);
  const generation = useRef(0);
  const report = useRef(onWallet);
  useEffect(() => {
    report.current = onWallet;
  }, [onWallet]);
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
        report.current?.(next, command);
        if (feedback) setMessage(feedback);
        if (command?.kind === 'gift') {
          if (next.gift?.credited) cue('confirmed');
          if (next.gift?.claimed) updates.current?.postMessage('refresh');
          if (next.gift?.day === command.day && !next.gift.claimed)
            setMessage('Gift still available. Try again.');
        } else if (command) {
          cue('confirmed');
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
  // Lead with an illustrated pin and keep the equipped item selected.
  const egg = items.findIndex((b) => b.id === 'sunny');
  if (egg > 0) items.unshift(...items.splice(egg, 1));
  const wearing = items.find((b) => b.id.replace(/^avatar-/, '') === view?.[tab]);
  const preview = items.find((item) => item.id === selected) ?? wearing ?? items[0];
  const small = height < 800;
  const owned = preview && view?.owned.includes(preview.id);
  const short = (preview?.price ?? 0) - (view?.balance ?? 0);
  const shelf = useRef<import('react').ComponentRef<typeof ScrollView>>(null);
  const [centers, setCenters] = useState<Record<string, number>>({});
  const [width, setWidth] = useState(0);
  const reduce = useReducedMotion();
  const focus = preview && centers[preview.id];
  useEffect(() => {
    if (focus && width)
      shelf.current?.scrollTo({ x: Math.max(0, focus - width / 2), animated: !reduce });
  }, [focus, width, reduce]);
  const choose = (item: ShopView['badges'][number]) => {
    cue('pick');
    setTab(item.slot ?? 'equipped');
    setMessage('');
    setSelected(item.id);
  };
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
          {screenWidth >= 380 * fontScale && (
            <Text style={s.coin} allowFontScaling={false}>
              ★
            </Text>
          )}
          {view ? (
            <Balance
              reduce={reduce}
              key={view.gift?.credited ? view.gift.day : 'wallet'}
              view={view}
            />
          ) : (
            <Text style={s.label}>Laugh Coins</Text>
          )}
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
            <Text style={s.note}>Daily Blank +2 · Answer 3 today +5 · Judge 3 this week +20</Text>
            <Text style={s.rule}>Three answers today pay for a 5-coin pin.</Text>
            <Text style={s.note}>
              Play a card in Daily Blank or finish a goal in Rewards. Coins land automatically.
              Practice and bots don’t count.
            </Text>
            <Text style={s.note}>
              The gold ticket is today. Claim 1–3 coins plus a surprise confetti effect on your wins
              with friends. Skipping a day costs nothing. Gifts reset at midnight UTC.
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
          key={`gift-${gift.day}`}
          gift={gift}
          claiming={claiming}
          busy={busy}
          open={() => {
            setEarning(false);
            void send({ kind: 'gift', day: gift.day });
          }}
        />
      )}
      {token && view && (
        <RewardedOffer
          key={`offer-${gift?.day}`}
          token={token}
          disabled={busy}
          refresh={send}
          supporter={view.products?.includes('supporter') ?? false}
        />
      )}
      {!!view?.badges.length && (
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
      )}

      {view && preview && (
        <>
          <View style={s.card}>
            <Showcase reduce={reduce} key={preview.id} item={preview} small={small}>
              {portrait && tab !== 'equipped' && (
                <Portrait
                  {...portrait}
                  size={small ? 46 : 62}
                  profile={{
                    ...portrait.profile,
                    companion: parseAvatar(companion),
                    frame:
                      frame === 'ripple' || frame === 'eclipse' || frame === 'sundae'
                        ? frame
                        : undefined,
                  }}
                />
              )}
            </Showcase>
            <View style={s.details}>
              <Text accessibilityRole="header" style={s.name}>
                {wearing?.id === preview.id ? 'Wearing' : 'Preview'} · {preview.name}
              </Text>
              <Text style={s.note}>
                {tab === 'avatar'
                  ? 'A sidekick sits beside your avatar. Show it in groups you choose.'
                  : tab === 'cardBack'
                    ? 'Frame your avatar and color winning cards. Show your look per group.'
                    : 'Pin it to your private Rewards page.'}{' '}
                Keep forever. Swap free.
              </Text>
              <View style={s.row}>
                {wearing?.id === preview.id ? (
                  <Action
                    label="Remove"
                    disabled={busy || equipDisabled}
                    act={() => send({ kind: 'equip', slot: tab, itemId: null })}
                  />
                ) : owned ? (
                  <Action
                    label={
                      tab === 'avatar'
                        ? 'Equip sidekick'
                        : tab === 'cardBack'
                          ? 'Equip card back'
                          : 'Equip badge'
                    }
                    disabled={busy || equipDisabled}
                    act={() => send({ kind: 'equip', itemId: preview.id })}
                  />
                ) : short > 0 ? (
                  <>
                    <View style={{ flexGrow: 1, flexBasis: 140, gap: 4 }}>
                      <Text style={s.rule}>
                        Earn {short} more {short === 1 ? 'coin' : 'coins'} to unlock.
                      </Text>
                      <View style={s.track}>
                        <View
                          style={{
                            height: 6,
                            width: `${(100 * view.balance) / preview.price}%`,
                            backgroundColor: '#167865',
                          }}
                        />
                      </View>
                    </View>
                    <Action
                      label={visit ? 'View goals' : 'Earn coins'}
                      disabled={busy}
                      act={() => (visit ? visit('rewards') : setEarning(true))}
                    />
                  </>
                ) : (
                  <>
                    <Text style={s.note}>{view.balance - preview.price} left after purchase</Text>
                    <Action
                      disabled={busy}
                      label={`Buy for ${preview.price} coins`}
                      act={() =>
                        send({ kind: 'buy', itemId: preview.id, expectedPrice: preview.price })
                      }
                    />
                  </>
                )}
              </View>
            </View>
          </View>
          <ScrollView
            horizontal
            ref={shelf}
            key={tab}
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.gallery}
            decelerationRate="fast"
            snapToInterval={fontScale <= 1.2 && items.length > 4 ? 80 : undefined}
          >
            {items.map((badge) => {
              const equipped = badge.id === wearing?.id;
              const label = equipped
                ? 'Equipped'
                : view.owned.includes(badge.id)
                  ? 'Owned'
                  : `${badge.price} coins`;
              return (
                <Pressable
                  key={badge.id}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`${badge.name}, ${label}`}
                  accessibilityState={{ selected: badge.id === preview.id }}
                  aria-pressed={Platform.OS === 'web' ? badge.id === preview.id : undefined}
                  onPress={() => choose(badge)}
                  onLayout={(e) => {
                    const { x, width } = e.nativeEvent.layout;
                    setCenters((prev) => ({ ...prev, [badge.id]: x + width / 2 }));
                  }}
                  style={({ pressed }) => [
                    s.option,
                    items.length <= 4 &&
                      width >= 280 &&
                      fontScale <= 1.1 && { minWidth: Math.min(80, Math.floor((width - 18) / 4)) },
                    preview.id === badge.id && { borderColor: gold, backgroundColor: '#36566b' },
                    pressed && s.dim,
                  ]}
                >
                  <View aria-hidden style={s.art}>
                    <Swatch item={badge} />
                  </View>
                  <Text style={s.tag}>{equipped ? '✓ On' : label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Collections view={view} choose={choose} busy={busy} />
        </>
      )}
      {view && (
        <>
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
  page: { width: '100%', maxWidth: 490, alignSelf: 'center', gap: 7 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  hero: { backgroundColor: gold, paddingHorizontal: 9, borderRadius: 18 },
  coin: {
    fontWeight: '900',
    fontSize: 17,
    color: ink,
    borderWidth: 2,
    borderColor: ink,
    borderRadius: 15,
    textAlign: 'center',
    width: 28,
    lineHeight: 24,
  },
  earn: {
    minHeight: 48,
    flex: 1,
    flexDirection: 'row',
    alignContent: 'center',
    paddingVertical: 5,
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  chevron: {
    width: 8,
    height: 8,
    borderBottomWidth: 2,
    borderRightWidth: 2,
    borderColor: ink,
    transform: [{ rotate: '45deg' }],
  },
  up: { transform: [{ rotate: '225deg' }] },
  rules: { width: '100%', gap: 6, paddingBottom: 9 },
  rule: { fontSize: 14, fontWeight: '800', color: ink },
  note: { fontSize: 14, color: ink, flexShrink: 1 },
  light: { color: paper, fontSize: 15 },
  refresh: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  tabs: {
    backgroundColor: '#243e50',
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 3,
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
  section: { color: mint, fontWeight: '900', fontSize: 13, letterSpacing: 1 },
  status: { color: gold, fontSize: 15, fontWeight: '700' },
  remove: { ...actionTarget, padding: 5 },
  gallery: { gap: 6, flexGrow: 1, justifyContent: 'center' },
  option: {
    minWidth: 74,
    paddingHorizontal: 3,
    paddingBottom: 5,
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#36566b',
    backgroundColor: '#203746',
  },
  art: { height: 50, justifyContent: 'center', transform: [{ scale: 0.74 }] },
  tag: { fontSize: 13, fontWeight: '800', color: paper },
  card: { borderRadius: 21, backgroundColor: paper, overflow: 'hidden' },
  details: { paddingHorizontal: 13, paddingVertical: 8, gap: 5 },
  name: { fontSize: 20, fontFamily: 'Slab', color: ink },
  track: { height: 6, borderRadius: 4, backgroundColor: '#d3dad6', overflow: 'hidden' },
  action: {
    ...actionTarget,
    alignSelf: 'center',
    borderRadius: 15,
    backgroundColor: mint,
    paddingHorizontal: 12,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderColor: ink,
  },
  dim: { opacity: 0.72, transform: [{ translateY: 2 }] },
  label: { textAlign: 'center', fontSize: 14, fontWeight: '900', color: ink },
});
