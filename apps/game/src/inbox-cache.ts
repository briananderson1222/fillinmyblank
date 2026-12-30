import { QueryClient } from '@tanstack/react-query';
import type { Inbox } from '@fimb/contracts';

// One ephemeral client per signed-in guest. No tokens in query keys or persistence.
export function createInboxCache() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 15_000, gcTime: 120_000, retry: false, networkMode: 'always' },
    },
  });
  const queryKey = ['inbox'];
  let active: string | undefined;
  function activate(token: string) {
    if (active !== token) {
      client.clear();
      active = token;
    }
  }
  return {
    read(token: string, fetcher: () => Promise<Inbox>, force = false) {
      activate(token);
      return client.fetchQuery({ queryKey, queryFn: fetcher, ...(force ? { staleTime: 0 } : {}) });
    },
    async accept(token: string, result: Inbox) {
      if (active !== token) return;
      await client.cancelQueries({ queryKey });
      if (active === token) client.setQueryData(queryKey, result);
    },
    clear() {
      active = undefined;
      client.clear();
    },
  };
}
