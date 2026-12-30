# Dependency decisions

Use maintained, stable packages with permissive terms, recent releases, credible stewardship and a working exit path. Prefer the platform and small interfaces. Keep the npm lockfile and rely on npm ci. Check npm outdated across workspaces and use Expo's supported React, React DOM, React Native and React Native Web versions together. Upgrade those through Expo SDK releases. TypeScript follows the supported Expo template. The fingerprint minimatch override addresses upstream advisories. Recheck before removing it.

Run npm run licenses and npm audit. The license check inspects direct and transitive npm lockfile metadata. Prefer MIT, Apache-2.0, ISC or BSD. Where alternatives exist use the permissive option. Keep dependency copyright notices with distributions. Review exceptions and verify actual artifact contents before shipping, including native code and assets. A metadata check alone cannot establish legal clearance.

Reviewed exceptions include the [Alfa Slab One font](design/AlfaSlabOne-OFL.txt) under OFL 1.1, caniuse-lite browser support data under CC BY 4.0, Expo Metro's MPL-2.0 Lightning CSS build tool, and development-only Miniflare/Sharp platform binaries including LGPL libvips. Keep those tools outside app runtime bundles. The prototype embeds its own font notices. This repository grants no new license to the game's original branding or source.

Dependabot proposes updates. Verify SDK compatibility, bundle growth, privacy and both server runtimes. CI blocks high or critical npm audit findings and unreviewed license types. Keep GitHub actions pinned to immutable commits.

The [Google sign-in icon](../apps/game/assets/google-signin.png) is Google's unmodified neutral square icon from the [approved sign-in assets](https://developers.google.com/identity/branding-guidelines#download-brand-icons). Use it only for Google authentication. Apple sign-in uses the system button on iOS. Navigation uses SF Symbols resolved by UIKit on Apple devices. No SF Symbols font or image is redistributed.
