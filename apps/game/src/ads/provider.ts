import { applicationId } from 'expo-application';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';
import { adRequest, supported, type Video } from './flow';
import { present } from './present';
import { showPrivacyChoices } from './privacy';

export const build =
  applicationId === 'com.fillinmyblank.game'
    ? supported(Constants.expoConfig?.extra?.rewarded, Platform.OS, __DEV__)
    : undefined;

let initialization: Promise<unknown> | undefined;

export async function privacy(signal: AbortSignal) {
  const { AdsConsent, AdsConsentPrivacyOptionsRequirementStatus } = await import('./sdk');
  if (signal.aborted) return;
  const info = await AdsConsent.requestInfoUpdate();
  if (
    signal.aborted ||
    AppState.currentState !== 'active' ||
    info.privacyOptionsRequirementStatus !== AdsConsentPrivacyOptionsRequirementStatus.REQUIRED
  )
    return false;
  return showPrivacyChoices(
    () => AdsConsent.showPrivacyOptionsForm(),
    () => !signal.aborted && AppState.currentState === 'active',
  );
}

export async function load(): Promise<Video> {
  const {
    AdsConsent,
    MobileAds,
    RewardedAd,
    TestIds,
    MaxAdContentRating,
    AgeRestrictedTreatment,
    AdEventType,
    RewardedAdEventType,
  } = await import('./sdk');
  return {
    async consent(signal) {
      await AdsConsent.requestInfoUpdate();
      if (signal.aborted || AppState.currentState !== 'active') return false;
      const info = await AdsConsent.loadAndShowConsentFormIfRequired();
      return info.canRequestAds === true;
    },
    async play(claim, config, signal) {
      const current = () =>
        !signal.aborted && AppState.currentState === 'active' && Date.now() < claim.expiresAt;
      if (!current()) throw new Error();
      const ads = MobileAds();
      await ads.setRequestConfiguration({
        maxAdContentRating: MaxAdContentRating.G,
        ageRestrictedTreatment:
          claim.treatment === 'teen'
            ? AgeRestrictedTreatment.TEEN
            : AgeRestrictedTreatment.UNSPECIFIED,
      });
      if (!current()) throw new Error();
      initialization ??= ads.initialize().catch((error) => {
        initialization = undefined;
        throw error;
      });
      await initialization;
      if (!current()) throw new Error();
      const ad = RewardedAd.createForAdRequest(...adRequest(config, claim, TestIds.REWARDED));
      return present(ad, { ...AdEventType, ...RewardedAdEventType }, signal, current);
    },
  };
}
