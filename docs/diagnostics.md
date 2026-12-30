# Pilot reliability and activity

**Game feedback → Share app diagnostics** starts off. It applies to this installation or browser profile across players. Switch it off to stop new reports. If updating the preferences fails, the app attempts to remove the stored switches to clear consent. If both operations fail, it warns the player. Existing service logs rotate separately.

The game sends one signal when sharing starts and at most one signal per failure category per launch. A render failure shows a recovery screen. The native JavaScript hook still forwards the original error to the platform. Requests time out after three seconds with no retry or offline queue. An immediate crash, offline device or startup failure can prevent delivery.

Only platform, build (zero on web) and a category are accepted. Categories are started, render, fatal, unhandled, rejection, unreachable and server (5xx). No exception messages, stacks, account tokens, cards, persistent analytics IDs, replay or third-party analytics SDK. The host still processes network addresses. Avoid request logging and never join reports to player activity. Review store disclosures and provider settings for each distributed build.

## Operator reports

Run from the API image with Node 24. Neither report exposes an HTTP route.

```sh
node apps/api/src/report.ts health < service.log
node apps/api/src/report.ts activity
```

Feed plain application log lines without timestamp prefixes to health. It counts validated platform/build/category combinations and caps cardinality at 512. Counts are untrusted, approximate signals. A launch can have several failure types. Do not infer unique players, crash-free sessions or population rates. Check same-build changes against native crash reports before prioritizing fixes.

The pilot rotates local logs by size. At 60 accepted requests a minute per long-lived Node router, payload lines consume under 10 MB/day even at continuous saturation, before log framing. Each opted-in launch adds at most seven requests, zero SQL and no new service. The ingress also throttles writes. A per-request Worker router cannot enforce a shared ceiling. Set edge limits and a log retention policy before public traffic.

Activity uses DATABASE_URL and one temporary connection to summarize the previous 14 complete UTC days. See [activity](activity.md) for cohort definitions and pruning. These records serve gameplay, rewards and history and can be linked to a player until deleted. They are separate from the optional reports. Keep small cohorts internal. Review account deletion, lawful basis, retention and age requirements before broader distribution.

## Native crashes

Use [Android vitals](https://developer.android.com/topic/performance/vitals) for Play crashes and ANRs, and [Xcode crash reports](https://developer.apple.com/documentation/xcode/acquiring-crash-reports-and-diagnostic-logs) for Apple distributions. Platform collection depends on distribution and platform policies. Small test groups may yield no reports. A signed local IPA alone supplies no TestFlight telemetry.

Keep the exact private archive and matching dSYMs by version, build and UUID for every distributed Apple build. Preserve the Android bundle and any generated mapping and native symbols. Verify Play receives matching deobfuscation files when shrinking is enabled. Keep these artifacts private and copy them before CI expiry. Never intentionally crash a tester’s game. Exercise failure categories only on test fixtures.
