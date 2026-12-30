// Actions fit their content in a column and wrap within a narrow pane.
// Keep cards, list rows and segmented navigation on their own layout.
export const actionTarget = {
  alignSelf: 'flex-start',
  maxWidth: '100%',
  minWidth: 48,
  minHeight: 48,
  justifyContent: 'center',
} as const;
