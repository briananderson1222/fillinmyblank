# Store review access

The free game works as a guest. For signed-in features supply an active account in each store’s private review fields. See [Apple Guideline 2.1](https://developer.apple.com/app-store/review/guidelines/#app-completeness) and [Google Play reviewer access](https://support.google.com/googleplay/android-developer/answer/15748846). Keep the current build’s instructions until its replacement and server have both been verified. Never include credentials in screenshots, release notes or tickets.

## Instructions for account-enabled builds

On the signed-out native welcome screen, open **Settings → Store review**. The app shows the store username automatically. Enter the supplied password and tap **Sign in**. No personal sign-in, inbox, one-time code or geographic restriction is involved.

- The account is shared by reviewers from your store. Use fictional names and sample photos only. A new login ends the previous session. Tap **Sign out** to leave, including during practice. After 90 minutes, sign in again. The account and game progress persist. Practice is temporary.
- The first sign-in starts with a fictional group. Try judging two anonymous answers or answering a blank. Later reviewers see the saved table. Practice, Daily and the coin shop are available. Use your avatar to edit your profile. Photos stay on this device for this session.
- To erase the shared profile, open **Account & privacy → Delete account**, type DELETE, enter the review password and confirm. Signing in again makes a fresh profile. No former progress is restored.
- The review account uses the game's real profile, game rules, wallet and deletion service in a separate database. Personal social sign-in and linking are available outside the shared account. Use the normal guest path for invitations between real devices. The review account cannot contact live players, deliver notifications or access purchases or advertising. Explain these boundaries in both stores.

## Operator notes

Run the standalone Node entry point in `apps/api/src/review/server.ts` with isolated networking and dedicated PostgreSQL storage. The gateway routes only `/v1/review/*` to it. The player server and Worker do not mount this router. No production database, identity provider credentials, billing secrets or admin access belong here. The database and nonprivileged role must both be named `fimb_review`. Permit schema creation only there. Use one instance with its advisory lock. REVIEW_BIND defaults to loopback on port 8791.

Set REVIEW_APPLE_PASSWORD_SHA256 and REVIEW_PLAY_PASSWORD_SHA256 together. Each password must be an independent random 24-byte value encoded as unpadded base64url. Store only the lowercase SHA-256 hex digest of the 32 characters on the server. A generated credential is required. Do not use a human password. Rotate in sync with the private review field. Never log request bodies, authorization headers or database URLs. Keep raw values in the private vault.

Each store uses one persistent schema, a single active session and a pool capped at one connection. A new sign-in rotates the bearer. Seeding runs once per new profile. The ready marker references the owner, so erasure removes it in the same transaction. Opening a schema without a completed seed resets only that store’s workspace. The original account cannot be recovered after erasure. Check persistent storage, service restart, expired sessions, cross-store rejection and account deletion on disposable infrastructure before activating. Do not exercise destructive tests against retained reviewer data.

## Earlier builds during beta review

Earlier clients use **Open demo** with independent REVIEW_APPLE_SHA256 and REVIEW_PLAY_SHA256 key digests. Those keys only start disposable sessions with simulated provider actions. Keep them valid during pending reviews. They cannot authenticate a persistent account and no review credential works as a player email code. Apple specifies prior approval for substituting a built-in demo when legal or security obligations prevent supplying an account.

At most six disposable sessions, two account sessions and two management connections are used. Inactive sessions expire after 90 minutes. Cleanup runs every minute and on restart. It retains completed account schemas. There is no additional paid service. Monitor disk usage for the dedicated database.
