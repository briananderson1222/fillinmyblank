# Native builds

Use one Expo project and application ID `com.fillinmyblank.game`. The two formats share the marketing version in [app.json](../../apps/game/app.json). Increment the build number for every upload. Check store availability before reserving identifiers. Once registered, treat these identifiers as permanent.

## Compile without credentials

Start with a fresh checkout and Node 24. Use a separate checkout for a second build or move the generated platform directory aside. The build refuses to overwrite existing native project files. It uses the template bundled with the locked Expo SDK. No hosted build service is required.

```sh
npm ci
export EXPO_PUBLIC_API_URL=https://api.example.invalid
export FIMB_BUILD_NUMBER=1
scripts/mobile/build.sh android
scripts/mobile/build.sh ios
```

The example origin is intentionally unreachable. For an internal test, set the HTTPS origin of a reachable service hosting both the API and `/privacy.html`. Do not include a path, trailing slash or credentials. The URL is readable in the app. Protect internal artifacts and build logs. Confirm the server supports account deletion before handing a build to a tester.

- Android needs JDK 21, ANDROID_HOME, SDK package `platforms;android-37.0`, build tools 37.0.0, NDK 27.1.12297006 and CMake 3.22.1. The build verifies the Gradle distribution checksum, removes Expo's release debug signing, checks the package, build number, target SDK, sensitive permissions, embedded endpoint and APK alignment. It writes unsigned `.local/mobile/game.aab` and `.local/mobile/game-unsigned.apk`. Use the bundle for Play and a signed APK for local smoke tests.
- iOS needs macOS with Xcode 26 or later and CocoaPods (tested with 1.17.0). Install pods in deployment mode using the reviewed [lock](../../scripts/mobile/Podfile.lock). Inspect lock changes with every SDK update. Check the unsigned iPhoneOS `.local/mobile/game.xcarchive` for bundle ID, version, privacy manifest and API origin. Build the simulator separately using Xcode's default ad hoc signing so Keychain access works.
- The public Native workflow compiles both platforms on app, contract, dependency or build changes. It has no release credentials and retains no binaries. Quality separately exercises the API, database, browser, permission-independent exports and performance limits. Signing and store delivery require an explicit private operation against a passing main revision. Never put a signing key, private URL or tester data in this project.

## Acceptance before distribution

1. Exercise the [practice and group scenarios](README.md#review-and-capture). Kill and reopen the app. Check that the right game, ballot, score and guest return. Confirm both the fresh judging prompt and the ability to play another game.
2. Exit practice, confirm its separate session is removed, then delete a disposable test profile. Check recovery, privacy and deletion after reinstall. Test offline errors, large text, reduced motion, system back, keyboard and safe areas.
3. Review [data collection](privacy.md), dependency and font notices, age ratings, abuse reporting, support URLs and accessibility. Check on physical devices, including a 16 KB Android environment. Recheck SDK deadlines and signing fingerprints with both providers.
4. Match artifact hashes, versions and provider receipts. Keep internal testing separate from production submission. A successful compile or upload alone cannot establish store readiness.
