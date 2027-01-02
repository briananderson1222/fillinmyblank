// Linear fractions of one reveal, shared by Animated and the browser.
export const duration = 1220;
export const jump = {
  inputRange: [0, 0.19, 0.36, 0.52, 0.66, 1],
  translateY: [0, 7, -18, 3, -2, 0],
  rotate: ['-6deg', '-14deg', '12deg', '-6deg', '3deg', '0deg'],
  scale: [0.85, 0.76, 1.16, 0.95, 1.04, 1],
};
export const pop = {
  inputRange: [0, 0.23, 0.38, 0.49, 1],
  outputRange: [0.85, 0.85, 1.08, 1, 1],
};
export const show = { inputRange: [0, 0.22, 0.31, 1], outputRange: [0, 0, 1, 1] };
export const flip = {
  inputRange: [0, 0.21, 0.42, 0.54, 1],
  outputRange: ['75deg', '75deg', '-6deg', '0deg', '0deg'],
};
export const perspective = 700;
export const fade = {
  inputRange: [0, 0.22, 0.31, 0.72, 1],
  outputRange: [0, 0, 1, 1, 0],
};
export function flight(x: number, y: number) {
  return {
    drift: { inputRange: [0, 0.22, 0.56, 1], outputRange: [0, 0, x, x * 1.18] },
    lift: {
      inputRange: [0, 0.22, 0.41, 0.57, 0.75, 1],
      outputRange: [0, 0, y * 0.84, y, y + 22, y + 101],
    },
    degrees: x > 0 ? 510 : -440,
  };
}
