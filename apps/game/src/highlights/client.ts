import type {
  Highlight,
  HighlightAction,
  HighlightResponse,
  ShareCard,
  ShopProducts,
} from '@fimb/contracts';

export type HighlightsRequest = (
  path: string,
  body?: HighlightAction,
) => Promise<HighlightResponse | ShopProducts>;

// Supply the current session's authenticated /v1 transport. Only server
// responses can populate history or produce a card. Never persist this state.
export function highlightsClient(circleId: string, request: HighlightsRequest) {
  const path = `games/${encodeURIComponent(circleId)}/highlights`;
  const pending = new Set<string>();
  return {
    async souvenir() {
      try {
        // Older servers ignore the projection and include products in the full shop.
        const shop = await request('shop?view=products');
        if ('products' in shop && Array.isArray(shop.products))
          return shop.products.includes('souvenir');
      } catch {
        // A missing or unavailable shop must leave the free postcard usable.
      }
      return undefined;
    },
    async history() {
      const result = await request(path);
      if ('rounds' in result) return result;
      throw new Error('Missing results');
    },
    async read() {
      return (await this.history()).rounds;
    },
    async change(round: Highlight, action: Exclude<HighlightAction, { kind: 'preview' }>) {
      if (pending.has(round.roundId)) return;
      if (
        action.kind === 'react' &&
        ![round.winner, ...round.others].some(
          (reply) => reply.id === action.answer && reply.canReact,
        )
      )
        return;
      pending.add(round.roundId);
      try {
        const result = await request(`${path}/${round.roundId}`, action);
        if ('round' in result && result.round.roundId === round.roundId) return result.round;
        throw new Error('Round unavailable');
      } finally {
        pending.delete(round.roundId);
      }
    },
    async preview(round: Highlight, optIn = false): Promise<ShareCard> {
      const includeLine = optIn && round.canPreviewLine;
      const result = await request(`${path}/${round.roundId}`, { kind: 'preview', includeLine });
      if (!('preview' in result)) throw new Error('Preview unavailable');
      const card = result.preview;
      if (
        !includeLine ||
        card.redacted !== false ||
        card.prompt !== round.prompt ||
        card.card !== round.winner.card
      )
        return { redacted: true };
      return { redacted: false, prompt: card.prompt, card: card.card };
    },
  };
}
