# Fill in my Blank promo

Static site for `https://fillinmyblank.com` and `https://fillinmyblank.app`. Both hosts use the same files, with canonical links, social previews and the sitemap pointing to the .com site. The three sample ballots run in page memory. The page has no account, form, tracking, persistent storage, game connection or sign-up flow. Play now opens the separate game at https://game.fillinmyblank.com/.

## Build and verify

Use Node 24 and the repository's locked dependencies. Run these commands from the repository root.

```sh
npm ci
node site/build.mjs
node site/check.mjs
```

The build recreates `site/dist/` using local files. No browser or network is needed for the build. The check rebuilds, uses the existing Playwright dependency with Chrome stable, and intercepts all requests locally. It checks both winners, reversible picks, keyboard and reduced motion, narrow screens, enlarged text, JavaScript-disabled navigation, local links, storage, security policy, metadata and size. Limits are 200 KiB raw for the complete directory, 54 KiB gzip for the homepage including assets and favicon, and 1,600 gzip bytes for the demo script.

The build uses the original crown in `docs/design/crown.svg` and the locked Alfa Slab One font with its OFL notice. To refresh the checked-in PNGs after a branding change, run `node site/art.mjs` with Chrome stable, inspect the output and rerun the check. The launcher artwork comes from `apps/game/assets/icon.png`. Rasterization can vary by platform.

The support summary links to `/privacy/`. Its disclosures come from the canonical game policy in `apps/game/public/privacy.html`. The build adds a website notice and points deletion at the game, where players can use an active session or recovery code. The in-game deletion steps remain. Review policy changes together, especially if the deletion flow changes. Account actions require the separate game.

## Static hosting handoff

Serve only the contents of `site/dist/` at the HTTPS root of both public hosts. Serve the Expo export only on `game.fillinmyblank.com`, including [verified invites](../docs/social-api.md#verified-links-and-web-fallback). Use directory indexes for `/support/` and `/privacy/` and serve `404.html` with status 404 for unknown paths. Apply the included `_headers` rules on a compatible static host or configure equivalent response headers. Only fingerprinted assets get immutable caching. Keep HTML revalidatable. Do not add a game fallback, scripts, cookies, analytics or forms.

A cold home visit usually requests five files including the favicon. At 500 daily visitors budget about 2,500 static requests and under 60 MiB per day before compression or caching, plus any support visits and link previews. There is no application data retention, idle traffic, database work, worker or standing connection. No runtime grants, secrets or new paid service are required. Verify hosting limits, logging, privacy disclosures, support arrangements, TLS, actual response headers and routes before publication. The build never publishes or configures a host.
