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

Cloud builds are the default. Add `--local` to build the selected native targets on your machine without using EAS cloud build quota.

```bash
bun run release --ios --android --local
```

You can select either native platform and include `--web` in the same release. Local builds need the platform toolchains listed below. Export any required EAS variables with Secret visibility in your shell before starting a local build. [Expo local build requirements](https://docs.expo.dev/build-reference/local-builds/#limitations)

Before a local iOS build, the coordinator checks the macOS user keychain search list for temporary EAS entries. It removes entries whose files are missing. If it lists entries whose files still exist, type `remove` only after any other EAS iOS builds have stopped. The coordinator only changes the search list. It keeps the keychain files and the default keychain.

Select at least one of `--ios`, `--android`, and `--web`. The command checks version mirrors and CLI sign-in, then prepares the selected targets in parallel. Once all are ready, type `publish` to start the uploads and deployment. A publish can partially succeed if another target fails.

- Mobile uses the EAS `production` build profile. EAS Submit is the default and takes a build ID for cloud builds or an archive path for local builds.
- iOS uploads to App Store Connect. Apple processing and App Store review remain separate steps.
- Android uploads to the configured Play **internal** track. Promote it to production in Play Console when ready.
- Web builds and deploys from a Git worktree pinned to the release commit. The coordinator keeps the worktree until the release is complete. The Vercel project is not connected to Git, so Git pushes do not deploy the site.
- Mobile requires EAS CLI and EAS sign-in. Web uses the repo-pinned Vercel CLI installed by `bun install`. Sign in with `bun run vercel login` and link the checkout with `bun run vercel link`.

#### Build and submit locally, one platform at a time

Start from a clean checkout with the app version committed. Run `bun install` and `bun run version:check`. For native builds, sign in with `eas login` and install the platform tools listed under [one-time setup](#2-one-time-setup-on-a-new-machine).

##### iOS

1. In your release terminal, export the App Store Connect team key details. Replace the example values with your own.

   ```bash
   export ASC_API_KEY_ID='your-key-id'
   export ASC_API_ISSUER_ID='your-issuer-id'
   export ASC_API_KEY_PATH='/absolute/path/to/AuthKey_your-key-id.p8'
   ```

2. Build the production IPA locally.

   ```bash
   bun run release --ios --local --submit direct
   ```

3. When the IPA is ready, type `publish` to upload it directly to App Store Connect. Apple processes the build before it appears in TestFlight.

##### Android

1. Save the Play service account key as `google-services.json` at the repo root. Git ignores that file. If you keep the key elsewhere, export its path. The account needs permission to release this app to testing tracks.

   ```bash
   export PLAY_SERVICE_ACCOUNT_KEY_PATH='/absolute/path/to/play-service-account.json'
   ```

2. Build the production AAB locally.

   ```bash
   bun run release --android --local --submit direct
   ```

3. When the AAB is ready, type `publish` to upload it directly to the Google Play internal testing track.

##### Web

1. On a new checkout, sign in and link the Vercel project.

   ```bash
   bun run vercel login
   bun run vercel link
   ```

2. Build the production web app locally.

   ```bash
   bun run release --web
   ```

3. Type `publish` to deploy the prebuilt output to Vercel production.

##### Submit a saved build later

Save the release ID printed by the command. At the `publish` prompt, press Enter to stop after the build. When you’re ready to publish, use that platform’s saved ID.

```bash
bun run release:resume <id>
```

Resume remembers the submission mode. Export the same credentials for native uploads, then type `publish` to submit the saved build.

To prepare and publish all three in one command, run `bun run release:local:all --submit direct`.

#### Resume a release

Each release saves a checkpoint under `release-checkpoints` in the Git common directory. Use the release ID printed by the command.

```bash
bun run release:status
bun run release:status <id>
bun run release:resume <id>
```

Omit the ID from `release:resume` when exactly one release is unfinished. Resume uses the saved build mode and reuses finished builds and retained Vercel output. If web preparation failed or the output disappeared, resume builds web from the saved commit.

Check out the pinned commit to retry a failed or interrupted local build or to replace a missing local archive. Local archives are stored beside their checkpoint. Use `release:status` to see their paths. You can delete the archives after the release is complete to reclaim disk space.

A failed or interrupted cloud build blocks resume. Check its outcome in the EAS dashboard before starting another paid build.

Resume uses the saved submission mode. Run `bun run release:resume <id> --submit direct` to switch a prepared local release to direct upload.

Type `publish` to confirm the remaining targets. A target in `publishing` has an uncertain remote outcome. Check the destination store and, if you used EAS Submit, the original submission there. For web, check the Vercel project. After you verify publication, record it with `bun run release:resume <id> --reconcile ios=published`. Use `--reconcile ios=prepared` only after verifying it's safe to retry. If an EAS submission is still queued or running, resolve it before retrying with direct upload. Substitute `android` or `web` as needed.

If a killed release leaves a lock, confirm the previous process and its CLI children have stopped. Remove only the empty lock directory identified by the error, then retry.

#### Adopt the existing 1.0.1 release

Adopt the two finished EAS builds from the failed web preparation. Adoption checks EAS metadata and writes a local checkpoint.

```bash
bun run release:adopt --ios-id 5ece383e-1e11-48c5-9e49-71a522bf0858 --android-id ea20a6ae-487d-4357-8ed0-a937f06e481c --web
bun run release:status legacy-1.0.1
```

The legacy checkpoint pins commit `7ffba10082e51d272bcf298a5b723c5cf23d5535`. That commit uses static web prerendering and triggers the browser-storage error. You submitted iOS and Android outside the coordinator. Resuming this checkpoint can submit both again. After you commit the web fix, start a new web-only release:

```bash
bun run release --web
```

---

## 2. One-time setup on a new machine

```bash
git clone <repo> && cd full-frills-balance
bun install
npm i -g eas-cli
eas login
```

Local Android builds also need a JDK and the Android SDK and NDK. Local iOS builds need macOS, Xcode, CocoaPods, and fastlane.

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
| Local | EAS Submit to App Store Connect | `bun run release --ios --local` |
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
