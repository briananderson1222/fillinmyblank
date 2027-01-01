# Optional purchases

Free group play, practice, Laugh Coins and earned cosmetics work with billing disabled. Scenic detour unlocks `detour` permanently. The single-season Winter pass unlocks `snow-day` until a fixed cutoff. Optional monthly Club includes both themes while paid. Each theme is shared with current human group members. No product changes scoring, hand size or votes.

Supporter and Souvenir are separate one-time purchases for the buyer alone. Neither is included with Club. Both have a null receipt expiry and appear in the owner's `ShopView.products` while active. They grant no shared packs or coins through billing.

| Product | US base price | Benefit |
| --- | ---: | --- |
| `supporter` | $3.99 | Ad-free play with an automatic substitute for the daily ad reward |
| `souvenir` | $0.99 | Three animated frames for winning postcards |

Enable each product only after its benefit is available on that deployment. Advertising and its privacy and review requirements are separate from billing. A billing setting alone never activates ads.

## Release gates

1. Apply migrations through [170_commerce.sql](../apps/api/migrations/170_commerce.sql) with the migration owner. Use **separate databases, keys, apps and endpoints for sandbox and live**. Group reads intentionally union every valid receipt in the database. Never promote a sandbox database. The Node role needs SELECT and INSERT on billing_binding and billing_reference, SELECT, INSERT and UPDATE on billing_attempt and shop_receipt, and existing session, player, wallet and ledger access. Use the existing bounded pool. Keep SDKs and keys off the Worker and client.
2. The Node API checks the session and its linked provider in one database read on every live store request. Live purchases require a linked identity whose provider is enabled on this deployment. Missing or disabled providers receive 403 before any billing binding is issued. Sandbox allows listed human guests. Practice is always excluded. Already bound provider callbacks can still process refunds without a session.
3. Set server `BILLING_MODE` and each enabled `BILLING_STRIPE`, `BILLING_APPLE` or `BILLING_PLAY` to the same explicit value, either `sandbox` or `live`. Omitted or mismatched providers stay off. Keep `BILLING_KEY` in secret storage as standard base64 of 32 random bytes. Set `BILLING_PLAYERS` to 1–32 comma-separated player UUIDs. Only live accepts `all`, still subject to linked login. Do not remove a paying player from the cohort while their subscription needs service.
4. Set `EXPO_PUBLIC_API_URL` to the matching HTTPS Node origin and `EXPO_PUBLIC_BILLING_MODE` to the same mode for a dedicated build. No other billing settings belong in Expo. A mismatched server hides the purchase panel. Native needs a signed build with expo-iap autolinked and the same app ID as the provider. Expo Go is insufficient. Disable sales in the provider console and client before retiring a store. Keep callbacks, restore and management available for earlier payments.
5. Route raw POST bodies up to 128 KiB to the webhooks below outside game bearer middleware. Preserve signature and authorization headers. Apply edge quotas to verification and webhook routes. Redact headers, bodies, checkout URLs, tokens, provider URLs and provider errors from logs, traces and telemetry. Finish privacy and store declarations, product and regional pricing review, refund support and subscription cancellation instructions before release. Inform players that deleting a game account does not cancel a store subscription.

## Store configuration

Use positive fixed prices and distinct, app-exclusive IDs. Keep mappings stable for restores. For any enabled pass set `BILLING_PASS_END` to the exclusive UTC instant in ISO 8601. Use a new SKU for each season. Never move a sold season's cutoff. The client lists the pass until one hour before expiry. Retire it in the provider console as well. This catalog handles one season. Preserve the old mapping when adding the next one.

Add either or both optional server settings for each enabled provider. Omitting a setting leaves that product out of the provider catalog. Keep sold product IDs configured for refunds and recovery even after retiring sales at the provider.

| Provider | Supporter | Souvenir | Product type |
| --- | --- | --- | --- |
| Stripe | `BILLING_STRIPE_SUPPORTER` | `BILLING_STRIPE_SOUVENIR` | Fixed one-time Price ID |
| Apple | `BILLING_APPLE_SUPPORTER` | `BILLING_APPLE_SOUVENIR` | Non-consumable Product ID |
| Google Play | `BILLING_PLAY_SUPPORTER` | `BILLING_PLAY_SOUVENIR` | One-time non-consumable Product ID |

Set US prices as above and review regional equivalents with each store. StoreKit and Play supply the localized display price on the device. Web formats the configured Stripe amount and currency in the browser's locale without currency conversion. The API checks USD prices of 399 and 99 cents respectively before listing prices and opening Checkout. A missing price disables the buy button while preserving Restore. Native checkout and restore never consume these items.

### Stripe on web

Set `BILLING_STRIPE_ACCOUNT` (acct ID), `BILLING_STRIPE_APP` (stable app marker), `BILLING_STRIPE_SECRET` (mode-specific restricted key), `BILLING_STRIPE_WEBHOOK_SECRET`, `BILLING_STRIPE_ORIGIN` (web origin with HTTPS and no trailing slash) and `BILLING_STRIPE_PRICE` (one-time Scenic detour price). Optional `BILLING_STRIPE_PASS` is a one-time price and `BILLING_STRIPE_CLUB` a monthly recurring price.

Use card Checkout without trials, discounts, variable quantity, added taxes or currency conversion. Use only where these prices and tax settings are appropriate. Grant account, price, payment, charge, subscription, invoice and invoice payment reads, Checkout session create/read/list and Billing Portal session creation. Configure the portal for end-of-period cancellation and payment method updates without plan changes. Use a dedicated account and snapshot [signed webhook](https://docs.stripe.com/webhooks/signature) at `/webhooks/stripe` for checkout.session.completed, checkout.session.async_payment_succeeded, invoice.paid, customer.subscription.updated, customer.subscription.deleted, charge.refunded and charge.dispute.created.

The Node Stripe client uses the runtime fetch transport with telemetry disabled. An hourly per-binding and product nonce deduplicates hosted checkouts. Sessions expire after 59 minutes. The encrypted session handle is saved before navigation. The redirect conveys no grant. The API rechecks the account, binding, app marker, session, quantity, price, amount, currency and captured payment. Club additionally requires the latest paid invoice, matching price, period and successful payment. Each new paid period has its own payment ID. Refunds including partial refunds, disputes and immediate cancellation revoke the affected grant. Management opens the Stripe portal for the customer derived from the player's saved checkout. Hosted navigation is web-only.

### Apple

Set `BILLING_APPLE_APP` (bundle ID), `BILLING_APPLE_ACCOUNT` (issuer UUID), `BILLING_APPLE_KEY_ID`, `BILLING_APPLE_KEY` (base64 of IAP private PEM), `BILLING_APPLE_ROOT` (base64 DER [Apple trust anchor](https://www.apple.com/certificateauthority/)), `BILLING_APPLE_PACK` (non-consumable), optional `BILLING_APPLE_PASS` (non-renewing subscription) and `BILLING_APPLE_CLUB` (monthly auto-renewable subscription). Use one plan without trials, upgrades, family sharing or grace periods. Configure App Store Server Notifications V2 at `/webhooks/apple`.

The app checks the StoreKit app transaction, bundle and environment before purchase. StoreKit receives an opaque appAccountToken. The API verifies signed notifications and uses them only to select an authoritative [transaction lookup](https://developer.apple.com/documentation/appstoreserverapi/get-transaction-info) at the fixed mode-specific host. It verifies the ES256 chain against the configured root, dates, app, environment, ownership, quantity, product, binding, revocation and expiry. It never trusts a client JWS. No offline verification or OCSP service. Use Restore to recover missed transactions on a signed device. Validate sandbox and App Review routing separately before distribution. This API never falls back across environments.

### Google Play

Set `BILLING_PLAY_APP` (package), `BILLING_PLAY_ACCOUNT` (service account email), `BILLING_PLAY_KEY` (base64 of RSA private PEM), `BILLING_PLAY_PACK` (one-time non-consumable), optional `BILLING_PLAY_PASS` (one-time non-consumable) and `BILLING_PLAY_CLUB` (one auto-renewing monthly base plan without offers, installments or grace). Enable Android Publisher with app-scoped purchase and order reads and live acknowledgement permissions. For live, set `BILLING_PLAY_AUDIENCE` and `BILLING_PLAY_PUSH_EMAIL` to the exact authenticated Pub/Sub push audience and service account email. Route [real-time developer notifications](https://developer.android.com/google/play/billing/rtdn-reference) for subscriptions, one-time purchases and voids to `/webhooks/play`. Restrict topic publication to Play. Require Google OIDC signatures and the configured audience and verified email. Sandbox notifications are optional.

Play checkout passes the binding as obfuscatedAccountId and the monthly offer token for Club. Sandbox builds remain restore-only because the client cannot guarantee a test instrument before launching Play. Exercise the purchase flow with local SDK fixtures. Server verification requires a package-scoped [one-time purchase](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.productsv2) or [subscription](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2) with the matching test indicator, SKU, account and settled state. Live subscriptions also recheck the [latest order](https://developers.google.com/android-publisher/api-ref/rest/v3/orders/get) for refunds, requesting only order ID, token and state. A pending live acknowledgement is sent after a durable active grant. Failed acknowledgement is retryable through notification redelivery or restore.

## Recovery and cost

GET `/v1/billing/{stripe,apple,play}` returns the player's scoped binding, mode and product mappings. POST accepts strict [actions](../packages/contracts/src/billing.ts). Restore rechecks encrypted references in pages of four and queries available native purchases. Use the same linked game profile and original store account. Client success, a return URL and a notification alone cannot grant access. Pending and unsupported purchases fail closed. Cancellation scheduled at period end leaves access until the paid expiry. A recorded refund is terminal for that transaction. An old restore cannot reinstate or acknowledge it. Failed or missed notifications can leave stale access until successful reconciliation or expiry. Monitor webhook failures and reconcile missing orders with the provider. There is no polling.

Deleting a player cascades through bindings, AES-GCM encrypted lookup handles and checkout attempts. Receipt and ledger IDs remain pseudonymous for replay prevention. Never store signed payloads, payment instruments or player names in billing. Back up the key separately and re-encrypt before rotation. Checkout sessions, including abandoned attempts, remain restorable. Plan retention and provider erasure separately.

At 32 buyers with two options reads including checkout preflight, checkout, callback and one-item restore per day, estimate 160 inbound requests, about 224 Stripe payment and verification calls and under 1,000 SQL statements daily for first-time one-time purchases with a single-query linked check. Each cold Stripe catalog read adds one account lookup and up to five price reads, at most 384 extra calls for those 64 options requests. Each Node store shares only public price results for 60 seconds on demand. Checkout always rechecks the selected price. Count normal game and shop page traffic separately. Add renewals, retries, regular shop reads and retained history separately. Each Apple lookup uses one API request. A live Play subscription uses three plus optional acknowledgement and cached OIDC key retrieval. Budget about 3 MB for 960 encrypted references and receipts per month including indexes, plus backups. Attempts are bounded by the product catalog per binding. No idle timer or persistent connection is added. Play notifications at this volume should fit Pub/Sub free throughput. Check quotas, store memberships, transaction fees and Stripe Billing fees separately before enabling any sales.

Run `npm ci` and `npm run ci` against disposable PostgreSQL 17. Tests use synthetic data, temporary signing fixtures, mocked provider APIs and intercepted browser navigation. No new dependencies. Validate signed device flows, localized prices, pending approvals, refunds, cancellations, renewals, second-device restore and webhook redelivery in authorized test environments before launch. Never use a real payment method for validation.

### Supporter availability

A live Supporter SKU requires the live daily bonus service with all linked players eligible. Keep the service operating for owners, including web users. Pause ad requests in the client independently of supporter credit. Never sell the SKU before both flows have been verified. Standalone service invoice webhooks and unrelated Checkout completions are ignored. Use a dedicated account so unrelated subscription and dispute events stay out of this endpoint.

### One-time web tax

Keep `BILLING_STRIPE_TAX` unset until the merchant has confirmed applicable registrations, account address, product codes and price behavior. No taxes are enabled by this change. For a separately approved one-time catalog use `exclusive` and explicitly tax-exclusive Stripe prices. Checkout collects the billing address and requests Stripe Tax. Do not enable Club with this option. The webhook compares the item subtotal to its base price, checks the completed tax calculation and matches the full payment and capture to subtotal plus tax. Earlier payments retain their original tax treatment on restore. An active registration is required where collection is owed. Zero tax alone does not establish exemption. Verify taxed and zero-tax addresses and a refund in isolation before collecting money.
