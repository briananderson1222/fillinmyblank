import type { RewardedClaim, RewardedStatus } from '@fimb/contracts';

export type Build = { mode: 'test' } | { mode: 'live'; platform: string; unit: string };
export type OfferProps = {
  token: string;
  supporter: boolean;
  refresh: () => Promise<void>;
  disabled: boolean;
};

export function supported(build: Build | undefined, platform: string, development: boolean) {
  if (platform !== 'ios' && platform !== 'android') return;
  if (build?.mode === 'test') return build;
  if (
    !development &&
    build?.mode === 'live' &&
    build.platform === platform &&
    /^ca-app-pub-(?!3940256099942544)\d{16}\/\d{10}$/.test(build.unit)
  )
    return build;
}

type Request = <T>(path: string, token: string, payload?: object) => Promise<T>;

export function rewards(request: Request, token: string, platform: string) {
  const query = `?platform=${platform}&review=1`;
  return {
    status: () => request<RewardedStatus>(`ads/status${query}`, token),
    claim: () => request<RewardedClaim | undefined>(`ads/claim${query}`, token, {}),
  };
}
type Api = ReturnType<typeof rewards>;

export async function automaticCredit(
  api: Api,
  signal: AbortSignal,
  refresh: OfferProps['refresh'],
) {
  const status = await api.status();
  if (signal.aborted || status.claimed !== false || status.eligible !== false) return;
  // Only a 204 confirms the supporter path. Never load an ad on entitlement drift.
  if ((await api.claim()) === undefined && !signal.aborted) await refresh();
}

export function available(status: RewardedStatus, build: Build) {
  return (
    status.mode === build.mode &&
    (status.treatment === 'adult' || status.treatment === 'teen') &&
    status.eligible === true &&
    status.claimed === false &&
    Number.isSafeInteger(status.coins) &&
    status.coins > 0 &&
    Number.isSafeInteger(status.resetsAt) &&
    status.resetsAt > Date.now()
  );
}

export function adRequest(build: Build, claim: RewardedClaim, demoUnit: string) {
  return [
    build.mode === 'test' ? demoUnit : build.unit,
    {
      requestNonPersonalizedAdsOnly: true,
      serverSideVerificationOptions: { customData: claim.claim },
    },
  ] as const;
}

export type Video = {
  consent: (signal: AbortSignal) => Promise<boolean>;
  play: (claim: RewardedClaim, build: Build, signal: AbortSignal) => Promise<boolean>;
};

// Called only on an explicit tap. A fresh status protects a long-open shop and
// the claim rechecks entitlement after the consent form.
export async function watch(
  api: Api,
  build: Build,
  offer: RewardedStatus,
  signal: AbortSignal,
  load: () => Promise<Video>,
) {
  const status = await api.status();
  if (
    signal.aborted ||
    !available(status, build) ||
    status.treatment !== offer.treatment ||
    status.coins !== offer.coins ||
    status.resetsAt !== offer.resetsAt
  )
    return 'changed';
  const video = await load();
  if (signal.aborted || !(await video.consent(signal)) || signal.aborted) return 'blocked';
  if (!available(status, build)) return 'changed';
  const claim = await api.claim();
  if (
    !claim ||
    claim.treatment !== status.treatment ||
    signal.aborted ||
    typeof claim.claim !== 'string' ||
    !claim.claim.trim() ||
    typeof claim.adUnit !== 'string' ||
    !claim.adUnit.trim() ||
    !available(status, build) ||
    !Number.isSafeInteger(claim.expiresAt) ||
    claim.expiresAt <= Date.now() ||
    (build.mode === 'live' && claim.adUnit !== build.unit)
  )
    return 'changed';
  return (await video.play(claim, build, signal)) ? 'pending' : 'closed';
}
