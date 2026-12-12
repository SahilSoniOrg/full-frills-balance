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
