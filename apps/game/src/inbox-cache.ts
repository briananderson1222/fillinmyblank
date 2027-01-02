import { QueryClient } from '@tanstack/react-query';
import type { Inbox } from '@fimb/contracts';

// One ephemeral client per signed-in guest. No tokens in query keys or persistence.
export function createInboxCache<T = Inbox>() {
  const staleTime = 15_000;
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime,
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
  const cancel = () => client.cancelQueries({ queryKey }, { silent: true });
  const updatedAt = () => client.getQueryState(queryKey)?.dataUpdatedAt ?? 0;
  // Patch without extending freshness or canceling a read that can merge other circles.
  function patch(token: string, result: T, timestamp = updatedAt()) {
    if (active !== token) return;
    client.setQueryData<T>(queryKey, result, { updatedAt: timestamp });
  }
  return {
    cancel,
    updatedAt,
    patch,
    isFresh(token: string, displayed: T) {
      const query = client.getQueryCache().find<T>({ queryKey });
      return (
        active === token &&
        query !== undefined &&
        query.state.data === displayed &&
        query.state.fetchStatus === 'idle' &&
        !query.isStaleByTime(staleTime)
      );
    },
    read(token: string, fetcher: () => Promise<T>, force = false) {
      activate(token);
      return client.fetchQuery({ queryKey, queryFn: fetcher, ...(force ? { staleTime: 0 } : {}) });
    },
    async accept(token: string, result: T, partial = false) {
      if (active !== token) return;
      await cancel();
      if (active !== token) return;
      if (partial) patch(token, result);
      else client.setQueryData<T>(queryKey, result);
    },
    clear() {
      active = undefined;
      client.clear();
    },
  };
}
