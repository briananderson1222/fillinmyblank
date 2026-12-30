---
name: fimb-motion
description: Design and verify the Fill in my Blank Expo interface, card gestures, character animation and accessible feedback across mobile and web.
---
Consult docs/design/prototype.html for pacing, silhouette and color. Use the crown from docs/design/crown.svg. Show one prominent judging action, then answerable games and quiet waiting states. Optimize for a one-handed visit of a few seconds.

Size action buttons to their labels and icons. Use the shared `Button` or `Tool`, or spread `actionTarget` into custom controls. Keep a 48 × 48 minimum tap area, let labels grow vertically and group related actions in wrapping rows. Avoid stretching individual actions to fill a row. Reserve full-width tap areas for content such as playable cards, list items and settings rows. Verify short actions on narrow and wide layouts and test enlarged text for clipping.

Animate a selected answer in sentence context. Separate reversible selection from a confirmed server move. Reserve celebrations for real results and make replay side-effect-free. Honor reduced motion, readable dynamic text, screen-reader announcements and accessible touch targets. Close animations on unmount. Avoid timers that poll while idle.

Check long cards, empty or waiting circles, background/resume, stale commands and reduced motion. Test a narrow screen and both platform exports. Keep sound optional. Record frames on a representative device before claiming smooth playback. Compare bundle impact before adopting a rendering dependency.
