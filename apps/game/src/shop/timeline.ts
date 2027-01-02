export const gift = {
  duration: 820,
  inputRange: [0, 0.14, 0.42, 0.67, 1],
  lift: [0, 3, -22, -9, -11],
  slide: [0, 0, -9, -5, -6],
  tilt: ['0deg', '5deg', '-30deg', '-10deg', '-16deg'],
  opacity: [0, 0, 1, 1, 0],
  scale: [0.35, 0.35, 1.2, 1, 0.6],
};

export function flight(n: number, coins: number) {
  const dx = (n - (coins - 1) / 2) * 19;
  return {
    dx,
    x: [0, 0, dx * 0.65, dx, -10],
    y: [0, 0, -17, -47 + Math.abs(dx) * 0.36, -74],
  };
}

export const preview = {
  duration: 310,
  inputRange: [0, 0.65, 1],
  zoom: (scale: number) => [scale * 0.77, scale * 1.07, scale],
  tilt: ['-14deg', '4deg', '0deg'],
  slide: [36, -3, 0],
  turn: ['19deg', '-5deg', '0deg'],
};
