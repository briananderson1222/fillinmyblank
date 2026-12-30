import { actionTarget } from '../action-target';
import type { BillingAction, BillingOptions, BillingProduct, BillingResult } from '@fimb/contracts';
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { request } from '../client';
import { gameOrigin } from '../social/game-origin';
import { CardBack } from '../shop/skins';
import { hosted, manage, native, prices, store } from './store';

type Props = {
  token: string;
  mode: 'live' | 'sandbox';
  owned: string[];
  disabled: boolean;
  run: (action: (current: () => boolean) => Promise<string>) => void;
};
const names = {
  'detour-pack': 'Scenic Detour pack',
  'winter-pass': 'Winter Pass',
  club: 'Club membership',
  supporter: 'Supporter',
  souvenir: 'Souvenir',
};

function detail(product: BillingProduct, endsAt?: number) {
  switch (product) {
    case 'supporter':
      return 'Play ad-free and get the daily ad reward automatically. One-time purchase.';
    case 'souvenir':
      return 'Frame your winning postcards with three animated designs. One-time purchase.';
    case 'club':
      return 'Includes Scenic Detour & Snow Day packs. Renews monthly until you cancel in the store where you subscribed.';
    case 'winter-pass':
      return endsAt
        ? `Play Snow Day through ${new Date(endsAt).toLocaleString()}. One-time purchase. Doesn’t renew.`
        : 'Season dates unavailable.';
    case 'detour-pack':
      return 'Road trip mishaps and roadside oddities. One-time purchase, yours to keep.';
  }
}

export function Billing({ token, mode, owned, disabled, run }: Props) {
  const [settings, set] = useState<{
    options: BillingOptions;
    labels: Record<string, string>;
    controller: AbortController;
  }>();
  const path = `billing/${store}`;
  const test = mode === 'sandbox';
  useEffect(() => {
    const controller = new AbortController();
    set(undefined);
    request<BillingOptions>(path, token)
      .then(async (options) => {
        if (controller.signal.aborted || (options.mode ?? 'sandbox') !== mode) return;
        const labels = store === 'play' && test ? {} : await prices(options).catch(() => ({}));
        if (!controller.signal.aborted) set({ options, labels, controller });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [path, token, mode, test]);
  if (!settings) return null;
  const { options, labels, controller } = settings;
  const send = (action: BillingAction) => request<BillingResult>(path, token, action);
  function start(product?: BillingProduct | 'manage') {
    run(async (current) => {
      if (!current() || controller.signal.aborted) return '';
      // Recheck identity, mode and catalog before presenting a payment sheet after a long visit.
      if (product && product !== 'manage') {
        const latest = await request<BillingOptions>(path, token);
        const before = options.offers.find((o) => o.product === product);
        const after = latest.offers.find((o) => o.product === product);
        if (!current() || controller.signal.aborted) return '';
        if (
          latest.binding !== options.binding ||
          latest.appId !== options.appId ||
          (latest.mode ?? 'sandbox') !== mode ||
          !before ||
          !after ||
          before.sku !== after.sku ||
          before.endsAt !== after.endsAt ||
          before.price?.amount !== after.price?.amount ||
          before.price?.currency !== after.price?.currency
        )
          return 'Store details changed. Reopen the shop before you buy.';
      }
      if (store === 'stripe' && product) {
        await hosted(product, send, current);
        return 'Opening secure checkout…';
      }
      if (product === 'manage') {
        await manage();
        return 'Manage your membership in your app store settings.';
      }
      let failed = false;
      if (!product) {
        try {
          let cursor: string | undefined;
          do {
            const page: BillingResult = await send({ kind: 'restore', cursor });
            if ('url' in page) throw new Error();
            if (page.failed) failed = true;
            cursor = page.next;
          } while (cursor && current());
        } catch {
          failed = true;
        }
      }
      if (store !== 'stripe' && current()) {
        await native(
          options,
          product,
          async (reference, subscription) => {
            const result = await send({ kind: 'verify', reference, subscription });
            if (!('checked' in result) || !result.checked) throw new Error();
          },
          current,
          controller.signal,
        );
      }
      return failed
        ? 'Couldn’t verify every purchase. Try tapping Restore again.'
        : 'All caught up! Your purchases are up to date.';
    });
  }
  function button(label: string, product?: BillingProduct | 'manage') {
    return (
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={() => start(product)}
        style={({ pressed }) => [s.button, (pressed || disabled) && s.dim]}
      >
        <Text style={s.label}>{label}</Text>
      </Pressable>
    );
  }
  function link(label: string, url: string) {
    return (
      <Pressable
        accessibilityRole="link"
        style={s.link}
        onPress={() =>
          run(async () => {
            await Linking.openURL(url);
            return '';
          })
        }
      >
        <Text style={s.copy}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={s.box}>
      <Text accessibilityRole="header" style={s.title}>
        {test ? 'Test store · Sandbox only' : 'Packs and extras'}
      </Text>
      <Text style={s.copy}>
        {test
          ? store === 'play'
            ? 'Restore existing Google Play test purchases.'
            : 'Use test payments only.'
          : 'The base game stays free. Card packs are shared with your groups. Extras are just for you.'}
      </Text>
      {!(store === 'play' && test) &&
        options.offers.map(({ product, sku, endsAt }) => {
          const price = labels[sku];
          const active = owned.includes(product);
          const club = product === 'club';
          const shared = product === 'detour-pack' || product === 'winter-pass';
          return (
            <View style={s.card} key={product}>
              <View style={s.row}>
                {club || shared ? (
                  <CardBack id={club ? 'sundae' : endsAt ? 'eclipse' : 'ripple'} />
                ) : (
                  <View aria-hidden style={[s.stamp, product === 'souvenir' && s.frame]}>
                    <Text style={s.symbol}>{product === 'supporter' ? '♥' : '★'}</Text>
                  </View>
                )}
                <View style={s.description}>
                  <Text style={s.name}>{names[product]}</Text>
                  <Text style={s.detail}>{detail(product, endsAt)}</Text>
                </View>
              </View>
              {active ? (
                <Text style={s.label}>Active ✓</Text>
              ) : shared && owned.includes('club') ? (
                <Text style={s.label}>Included with Club</Text>
              ) : !price ? (
                <Text style={s.detail}>Couldn’t load the price. Reopen the shop to try again.</Text>
              ) : (
                button(
                  `${test ? 'Test' : 'Get'} ${names[product]} · ${price}${club ? ' / month' : ''}`,
                  product,
                )
              )}
            </View>
          );
        })}
      {button(test ? 'Restore test purchases' : 'Restore purchases')}
      {options.offers.some((o) => o.product === 'club') &&
        (store !== 'stripe' || options.canManage) &&
        button('Manage membership', 'manage')}
      {!test && (
        <View style={s.row}>
          {link('Privacy policy', `${gameOrigin(process.env.EXPO_PUBLIC_API_URL)}/privacy.html`)}
          {store === 'apple' &&
            link(
              'Terms of use',
              'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/',
            )}
        </View>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  box: { gap: 10, paddingVertical: 12 },
  title: { fontFamily: 'Slab', fontSize: 20, color: gold },
  copy: { fontSize: 16, color: paper },
  card: {
    gap: 12,
    backgroundColor: paper,
    borderRadius: 16,
    padding: 14,
    borderBottomWidth: 5,
    borderColor: '#c8bdab',
  },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  description: { flexBasis: 130, flexGrow: 1, gap: 6 },
  stamp: {
    width: 50,
    minHeight: 50,
    borderRadius: 25,
    borderWidth: 2,
    borderColor: ink,
    backgroundColor: '#ff9479',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { borderRadius: 6, backgroundColor: gold, borderWidth: 4 },
  symbol: { fontSize: 24, color: ink },
  name: { fontFamily: 'Slab', fontSize: 17, color: ink },
  detail: { color: ink, fontSize: 15 },
  link: { ...actionTarget, padding: 5 },
  button: {
    ...actionTarget,
    backgroundColor: mint,
    borderRadius: 14,
    padding: 12,
  },
  label: { textAlign: 'center', fontSize: 16, fontWeight: '900', color: ink },
  dim: { opacity: 0.6 },
});
