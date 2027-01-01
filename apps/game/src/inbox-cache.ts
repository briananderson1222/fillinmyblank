import { QueryClient } from '@tanstack/react-query';
import type { Inbox } from '@fimb/contracts';

// One ephemeral client per signed-in guest. No tokens in query keys or persistence.
export function createInboxCache<T = Inbox>() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 120_000,
        retry: false,
        networkMode: 'always',
        // Keep the exact snapshot published by the read or move, including its profile identity.
        structuralSharing: false,
      },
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
    read(token: string, fetcher: () => Promise<T>, force = false) {
      activate(token);
      return client.fetchQuery({ queryKey, queryFn: fetcher, ...(force ? { staleTime: 0 } : {}) });
    },
    async accept(token: string, result: T, partial = false) {
      if (active !== token) return;
      await client.cancelQueries({ queryKey }, { silent: true });
      if (active !== token) return;
      // Updating one circle must not extend the freshness of all the other circles.
      const updatedAt = partial ? (client.getQueryState(queryKey)?.dataUpdatedAt ?? 0) : undefined;
      client.setQueryData<T>(queryKey, result, { updatedAt });
    },
    clear() {
      active = undefined;
      client.clear();
    },
  };
}
