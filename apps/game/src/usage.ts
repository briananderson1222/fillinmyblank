// Web only. Native builds never start a Google Analytics client.
export const available = false;
export const enabled = () => false;
export const subscribe = (_notify: () => void) => () => {};
export function toggleUsage() {}
