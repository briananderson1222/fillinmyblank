export const store = 'stripe';
export async function native(): Promise<never> {
  throw new Error('Native store unavailable');
}
