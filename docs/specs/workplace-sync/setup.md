# Workplace sync setup

Configure `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` or the EAS build environment. Use only public anon credentials in the app; keep service-role keys and database credentials in operator or CI secrets. Use synthetic data when validating an isolated environment.

Allow the app's `reset-password` redirect URL in Supabase Auth for each deployed web origin and native app scheme. Password recovery links return to that route.

Start Supabase locally with Docker, then reset and verify the backend:

```sh
supabase start
supabase db reset
bun run verify:sync-local
```

To run the two-context web E2E sync suite locally against the same disposable Supabase instance:

```sh
supabase db reset
eval "$(supabase status -o env)"
export EXPO_PUBLIC_SUPABASE_URL="$API_URL"
export EXPO_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY"
bun run e2e:setup:web
bun run e2e:build:web
E2E_SUPABASE_URL="$API_URL" \
E2E_SUPABASE_ANON_KEY="$ANON_KEY" \
E2E_SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
bun run e2e:test:web
```

Apply the single baseline migration to a fresh Supabase database before distributing the first sync build. For that first ship, reset or wipe staging and any disposable environment. Do not carry an earlier prerelease schema forward.

Confirm the `purge-expired-cloud-workplaces` pg_cron job is active and `workplace_sync_hints` is in the Supabase Realtime publication.

## Native account checks

Use a dedicated, booted simulator or emulator. Detox reinstalls Balance and clears its local data. Start the local Supabase stack with migrations applied and build the E2E release app for the target platform. On iOS, install the locked pods first so SecureStore is linked.

Use the Detox build commands for QA. If invoking Gradle or Xcode directly, set both `EXPO_PUBLIC_E2E=1` and `SENTRY_DISABLE_AUTO_UPLOAD=true` in the build environment. The checked-in native projects also disable Sentry uploads whenever `EXPO_PUBLIC_E2E=1`.

Run the command for your target from the repository root. Replace the example identifier with the QA device identifier.

```sh
DETOX_IOS_SIMULATOR_UDID="<simulator UUID>" bash scripts/e2e-cloud.sh ios
DETOX_ANDROID_DEVICE_ID="<QA emulator serial>" bash scripts/e2e-cloud.sh android
```

Append `recovery` after the platform to run only the four journeys covering offline edits and conflict resolution, removal cancellation, cloud deletion recovery, and password recovery. Append `all` to run all nine journeys. Check the Jest pass count on each platform.

The runner reads local credentials from `supabase status`. Only the URL and anonymous key go to Balance. The default five cases cover both profile name choices, explicit sync opt-in, fresh restore, and sign-out with a pending edit and a local-only Space. The runner temporarily disables password AutoFill on the selected iOS simulator or forwards the local API port on Android. It restores the setting or removes the forwarding it created on exit.
