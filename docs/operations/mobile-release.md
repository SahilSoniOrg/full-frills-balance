# Mobile Release: Build and Publish

How to ship Android and iOS builds from any checkout, with or without EAS doing the work.

---

## 1. What lives where

Release builds always go through EAS (`eas build`, cloud or `--local`). Uploading to a store can skip EAS.

| Thing | Lives in | Notes |
| --- | --- | --- |
| Android upload keystore | EAS credentials | Play App Signing re-signs uploads. A plain Gradle release build is signed with the debug key and Play rejects it. |
| iOS certificates and profiles | EAS credentials | |
| App version (semver) | `app-version.json` | Canonical source. Change it with `bun run version:set` (see below); native/package mirrors sync from here. |
| Build numbers (`versionCode`, `CFBundleVersion`) | EAS (`appVersionSource: remote`, `autoIncrement`) | EAS increments build numbers on each production build. It never changes the app version. |
| Production env (`EXPO_PUBLIC_*`) | EAS environment variables, per environment | `.env.local` is for local dev only. Release builds don't read it. |
| Play service account key (EAS upload) | EAS credentials | `full-frills-balance@bright-raceway-268915.iam.gserviceaccount.com`. Used by `eas submit`. |
| Play service account key (direct upload) | Local file, gitignored | `google-services.json` in the repo root, or `PLAY_SERVICE_ACCOUNT_KEY_PATH`. EAS can't hand this back, so share it privately (for example, a password manager) or create a new key for the same service account in Google Cloud. |
| App Store Connect API key (direct upload) | Local file | `AuthKey_<id>.p8` |

Never commit key files.

### Changing the app version

```bash
bun run version:set 1.2.3   # writes app-version.json and syncs every mirror
bun run version:check       # fails if any mirror disagrees with app-version.json
```

- `app.config.ts` and `AppConfig.appVersion` read `app-version.json` directly.
- [`scripts/app-version.mjs`](../../scripts/app-version.mjs) keeps the mirrors in step: `package.json` `version`, Android `versionName`, iOS `MARKETING_VERSION` for the app and the widget, and the app's `Info.plist` `CFBundleShortVersionString`. `Info.plist` holds the literal version because `expo prebuild` writes the app version there, so prebuild leaves it unchanged.
- `bun run version:sync` rewrites the mirrors from `app-version.json` without changing it.
- All three commands are safe to rerun. They never touch `runtimeVersion` or build numbers.

### Coordinated release

Set and commit the app version before starting a release. The release command requires a clean committed checkout and does not change the version.

```bash
bun run release --ios --android --web
```

Select any combination of `--ios`, `--android`, and `--web`; at least one is required. Use `bun run release --help` for the options. The command checks version mirrors and CLI sign-in, prepares all selected targets in parallel, then asks you to type `publish` before it submits or deploys anything. If any selected build fails, it publishes none. Once confirmed, selected uploads and deployment run concurrently. A publish can partially succeed if another target fails.

- Mobile builds use the EAS `production` profile. The command submits the exact build IDs it just built, so it does not depend on `--latest`.
- iOS uploads to App Store Connect. Apple processing and App Store review remain separate steps.
- Android uploads to the configured Play **internal** track. Promote it to production in Play Console when ready.
- Web builds and deploys from a temporary Git worktree pinned to the selected commit. The `main` Git integration also deploys automatically, so using `--web` for a commit already deployed from `main` can create a duplicate production deployment.
- Mobile requires EAS CLI and EAS sign-in. Web requires Vercel CLI, Vercel sign-in, and this checkout linked to the Vercel project.

---

## 2. One-time setup on a new machine

```bash
git clone <repo> && cd full-frills-balance
bun install
npm i -g eas-cli
eas login
```

Local builds also need the Android SDK and a JDK (Android), or Xcode (iOS).

---

## 3. Android

Every path below uploads to the **internal** track (`eas.json` → `submit.production.android.track`). Promote to production in the Play Console.

| Build | Upload | Command | Extra requirements |
| --- | --- | --- | --- |
| EAS | EAS | `bun run android:publish --build cloud` | None |
| Local | EAS | `bun run android:publish` | Android toolchain |
| EAS | Direct to Play | `bun run android:publish --build cloud --submit direct` | Play key file |
| Local | Direct to Play | `bun run android:publish --submit direct` | Android toolchain, Play key file |

- The bundle is written to `./build-android.aab`. Local AAB submission paths check for the embedded R8 mapping before upload. EAS auto-submit uses the production build configuration.
- To upload an existing `./build-android.aab` again without rebuilding: `bun run android:submit:direct` (override the paths with `ANDROID_AAB_PATH` and `PLAY_SERVICE_ACCOUNT_KEY_PATH`).
- Direct upload ([`scripts/submit-android-local.mjs`](../../scripts/submit-android-local.mjs)) creates a Google Play edit, uploads the bundle in one request, sets the track, then commits. A failed transfer is not resumed automatically.
- Direct upload stops with an error if other changes are still in Google review, rather than cancelling that review. Wait for the review to finish, or upload through EAS.
- `bun run android:install:production` only installs the production variant on a device for testing. It is not a Play build.

---

## 4. iOS

| Build | Upload | Commands |
| --- | --- | --- |
| EAS | App Store Connect | `bun run release --ios` |
| Local | Direct to App Store Connect | `bun run ios:build:local`, then `bun run ios:submit:direct` |

- A local build writes `./build-ios.ipa` and `./build-ios.ipa.sha256`.
- Direct upload ([`scripts/submit-ios-local.mjs`](../../scripts/submit-ios-local.mjs)) needs `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID`, and the `.p8` key. Set the key's path in `ASC_API_KEY_PATH`, or put the key in `API_PRIVATE_KEYS_DIR` or altool's default key folder.

---

## 5. Google Sign-In (Gmail) client IDs

Direct Gmail OAuth verification and CASA work are parked. Keep the `gmail-capture-settings` PostHog flag off in production and preserve the existing OAuth clients, scopes, and publishing status. iOS bank-text capture uses Shortcuts.

| EAS environment | `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` | `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` |
| --- | --- | --- |
| production | `…-g7o1p78v41s70nip1a32mltq41gg9df3` | iOS Production `…-tc8lss33d0mlqf38fdpb2d7eeaftojh0` |
| development, preview | `…-g7o1p78v41s70nip1a32mltq41gg9df3` | iOS Dev `…-oi7vgrbq7eh3cmnhohcl2dr17os3soto` |

- Both platforms use the web client ID. Android clients are matched by package name and SHA-1, so the app doesn't need their IDs.
- `ios/` is committed, so EAS doesn't run prebuild. Both reversed iOS client IDs (`com.googleusercontent.apps.<id>`) are declared in `app.config.ts` for prebuild and kept in `ios/FullFrillsBalance/Info.plist` for builds from the committed native project. Keep both lists in sync when adding or changing an iOS client.
- The Android preview package (`.preview`) has no OAuth client, so Gmail sign-in doesn't work on preview builds.
