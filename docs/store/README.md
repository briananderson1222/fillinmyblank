# Fill in my Blank • mobile store kit

English (US) store drafts. Resolve the [privacy and account gaps](privacy.md#before-public-submission) and verify the actual release build and service before submitting. Use only the quoted fields as listing copy.

## App Store

**Name**

> Fill in my Blank

**Subtitle**

> A party game on your schedule

**Promotional text**

> Should the wedding budget go to a very persuasive pigeon or three olives in a trench coat? Your friends play the cards. You crown the winner.

**Keywords**

> cards,word,friends,funny,group,multiplayer,sentence,jokes,turn based,judge,humor,async

**Description**

> “We spent the entire wedding budget on ____.”
>
> A tiny parade? Three olives in a trench coat? If you posted the blank, you get the final say.
>
> Fill in my Blank is a card game for 3–8 friends who rarely have the same evening free. Start a private group and send the invite code to your friends. Everyone gets a blank to judge, so you can answer their prompts while the answers to yours come in.
>
> Pick one of three prompts. When the replies are ready, read each one in the sentence without seeing who played it. Crown your favorite to give the winner a star. Your next three prompts are ready right away.
>
> Playing someone else’s blank? Try each of your four cards in the sentence. Change your mind as often as you like before you send, or pass on this one.
>
> Play in several groups at once. Check back anytime to see who won.
>
> Want to try it solo first? Play a few rounds with Pip, Dot and the rest of the crew. Pick 2–7 bots. No invite needed.
>
> Internet access is required, including for practice.

## Google Play

**App name**

> Fill in my Blank

**Short description**

> Play funny cards with friends and judge the punchlines on your own schedule.

**Full description**

> “The museum just paid millions for ____.”
>
> You’ve got a haunted air fryer. Someone else might have the sound of a printer giving up. Which one belongs in a museum?
>
> In Fill in my Blank, you judge your own blank while your friends judge theirs. Start a private game for 3–8 players and share the invite code. Post a sentence over breakfast, play a friend’s blank at lunch and check back for the verdict after work.
>
> Play the room
>
> Each friend’s blank comes with a hand of four cards. Tap a card to read the whole sentence. Try another, send your favorite or pass.
>
> Pick the winner
>
> Choose one of three prompts for your own blank. The ballot hides who sent each answer. Crown the one that makes you laugh. The winner gets a star and you get fresh prompts immediately.
>
> Keep a few games going
>
> Use one profile to play in several groups. Check back whenever you have a minute to see which blanks are ready.
>
> Try a practice round
>
> Meet Pip, Dot and the rest of the crew. Pick 2–7 bots. They’ll answer your blanks and judge your cards in a separate solo game so you can try both sides right away. No invite or nickname needed.
>
> All modes require an internet connection.

## Artwork

| File                                                | Use                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [icon.png](../../apps/game/assets/icon.png)         | Expo and App Store source, 1024 × 1024 RGB, full bleed                                        |
| [adaptive.png](../../apps/game/assets/adaptive.png) | Android foreground, 1024 × 1024 RGBA, centered inside the 66 dp safe circle on a 108 dp layer |
| [splash.png](../../apps/game/assets/splash.png)     | Centered launch artwork, 1024 × 1024 RGBA                                                     |
| [play-icon.png](play-icon.png)                      | Play listing icon, 512 × 512 RGBA with opaque pixels                                          |
| [play-feature.png](play-feature.png)                | Play feature graphic, 1024 × 500 RGB                                                          |

Use mint `#63EBC1` for the adaptive and splash backgrounds. Keep the splash square and contained. Check the launch mask and launcher crops on the target devices. The stores apply their own icon masks. See [Play asset guidance](https://support.google.com/googleplay/android-developer/answer/9866151).

From the repository root, use Node 24, `npm ci` and HarfBuzz with `hb-view` on PATH (rendered with 15.2.0). Run `node docs/store/art.mjs` to rebuild all five PNGs or append `--check` to compare them byte for byte and test dimensions, alpha channels and adaptive bounds. For exact comparisons use the same rasterizer and HarfBuzz versions. The script uses the lockfile’s development copy of Sharp, the [original mascot](../design/crown.svg), hand-drawn lettering and the app’s [Alfa Slab One](../design/AlfaSlabOne-OFL.txt).

## Review and capture

- On a clean install, choose **Practice with 4 bots**. Post a blank as **You**, preview the replies and crown one. Switch to **Pip** or **Dot**, try a card and send it. Exit practice to reach the nickname and invite fields. This path exercises both roles without private credentials.
- For friend play, use three separate test profiles. One starts a game and shares the code from **Profile & invites** privately. The others join before anyone posts. Refresh between turns. Arrange reviewer access separately if the release service is restricted.
- Capture real screens on each required device size with synthetic test data. Suggested sequence is a card preview, an anonymous ballot, then a genuine verdict. Exclude invite and recovery codes, identifiers, notifications, real names and unrevealed answer ownership. Screenshots and native configuration are separate from this kit.
