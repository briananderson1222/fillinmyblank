// Keep this entry point free of schema dependencies for the native picker.
// Append only. Seat order identifies the character in saved practice games.
export const botNames = ['Pip', 'Dot', 'Kit', 'Ace', 'Bea', 'Max', 'Lou'] as const;
export const minBotCount = 2;
export const defaultBotCount = 4;
export const maxBotCount = botNames.length;
