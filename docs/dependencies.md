# Dependency decisions

Use maintained, stable packages with permissive terms, recent releases, credible stewardship and a working exit path. Prefer the platform and small interfaces. Keep the npm lockfile and rely on npm ci. Check npm outdated across workspaces and use Expo's supported React, React DOM, React Native and React Native Web versions together. Upgrade those through Expo SDK releases. TypeScript follows the supported Expo template. The fingerprint minimatch override addresses upstream advisories. Miniflare also uses the patched ws 8.23.4 already in the dependency tree for GHSA-rx28-c24h-x234. Recheck both overrides when upgrading the parent packages.

Run npm run licenses and npm audit. The license check inspects direct and transitive npm lockfile metadata. Prefer MIT, Apache-2.0, ISC or BSD. Where alternatives exist use the permissive option. Keep dependency copyright notices with distributions. Review exceptions and verify actual artifact contents before shipping, including native code and assets. A metadata check alone cannot establish legal clearance.

Reviewed exceptions include the [Alfa Slab One font](design/AlfaSlabOne-OFL.txt) under OFL 1.1, caniuse-lite browser support data under CC BY 4.0, Expo Metro's MPL-2.0 Lightning CSS build tool, and development-only Miniflare/Sharp platform binaries including LGPL libvips. Keep those tools outside app runtime bundles. The prototype embeds its own font notices. This repository grants no new license to the game's original branding or source.

Dependabot proposes updates. Verify SDK compatibility, bundle growth, privacy and both server runtimes. CI blocks high or critical npm audit findings and unreviewed license types. Keep GitHub actions pinned to immutable commits.

## Provider artwork

Keep both sign-in options equally prominent. Each 48 × 48 tap target centers a complete 44 × 44 button image with its original clear space, no tint or cropping and a full screen reader label. Use the artwork only for the respective provider's sign-in flow.

- The [Apple image](../apps/game/assets/apple-signin.png) comes from [Apple’s logo-only button API](https://appleid.cdn-apple.com/appleid/button/logo?size=44&color=white&border=false&border_radius=4&scale=3) at 3×, white with a 4-point corner radius. The [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple/#Custom-logo-only-buttons) permit custom logo-only buttons on iOS, specify 44 × 44 points for PNGs and require at least one tenth of the button height in surrounding space. App Review evaluates custom buttons. iOS still checks availability and uses native Apple authentication.
- The [iOS](../apps/game/assets/google-ios.png) and [Android and web](../apps/game/assets/google-signin.png) images come from [Google’s approved sign-in assets](https://developers.google.com/identity/branding-guidelines#download-brand-icons). Use each platform’s unmodified 3× Light PNG with Show text set to No and Shape set to Square.

Navigation uses SF Symbols resolved by UIKit on Apple devices. No SF Symbols font or image is redistributed.
