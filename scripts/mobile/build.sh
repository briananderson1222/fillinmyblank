#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
dest="$root/.local/mobile"
scripts="$root/scripts/mobile"
case "${1:-}" in
  ios|android) platform=$1 ;;
  *) echo "Usage: scripts/mobile/build.sh android|ios" >&2; exit 2 ;;
esac
export FIMB_BUILD_PLATFORM="$platform" EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 COCOAPODS_DISABLE_STATS=true CI=1
cd "$root/apps/game"
node "$scripts/prepare.mjs"
if [[ -e $platform || -L $platform ]]; then
  echo "Use a fresh checkout or move apps/game/$platform aside before regenerating." >&2
  exit 1
fi
mkdir -p "$dest"
"$root/node_modules/.bin/expo" prebuild --no-install --platform "$platform" --template "$root/node_modules/expo/template.tgz"
license="$root/docs/design/AlfaSlabOne-OFL.txt"
if [[ $platform == android ]]; then
  node "$scripts/prepare.mjs" android
  cd android
  mkdir -p app/src/main/assets
  cp "$license" app/src/main/assets/
  ./gradlew :app:bundleRelease :app:assembleRelease --max-workers=4 \
    -Dorg.gradle.jvmargs="-Xmx4096m -XX:MaxMetaspaceSize=1024m"
  aab=app/build/outputs/bundle/release/app-release.aab
  apk=app/build/outputs/apk/release/app-release-unsigned.apk
  tools="${ANDROID_HOME:?}/build-tools/37.0.0"
  "$tools/zipalign" -c -P 16 4 "$apk"
  "$tools/aapt" dump badging "$apk" > "$dest/badging.txt"
  grep -F "package: name='com.fillinmyblank.game' versionCode='$FIMB_BUILD_NUMBER'" "$dest/badging.txt"
  grep -F "targetSdkVersion:'36'" "$dest/badging.txt"
  if grep -E 'uses-permission:.*(BIOMETRIC|FINGERPRINT|AD_ID|RECORD_AUDIO|EXTERNAL_STORAGE)' "$dest/badging.txt"; then exit 1; fi
  unzip -Z1 "$aab" > "$dest/entries.txt"
  if grep -Ei '^META-INF/.*\.(SF|RSA|DSA|EC)$' "$dest/entries.txt"; then exit 1; fi
  unzip -p "$aab" base/assets/index.android.bundle | LC_ALL=C grep -aF "$EXPO_PUBLIC_API_URL" >/dev/null
  if [[ -n ${FIMB_ADS_MODE:-} ]]; then
    # Room creates this type by name. Check the minified APK, not just the rules.
    "$tools/dexdump" "$apk" | awk '
      /Class descriptor/ { room = /Landroidx\/work\/impl\/WorkDatabase_Impl;/ }
      room && /name *:/ { ctor = /<init>/ }
      room && ctor && /type *: .*[(][)]V/ { found = 1 }
      END { exit !found }
    '
  fi
  cp "$apk" "$dest/game-unsigned.apk"
  cp "$aab" "$dest/game.aab"
else
  cd ios
  [[ $(plutil -extract aps-environment raw FillinmyBlank/FillinmyBlank.entitlements) == production ]]
  cp "$scripts/Podfile.lock" .
  if [[ -n ${FIMB_ADS_MODE:-} ]]; then
    patch -F 0 Podfile.lock < "$scripts/rewarded-pods.patch"
  fi
  if [[ ${FIMB_GAME_CENTER:-} == 1 ]]; then
    [[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.developer.game-center' FillinmyBlank/FillinmyBlank.entitlements) == true ]]
    patch -F 0 Podfile.lock < "$scripts/game-center-pods.patch"
  fi
  pod install --deployment
  xcodebuild -workspace FillinmyBlank.xcworkspace -scheme FillinmyBlank -configuration Release \
    -destination 'generic/platform=iOS' -derivedDataPath "$dest/derived" \
    -archivePath "$dest/game.xcarchive" -jobs 5 CODE_SIGNING_ALLOWED=NO archive
  app="$dest/game.xcarchive/Products/Applications/FillinmyBlank.app"
  [[ $(plutil -extract CFBundleIdentifier raw "$app/Info.plist") == com.fillinmyblank.game ]]
  [[ $(plutil -extract CFBundleVersion raw "$app/Info.plist") == "$FIMB_BUILD_NUMBER" ]]
  [[ -x "$app/FillinmyBlank" && ! -e "$app/_CodeSignature" && ! -e "$app/embedded.mobileprovision" ]]
  plutil -lint "$app/PrivacyInfo.xcprivacy"
  plutil -convert json -o - "$app/PrivacyInfo.xcprivacy" | node -e '
    const { NSPrivacyCollectedDataTypes: types } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const env = process.env;
    for (const [name, enabled] of [
      ["PurchaseHistory", ["live", "sandbox"].includes(env.EXPO_PUBLIC_BILLING_MODE)],
      ["DeviceID", Boolean(env.EXPO_PUBLIC_PUSH_PROJECT_ID || env.FIMB_ADS_MODE)],
    ]) {
      const hits = types.filter(t => t.NSPrivacyCollectedDataType === "NSPrivacyCollectedDataType" + name);
      if (hits.length !== Number(enabled)) throw new Error("Review archived privacy declaration for " + name);
    }
  '
  LC_ALL=C grep -aF "$EXPO_PUBLIC_API_URL" "$app/main.jsbundle" >/dev/null
  cp "$license" "$app/"
fi
