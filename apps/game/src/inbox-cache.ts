import { QueryCache, QueryClient } from '@tanstack/react-query';
import type { Inbox } from '@fimb/contracts';

// One ephemeral client per signed-in guest. No tokens in query keys or persistence.
export function createInboxCache<T = Inbox>() {
  const staleTime = 15_000;
  // Bound freshness by elapsed time even if the device clock moves backward.
  let deadline = 0;
  function renew() {
    deadline = performance.now() + staleTime;
  }
  const queries = new QueryCache({ onSuccess: renew });
  const client = new QueryClient({
    queryCache: queries,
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
  const freshness = () => ({ updatedAt: updatedAt(), deadline });
  function currentQuery() {
    const query = queries.find<T>({ queryKey });
    // Even staleTime: 0 can hit a future-dated snapshot on a forced read.
    if (query && (query.state.dataUpdatedAt > Date.now() || performance.now() >= deadline))
      query.invalidate();
    return query;
  }
  // Patch without extending freshness or canceling a read that can merge other circles.
  function patch(token: string, result: T, age = freshness()) {
    if (active !== token) return;
    deadline = age.deadline;
    client.setQueryData<T>(queryKey, result, { updatedAt: age.updatedAt });
  }
  return {
    cancel,
    updatedAt,
    freshness,
    patch,
    isFresh(token: string, displayed: T) {
      const query = currentQuery();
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
      currentQuery();
      return client.fetchQuery({ queryKey, queryFn: fetcher, ...(force ? { staleTime: 0 } : {}) });
    },
    async accept(token: string, result: T, partial = false) {
      if (active !== token) return;
      await cancel();
      if (active !== token) return;
      if (partial) patch(token, result);
      else {
        renew();
        client.setQueryData<T>(queryKey, result);
      }
    },
    clear() {
      active = undefined;
      client.clear();
    },
  };
}
