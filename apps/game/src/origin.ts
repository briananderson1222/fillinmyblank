export const origin =
  process.env.EXPO_PUBLIC_API_URL ??
  (__DEV__ ? 'http://127.0.0.1:8787' : 'https://api.fillinmyblank.com');
