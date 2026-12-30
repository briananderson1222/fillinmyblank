# What should players pay for?

**Start with one pack that the whole group can play.** Keep every turn free, including the next blank after a verdict. Test whether friends come back to use a pack together before adding a subscription or an ad network. Prices below are US test ideas. Display the store’s localized price before purchase.

## What’s in the game

The [reward rules](../packages/engine/src/progression/index.ts) pay 2 Laugh Coins and 100 XP for entering Daily Blank once per UTC day. No vote or win is required. Answering three blanks in a day earns another 5 coins. Crowning three winners in a Monday–Sunday UTC week earns 20. Practice and games with computer players earn no coins.

Level 5 earns Hall of Fame. Each 250 XP after that adds an Encore. Five ribbons repeat every 3 rounds with reactions, 7 Daily entries, 10 verdicts, 25 answers or 10 wins respectively. Each keeps its original ID and shows the highest edition plus progress to the next one. This uses existing XP-eligible totals, gives returning players credit and does not increase the weekly coin supply.

The [shop catalog](../apps/api/src/shop/catalog.ts) has 14 permanent pins, sidekicks and card backs priced at 5–20 coins, **165 coins in total**. Three days of Daily Blank alone cover a first 5-coin pin. Completing every goal earns 7 × (2 + 5) + 20 = 69 coins per week. That covers the collection in about 2.4 weeks at the maximum earning rate.

[Billing](billing.md) supports a permanent pack, a fixed season and a monthly Club. Live sales need separate approval and testing. The current catalog has no cash cosmetics, coin sales, ad removal or rewarded ads.

## What to test first

1. **Scenic Detour · $1.99 once.** Preview two sample jokes. The pack includes [61 prompts and 246 answers](../packages/engine/src/packs/detour.json). One owner brings the theme to every eligible group they play in. Show “Available at this table” when someone already owns it. Explain when sharing ends. Keep dealt cards intact. This borrows the single-buyer model from [Jackbox](https://www.jackboxgames.com/blog/meet-jackbox-games-the-party-games-everyone-can-play).
2. **A souvenir from a win.** Let players spend 15 coins to frame a favorite winning line as a postcard. Try a $0.99 permanent set of three animated frames with an exact preview. Apply cosmetics only after the reveal. Respect reduced motion and existing sharing permissions. Add new designs before selling currency.
3. **Weekend special.** Rotate a free sample of Snow Day into friend games. Let the host opt in and show the end date. Keep Daily and matchmaking on the free deck. Defer Club until there’s a dependable schedule of new material. Never sell votes, extra cards, rerolls, XP, better odds or faster access to a judge.

## If we introduce ads

[Words With Friends 2](https://zyngasupport.helpshift.com/hc/en/63-words-with-friends-2/faq/14918-how-do-ads-free-works/) sells 30 days without banners or between-move ads. [Tetris Mobile](https://playstudios.helpshift.com/hc/en/16-tetris-mobile/faq/3357-how-do-i-remove-ads/) keeps optional videos after ad removal. [Hay Day](https://support.supercell.com/hay-day/en/articles/daily-rewards.html) lets recent buyers take Movie Ticket rewards without watching. That last idea fits our short turns.

If the catalog grows, test alternate ways to earn the existing 2-coin Daily Blank bonus. Keep the inbox, table and reveal clear. A proposed **$3.99 one-time supporter upgrade** includes a distinctive card back and removes all ad offers permanently. Sell it only when those offers exist.

| Player choice               | Shop action                   | Maximum per full week |
| --------------------------- | ----------------------------- | --------------------: |
| Base challenges only        | Skip the bonus                |              55 coins |
| Earn the bonus through play | Enter Daily Blank for 2 coins |              69 coins |
| Choose a rewarded video     | Watch one ad for 2 coins      |              69 coins |
| Own the upgrade             | Claim 2 coins, no video       |              69 coins |

All three ways to get the bonus share one daily limit across devices, purchases and restores. Keep the play option available even if someone skips a video, declines tracking or has no ads available. No ad SDK initialization for owners or until eligibility and consent are resolved.

At an **illustrative** $10 per thousand paid impressions, 100 daily players × 20% choosing one impression × 30 days earns about $6 monthly before costs. Use measured revenue, completion rates and repeat play to decide whether to proceed. Stop if fewer players return for their next turn.

## Before switching anything on

- Apple permits incentivized ad viewing. Use age-appropriate creative, in-app targeting information, obvious dismissal and a report option. Never reward tracking permission. Require ATT authorization before tracking. Use native IAP for digital unlocks, restore permanent purchases and preserve any future purchased currency without expiration. [App Review Guidelines §§2.5.18, 3.1.1, 3.2.2(x), 5.1.2](https://developer.apple.com/app-store/review/guidelines/)
- Play allows [explicitly chosen rewarded ads](https://support.google.com/googleplay/android-developer/answer/12271244?hl=en). Use [Play Billing](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en) for digital goods including ad removal under the standard rules. Use [non-consumables](https://developer.android.com/google/play/billing/one-time-products) for permanent unlocks. Keep Stripe on web. Review regional exceptions separately.
- [AdMob](https://support.google.com/admob/answer/7313578) requires a clear offer before each video, a real choice, dismissal and delivery of the promised reward. Restrict coins to personal, nontransferable in-game items. Review [consent](https://support.google.com/admob/answer/13554116?hl=en), [audience eligibility](https://support.google.com/googleplay/android-developer/answer/9893335?hl=en), [Play’s ads declaration](https://support.google.com/googleplay/android-developer/answer/9859455) and [privacy disclosures](store/privacy.md) before adding an SDK.
- Extend verified receipts for personal ownership. Test sandbox purchases, refunds and second-device restore. Reserve a single daily claim before any video, validate [signed ad callbacks](https://developers.google.com/admob/android/ssv) against an opaque claim ID, and deduplicate the provider transaction and [coin ledger](shop.md) credit. Test cancellation, delayed verification across midnight, duplicate callbacks and simultaneous claims. Keep player IDs and jokes out of ad requests.
