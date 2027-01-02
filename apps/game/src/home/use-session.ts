import { useCallback, useEffect, useRef, useState } from 'react';
import { demoToken, demoPlayer, reviewUsername } from '../review';
import { linkedSlot } from '../identity/web-session';
import { useAdmin } from '../identity/use-admin';
import { resumeRedirect } from '../identity/redirect';
import { authorize } from '../identity/authorize';
import { AppState, Platform } from 'react-native';
import type {
  AvatarId,
  Challenge,
  ReviewerLogin,
  ReviewerErase,
  IdentityFinish,
  IdentityStart,
  DeleteProfile,
  Move,
  Profile,
  Session,
} from '@fimb/contracts';
import {
  enter,
  Expired,
  expiredMessage,
  homePage,
  joinGroup,
  load,
  loadHome,
  MissingRoute,
  onExpired,
  practice,
  readGuest,
  request,
  saveGuest,
  submit,
} from '../client';
import { forgetPortrait } from './portrait/store';
import { forgetPush } from '../activity/push';
import { createInboxCache } from '../inbox-cache';
import { type Snapshot, createHomeChecks, mergeCheck, updateGame } from './feed';

type Guest = { token: string; solo: boolean; view?: Snapshot };
type HomeCheck = { controller: AbortController; played: Set<string> };

// Membership changes, explicit reads and practice switches are exclusive. Moves in different
// groups can overlap. Each response belongs to the guest and circle that sent it.
export function useSession(onInvite: (code: string) => void) {
  const { challenge, resume: resumeAdmin, send: sendAdmin } = useAdmin();
  const [cache] = useState(() => createInboxCache<Snapshot>());
  const [checks] = useState(createHomeChecks);
  const current = useRef<Guest | undefined>(undefined);
  const [guest, setGuest] = useState<Guest>();
  const [rulesPlayer, setRulesPlayer] = useState<string>();
  const [initialized, setInitialized] = useState(false);
  const [saveSeat, setSaveSeat] = useState<'offer' | 'dismissed'>();
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState<{ message: string; automatic: boolean; offline: boolean }>();
  const [operation, setOperation] = useState<string>();
  const exclusive = useRef(false);
  const authorization = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => authorization.current?.abort(), []);
  const moves = useRef(new Map<string, string>());
  const [pending, setPending] = useState(new Map<string, string>());
  const pages = useRef<string[]>([]);
  const automatic = useRef<HomeCheck | undefined>(undefined);
  const cancelAutomatic = useCallback(() => {
    if (!automatic.current) return;
    automatic.current.controller.abort();
    automatic.current = undefined;
    void cache.cancel();
  }, [cache]);

  const publish = useCallback((next?: Guest) => {
    // Restore still handles visits and cursors when the cache returns the displayed snapshot.
    const previous = current.current;
    if (
      next?.view &&
      previous?.token === next.token &&
      previous.solo === next.solo &&
      previous.view === next.view
    )
      return;
    const old = previous?.view;
    const view = next?.view;
    if (
      Platform.OS === 'web' &&
      old &&
      'games' in old &&
      (!next || (view && 'games' in view && old.profile.id !== view.profile.id)) &&
      !location.search
    ) {
      // Never reopen another player's current page after sign-out or an account switch.
      history.replaceState(null, '', '/');
      document.title = 'Fill in my Blank';
    }
    current.current = next;
    if (next) setDeleted(false);
    setGuest(next);
  }, []);

  const clearGuest = useCallback(
    async (solo: boolean, previous = current.current?.token) => {
      cancelAutomatic();
      cache.clear();
      publish();
      pages.current = [];
      moves.current = new Map();
      setPending(new Map());
      if (!solo) forgetPortrait();
      await saveGuest(null, solo, previous);
      if (!solo) {
        setSaveSeat(undefined);
        setRulesPlayer(undefined);
      }
      if (!solo && !demoToken(previous)) await forgetPush().catch(() => {});
    },
    [cache, cancelAutomatic, publish],
  );

  const fail = useCallback(
    async (error: unknown, fromCheck = false) => {
      if (error instanceof Expired) {
        // Another reviewer signing in invalidates both this profile and its practice seat.
        const solo = !!current.current?.solo && !demoPlayer();
        await clearGuest(solo);
        // An expired practice session must not strand the underlying guest.
        const token = solo && (await readGuest());
        if (token) publish({ token, solo: false });
      }
      const message = error instanceof Error ? error.message : 'Please try again.';
      const automatic = fromCheck && !(error instanceof Expired);
      const offline = automatic && Platform.OS === 'web' && !navigator.onLine;
      // A background failure must never replace an unconfirmed move warning.
      setError((prior) =>
        automatic && prior && !prior.automatic ? prior : { message, automatic, offline },
      );
    },
    [clearGuest, publish],
  );

  useEffect(
    () =>
      onExpired((token) => {
        if (current.current?.token === token && !exclusive.current && !moves.current.size)
          void fail(new Expired(expiredMessage(token)));
      }),
    [fail],
  );
  const run = useCallback(
    async (job: () => Promise<void>, kind = 'refresh') => {
      if (exclusive.current || moves.current.size) return;
      cancelAutomatic();
      exclusive.current = true;
      setOperation(kind);
      // An incidental Shop check cannot resolve an unconfirmed move.
      if (kind !== 'equip') setError(undefined);
      try {
        await job();
      } catch (error) {
        await fail(error, kind === 'equip');
      } finally {
        exclusive.current = false;
        setOperation(undefined);
      }
    },
    [cancelAutomatic, fail],
  );

  const lastVisit = useRef(0);
  const restore = useCallback(
    async function restore(force: boolean, cursors: string[], check?: HomeCheck): Promise<void> {
      const signal = check?.controller.signal;
      const solo = await readGuest(true);
      const token = solo ?? (await readGuest());
      if (signal?.aborted) return;
      // Only an existing dashboard can refresh in the background. Restore a changed
      // account under the same exclusive lock as first launch.
      if (signal && token !== current.current?.token) return run(() => restore(force, []));
      if (token !== current.current?.token) setError(undefined);
      if (!token) {
        forgetPortrait();
        publish();
        cache.clear();
        pages.current = [];
        return;
      }
      const previous = current.current;
      if (previous?.token !== token) {
        cursors = [];
        publish({ token, solo: !!solo });
      }
      const cursor = cursors.at(-1);
      const displayed = previous?.token === token ? previous.view : undefined;
      const freshness = check && cache.freshness();
      let fetched = false;
      let view = await cache.read(
        token,
        async () => {
          fetched = true;
          if (solo || (displayed && !('games' in displayed))) return load(token);
          if (!displayed) return loadHome(token);
          const prior =
            check && cursor === pages.current.at(-1) && checks.canReuse(displayed, check.played)
              ? displayed
              : undefined;
          const fresh = await homePage(token, cursor, signal, prior);
          return check ? checks.snapshot(displayed, fresh, check.played) : fresh;
        },
        force,
      );
      if (signal?.aborted) return;
      if (check?.played.size) {
        // A scoped move can finish before or after this GET. Keep its circle
        // protected for the entire request, even after it leaves the pending map.
        const latest = current.current?.view;
        if (!latest || !('games' in latest) || !('games' in view)) return;
        view = mergeCheck(latest, view, check.played);
        cache.patch(token, view, freshness);
      }
      // A failed query invalidates its snapshot. Clear only its own alert after recovery.
      if (fetched) setError((prior) => (prior?.automatic ? undefined : prior));
      publish({ token, solo: !!solo, view });
      // Only foreground checks count as return visits. A Daily move can also reuse Home.
      if (
        'games' in view &&
        view.pilot &&
        (previous?.token !== token || (check && !force && Date.now() - lastVisit.current >= 900000))
      ) {
        lastVisit.current = Date.now();
        void request('activity/visit', token, {}).catch(() => {
          /* Visits never block play. */
        });
      }
      pages.current = cursors;
    },
    [cache, checks, publish, run],
  );

  const refresh = useCallback(
    (force = false, kind: 'refresh' | 'equip' = 'refresh') =>
      run(() => restore(force, pages.current), kind),
    [run, restore],
  );
  const autoRefresh = useCallback(
    async (force = false) => {
      if (automatic.current || exclusive.current || moves.current.size) return;
      const view = current.current?.view;
      if (!view || !('games' in view)) return refresh(force);
      const check = { controller: new AbortController(), played: new Set<string>() };
      automatic.current = check;
      try {
        await restore(force, pages.current, check);
      } catch (error) {
        if (!check.controller.signal.aborted && !check.played.size) await fail(error, true);
      } finally {
        if (automatic.current === check) automatic.current = undefined;
      }
    },
    [fail, refresh, restore],
  );
  const finish = useCallback(
    async (proof: IdentityFinish, token?: string) => {
      const result = await request<Session | undefined>('identity/finish', token, proof);
      if (proof.confirm === 'DELETE') {
        await clearGuest(false, token);
        setDeleted(true);
      } else if (result) {
        forgetPortrait();
        await saveGuest(result.token, false, token);
        await forgetPush().catch(() => {});
        await restore(true, []);
      }
    },
    [clearGuest, restore],
  );

  useEffect(() => {
    void run(async () => {
      if (Platform.OS === 'web') {
        try {
          const proof = await resumeRedirect(onInvite, resumeAdmin);
          if (proof) {
            setOperation('identity-finish');
            return await finish(proof, (await readGuest()) ?? undefined);
          }
        } catch (error) {
          // A canceled redirect should still reopen an existing guest.
          await restore(true, []);
          throw error;
        }
      }
      await restore(false, pages.current);
    }).finally(() => setInitialized(true));
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void autoRefresh();
    });
    return () => subscription.remove();
  }, [autoRefresh, run, restore, finish, onInvite, resumeAdmin]);
  useEffect(
    () => () => {
      cancelAutomatic();
      cache.clear();
    },
    [cache, cancelAutomatic],
  );

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const changed = (event: StorageEvent) => {
      if (
        (event.key === linkedSlot || event.key === null) &&
        current.current?.token.startsWith('id1.')
      ) {
        // Drop the previous account's private panels and outstanding callbacks.
        window.location.reload();
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  const start = (name: string, invite?: string, joined?: () => void) =>
    run(async () => {
      const session = await enter(name, invite);
      await saveGuest(session.token);
      joined?.();
      await restore(true, []);
      const profile = current.current;
      if (profile?.token === session.token && profile.view && 'games' in profile.view)
        setRulesPlayer(profile.view.profile.id);
    });
  const join = (invite: string, joined: () => void) =>
    run(async () => {
      if (!guest || guest.solo || guest.token !== current.current?.token) return;
      await joinGroup(guest.token, invite);
      joined();
      await restore(true, []);
    }, 'join');
  const soloGame = (botCount: number, dealt?: () => void) =>
    run(async () => {
      const session = await practice(botCount);
      await saveGuest(session.token, true);
      dealt?.();
      await restore(true, []);
    }, 'practice');
  const remove = (practice: boolean) =>
    run(async () => {
      if (
        !guest ||
        guest.solo !== practice ||
        guest.token !== current.current?.token ||
        (!practice && demoToken(guest.token))
      )
        return;
      const body: DeleteProfile = { confirm: practice ? 'DELETE PRACTICE' : 'DELETE' };
      try {
        await request('profile', guest.token, body, 'DELETE');
      } catch (error) {
        if (!practice || !(error instanceof Expired)) throw error;
      }
      await clearGuest(practice);
      if (practice) await restore(true, []);
      else setDeleted(true);
    }, 'delete');

  const identity = (
    provider: IdentityStart['provider'],
    intent: IdentityStart['intent'],
    signup?: { createIfMissing: true; invite?: string },
  ) =>
    run(async () => {
      if (demoPlayer() || guest?.solo || guest?.token !== current.current?.token) return;
      const controller = new AbortController();
      authorization.current = controller;
      const timer = setTimeout(() => controller.abort(), 300000);
      const platform =
        Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
      const start: IdentityStart = { provider, intent, platform };
      const proof = await authorize(
        () => request<Challenge>('identity/start', guest?.token, start),
        controller.signal,
        {
          intent,
          ...signup,
          admin: intent === 'signIn' || intent === 'link' ? challenge : undefined,
        },
      ).finally(() => {
        clearTimeout(timer);
        authorization.current = undefined;
      });
      if (controller.signal.aborted) return;
      setOperation('identity-finish');
      await finish(
        {
          ...proof,
          createIfMissing: signup?.createIfMissing,
          confirm: intent === 'erase' ? 'DELETE' : undefined,
        },
        guest?.token,
      );
    }, 'identity');

  async function play(move: Move, circleId?: string) {
    if (!guest || guest.token !== current.current?.token) return;
    const { token } = guest;
    if (circleId === undefined) {
      return run(async () => {
        const view = await submit(token, move);
        await cache.accept(token, view);
        publish({ ...guest, view });
      }, move.seat);
    }
    const inflight = moves.current;
    if (exclusive.current || inflight.has(circleId)) return;
    automatic.current?.played.add(circleId);
    inflight.set(circleId, move.seat);
    setPending(new Map(inflight));
    setError(undefined);
    try {
      const inbox = await submit(token, move, circleId);
      const latest = current.current?.view;
      if (moves.current !== inflight || !latest || !('games' in latest)) return;
      const view = updateGame(latest, circleId, inbox);
      publish({ ...guest, view });
      if (
        move.kind === 'play' &&
        !demoToken(token) &&
        view.pilot &&
        !view.profile.provider &&
        view.games.some((g) => g.circleId === circleId && g.mode === 'friends')
      ) {
        setSaveSeat((previous) => previous ?? 'offer');
      }
      if (automatic.current) cache.patch(token, view);
      else await cache.accept(token, view, true);
    } catch (error) {
      if (moves.current !== inflight) return;
      if (!demoToken(token) && error instanceof MissingRoute) {
        // Membership may have changed. Discard any older check and make the
        // next read authoritative without replaying the move or polling.
        cancelAutomatic();
        cache.clear();
        await fail(new Error('This game is unavailable. Refresh games to update your groups.'));
      } else await fail(error);
    } finally {
      inflight.delete(circleId);
      if (moves.current === inflight) setPending(new Map(inflight));
    }
  }

  return {
    guest,
    markOverride: checks.markOverride,
    rulesPlayer,
    setRulesPlayer,
    demo: demoToken(guest?.token),
    startDemo: (password: string) =>
      run(async () => {
        const username = reviewUsername(Platform.OS);
        if (
          current.current ||
          !username ||
          !initialized ||
          (await readGuest()) ||
          (await readGuest(true))
        )
          return;
        const login: ReviewerLogin = { username, password };
        const result = await request<Session>('review/start', undefined, login);
        await saveGuest(result.token);
        await restore(true, []);
      }, 'demo'),
    eraseReview: (password: string) =>
      run(async () => {
        if (
          !guest ||
          guest.solo ||
          guest.token !== demoPlayer() ||
          guest.token !== current.current?.token
        )
          return;
        const proof: ReviewerErase = { password, confirm: 'DELETE' };
        await request<void>('account', guest.token, proof);
        await clearGuest(false);
        setDeleted(true);
      }, 'delete'),
    exitDemo: () =>
      run(async () => {
        const player = demoPlayer();
        if (!player || !guest || !demoToken(guest.token) || guest.token !== current.current?.token)
          return;
        try {
          await request('exit', player, {});
        } catch {
          /* Even when offline, discard both review sessions on this device. */
        }
        await clearGuest(false);
      }, 'exit-demo'),
    admin: !!challenge,
    dismissAdmin: () => resumeAdmin(),
    continueAdmin: () =>
      run(async () => {
        const view = guest?.view;
        if (
          !guest ||
          guest.solo ||
          guest.token !== current.current?.token ||
          !guest.token.startsWith('id1.') ||
          !view ||
          !('games' in view) ||
          !view.profile.provider
        )
          return;
        await sendAdmin(guest.token);
      }, 'admin'),
    offerSave: saveSeat === 'offer',
    dismissSave: () => setSaveSeat('dismissed'),
    error: error?.message ?? '',
    offlineCheck: error?.offline ? error : undefined,
    operation,
    pending,
    busy: !!operation || pending.size > 0,
    identity,
    clearError: () => setError(undefined),
    sendEmail: (
      email: string,
      intent: IdentityStart['intent'],
      sent: (challenge: Challenge) => void,
    ) =>
      run(async () => {
        if (demoPlayer() || guest?.solo || guest?.token !== current.current?.token) return;
        const platform =
          Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
        const start: IdentityStart = { provider: 'email', email, intent, platform };
        sent(await request<Challenge>('identity/start', guest?.token, start));
      }, 'send-email'),
    verifyEmail: (
      challenge: Challenge,
      code: string,
      intent: IdentityStart['intent'],
      returnOnly?: boolean,
    ) =>
      run(async () => {
        if (demoPlayer() || guest?.solo || guest?.token !== current.current?.token) return;
        const { state, verifier } = challenge;
        await finish(
          {
            state,
            verifier,
            code,
            createIfMissing: intent === 'signIn' && !returnOnly ? true : undefined,
            confirm: intent === 'erase' ? 'DELETE' : undefined,
          },
          guest?.token,
        );
      }, 'identity-finish'),
    initialized,
    cancelIdentity: () => authorization.current?.abort(),
    signOut: () =>
      run(async () => {
        if (!guest || guest.solo || guest.token !== current.current?.token) return;
        await request('identity/sign-out', guest.token, {});
        await clearGuest(false);
      }, 'sign-out'),
    recover: (code: string) =>
      run(async () => {
        const { token } = await request<{ token: string }>('sessions/recover', undefined, { code });
        await saveGuest(token);
        await restore(true, []);
      }, 'recover'),
    saveProfile: (change: { name: string } | { avatar: AvatarId }) =>
      run(async () => {
        if (!guest || guest.solo || guest.token !== current.current?.token) return;
        const { token, view } = guest;
        const saved = await request<Profile>('profile', token, change, 'PATCH');
        // Keep the full restore after an unconfirmed move. Otherwise, recheck storage
        // and freshness under the edit lock, then patch and publish synchronously.
        if (
          view &&
          'games' in view &&
          !demoToken(token) &&
          !pages.current.length &&
          !error &&
          !(await readGuest(true)) &&
          (await readGuest()) === token &&
          current.current === guest &&
          cache.isFresh(token, view)
        ) {
          const next = checks.withProfile(view, saved);
          if (next) {
            cache.patch(token, next);
            publish({ ...guest, view: next });
            return;
          }
        }
        await restore(true, []);
      }, 'edit'),
    edit: (
      path: string,
      body?: unknown,
      method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
      done?: () => void,
    ) =>
      run(async () => {
        if (!guest || guest.solo || guest.token !== current.current?.token) return;
        await request(path, guest.token, body, method);
        done?.();
        await restore(true, []);
      }, 'edit'),
    start,
    join,
    soloGame,
    deleted,
    deleteAccount: () => remove(false),
    exitPractice: () => remove(true),
    refresh,
    autoRefresh,
    cancelAutomatic,
    play,
    previous: pages.current.length > 0,
    page: (cursor?: string) =>
      run(() => restore(true, cursor ? [...pages.current, cursor] : pages.current.slice(0, -1))),
  };
}
