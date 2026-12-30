import type { ShopBadge } from '@fimb/contracts';

export const badges: ShopBadge[] = [
  { id: 'mint', name: 'Mint condition', price: 5, color: '#63ebc1', mark: 'HA' },
  { id: 'pop', name: 'Punchline', price: 10, color: '#ff9479', mark: '?!' },
  { id: 'orbit', name: 'Space cadet', price: 15, color: '#c0b2ff', mark: '✦' },
  { id: 'encore', name: 'Encore', price: 20, color: '#ffce46', mark: '★' },
  { id: 'sunny', name: 'Sunny side up', price: 5, color: '#ffb79c', mark: '☀' },
  { id: 'owl', name: 'Night owl', price: 10, color: '#c6c4ff', mark: 'OO' },
  { id: 'double', name: 'Double take', price: 20, color: '#92daff', mark: '×2' },
  { id: 'avatar-sprout', slot: 'avatar', name: 'Sprout', price: 5, color: '#63ebc1', mark: '' },
  { id: 'avatar-miso', slot: 'avatar', name: 'Miso', price: 10, color: '#ff9479', mark: '' },
  { id: 'avatar-sunny', slot: 'avatar', name: 'Sunny', price: 15, color: '#ffce46', mark: '' },
  { id: 'avatar-pipkin', slot: 'avatar', name: 'Pipkin', price: 20, color: '#c0b2ff', mark: '' },
  { id: 'ripple', slot: 'cardBack', name: 'Pool party', price: 5, color: '#63ebc1', mark: '' },
  { id: 'eclipse', slot: 'cardBack', name: 'Midnight sun', price: 10, color: '#c0b2ff', mark: '' },
  { id: 'sundae', slot: 'cardBack', name: 'Cherry on top', price: 15, color: '#ff9479', mark: '' },
];

const packs = [
  { id: 'detour', name: 'Scenic detour' },
  { id: 'snow-day', name: 'Snow day' },
];

// Stable, provider-independent product IDs. Never map a grant to coins or a gameplay rule.
export const products = [
  { id: 'detour-pack', kind: 'pack', packs: ['detour'] },
  { id: 'winter-pass', kind: 'pass', packs: ['snow-day'] },
  { id: 'club', kind: 'subscription', packs: ['detour', 'snow-day'] },
  { id: 'supporter', kind: 'unlock', packs: [] },
  { id: 'souvenir', kind: 'unlock', packs: [] },
];

export function accessiblePacks(active: string[]) {
  const ids = products.filter((p) => active.includes(p.id)).flatMap((p) => p.packs);
  return packs.filter((pack) => ids.includes(pack.id));
}
