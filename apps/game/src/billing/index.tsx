import type { BillingAction, BillingOptions, BillingProduct, BillingResult } from '@fimb/contracts';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ink, mint, paper } from '../card-motion';
import { request } from '../client';
import { native, store } from './store';

type Props = {
  token: string;
  disabled: boolean;
  run: (action: (current: () => boolean) => Promise<string>) => void;
};

export function Billing({ token, disabled, run }: Props) {
  const [options, set] = useState<BillingOptions>();
  const path = `billing/${store}`;
  useEffect(() => {
    let active = true;
    set(undefined);
    request<BillingOptions>(path, token)
      .then((value) => {
        if (active) set(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [path, token]);
  if (!options) return null;
  const send = (action: BillingAction) => request<BillingResult>(path, token, action);
  function start(product?: BillingProduct) {
    if (!options) return;
    const settings = options;
    run(async (current) => {
      if (store === 'stripe' && product === 'detour-pack') {
        const result = await send({ kind: 'checkout', product });
        if (!('url' in result) || new URL(result.url).origin !== 'https://checkout.stripe.com')
          throw new Error();
        if (current()) window.location.assign(result.url);
        return 'Opening Stripe sandbox…';
      }
      let failed = false;
      if (!product) {
        let cursor: string | undefined;
        do {
          const page: BillingResult = await send({ kind: 'restore', cursor });
          if ('url' in page) throw new Error();
          if (page.failed) failed = true;
          cursor = page.next;
        } while (cursor && current());
      }
      if (store !== 'stripe' && current()) {
        await native(
          settings,
          product,
          async (reference, subscription) => {
            const result = await send({ kind: 'verify', reference, subscription });
            if (!('checked' in result) || !result.checked) throw new Error();
          },
          current,
        );
      }
      return failed
        ? 'Some purchases couldn’t be checked. Try restoring again.'
        : 'Checked purchases. Active packs are shown below.';
    });
  }
  function button(label: string, product?: BillingProduct) {
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        disabled={disabled}
        onPress={() => start(product)}
        style={({ pressed }) => [s.button, (pressed || disabled) && s.dim]}
      >
        <Text style={s.label}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={s.box}>
      <Text accessibilityRole="header" style={s.title}>
        Test store · Sandbox only
      </Text>
      <Text style={s.copy}>
        {store === 'play'
          ? 'Restore existing Google Play test purchases.'
          : store === 'stripe'
            ? 'Use Stripe test cards only. Return to the shop and restore to check your packs.'
            : 'Use your Apple sandbox account only. Confirm the test price in StoreKit.'}
      </Text>
      {store !== 'play' &&
        options.offers.map((o) =>
          button(
            o.product === 'club' ? 'Test Club subscription' : 'Test Scenic detour pack',
            o.product,
          ),
        )}
      {button('Restore test purchases')}
    </View>
  );
}
const s = StyleSheet.create({
  box: { gap: 10, paddingVertical: 12 },
  title: { fontFamily: 'Slab', fontSize: 18, color: mint },
  copy: { fontSize: 16, color: paper },
  button: {
    minHeight: 48,
    justifyContent: 'center',
    backgroundColor: mint,
    borderRadius: 14,
    padding: 12,
  },
  label: { textAlign: 'center', fontSize: 16, fontWeight: '900', color: ink },
  dim: { opacity: 0.6 },
});
