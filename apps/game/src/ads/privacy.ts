// UMP can report REQUIRED before its privacy form has finished preloading.
// The pinned Android SDK says “being loading” and iOS says “being loaded”.
function preloading(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'privacy-options-form-error' &&
    'message' in error &&
    typeof error.message === 'string' &&
    /privacy options form is being load(?:ed|ing)\b/i.test(error.message)
  );
}

export async function showPrivacyChoices(
  show: () => Promise<unknown>,
  active: () => boolean,
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  const delays = [400, 1000, 1800];
  for (const delay of delays) {
    if (!active()) return false;
    try {
      await show();
      return true;
    } catch (error) {
      if (!preloading(error)) throw error;
      if (!active()) return false;
      await wait(delay);
    }
  }
  if (!active()) return false;
  await show();
  return true;
}
