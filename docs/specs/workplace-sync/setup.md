# Workplace sync setup

Configure `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` or the EAS build environment. Put the project's publishable key in the latter variable; the app accepts it even though the variable keeps its existing name. Never use a secret or `service_role` key in the app. Keep database credentials in operator or CI secrets. Use synthetic data when validating an isolated environment.

Allow the app's `reset-password` redirect URL in Supabase Auth for each deployed web origin and native app scheme. Password recovery links return to that route.

## Configure Google and Apple sign-in

Repeat the Supabase provider settings for each hosted environment. A Google web OAuth client and Apple Services ID can serve both projects when both callback URLs are registered with the provider.

1. In Supabase Auth URL configuration, allow `fullfrillsbalance://cloud-account` and the web URLs where users can start sign-in, including each deployed origin and the local development origin. The web app returns to the same path where sign-in started.
2. In Google Cloud, configure the OAuth consent screen and create a web application OAuth client. Add both project callback URLs as authorized redirect URIs: `https://fldyvtbkfafuyxximxyb.supabase.co/auth/v1/callback` and `https://svsqvtynogdjggpsdrva.supabase.co/auth/v1/callback`. Enable Google in each Supabase project's Auth settings and enter the client ID and client secret.
3. In Apple Developer, enable Sign in with Apple, create a Services ID and a Sign in with Apple key, and associate the Services ID with the app's primary App ID. Add each Supabase project domain and both project callback URLs as return URLs. Generate the Apple client secret as an ES256 JWT signed with the Apple key. Use the Apple team ID as issuer, the Services ID as subject, `https://appleid.apple.com` as audience, and the Apple key ID in the header. Enable Apple in each Supabase project's Auth settings and enter the Services ID and generated client secret. Rotate the secret before it expires, at most six months after issue.
4. Store provider secrets in Supabase Auth and a secret manager. Never commit them or add them to `EXPO_PUBLIC_*` variables. Do not reuse the Gmail OAuth clients described in the mobile release guide for this setup.

The local Supabase stack remains available for development. Its existing `fullfrillsbalance://**` allowlist covers the native callback. To use providers locally, configure separate local provider credentials and redirects in the local Supabase Auth configuration. Apple requires a publicly reachable HTTPS callback, so use a suitable isolated hosted project when the local callback cannot meet Apple's requirements. The hosted setup command does not configure providers or Auth redirect URLs.

## Set up a hosted project

Install Supabase CLI v3 and `jq`, then authenticate with `supabase login` or `SUPABASE_ACCESS_TOKEN`. The token must list projects, create projects, and link the selected project. Set the project inputs in your shell:

```sh
export SUPABASE_PROJECT_NAME="balance-sync"
export SUPABASE_ORG_ID="your-organization-id"
export SUPABASE_REGION="ap-south-1"
bun run setup:sync-hosted
```

The command reuses an exact name match in the organization or creates a project, links this checkout, and applies checked-in migrations. If it needs to create a project, it prompts for the database password without echoing it. Store that password in a password manager. It stops if the region differs. If more than one project matches, set `SUPABASE_PROJECT_REF` to the intended project ref and rerun. An explicit ref must match the name and organization. Do not run concurrent setup commands for the same name and organization.

For local app configuration, copy the project URL and publishable key from the Supabase dashboard into `.env.local`. Configure the same public values in the EAS build environment for store builds.

The creation command passes the password to the Supabase CLI as an argument. Other local users with process inspection access may see it while creation runs. The script does not print the password or write it to a file. If creation fails, check the Supabase dashboard before retrying. A project may have been created even if the CLI lost the response. The command never resets or deletes a remote database. It does not apply Auth or other hosted project settings from `config.toml`.

## Local development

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
