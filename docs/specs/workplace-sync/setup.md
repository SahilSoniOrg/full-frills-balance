# Workplace sync setup

Configure `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` or the EAS build environment. Use only public anon credentials in the app; keep service-role keys and database credentials in operator or CI secrets. Cloud upload is disabled unless `EXPO_PUBLIC_ENABLE_CLOUD_WORKPLACE_UPLOAD=1` is set. Use synthetic data when validating an isolated environment.

Start Supabase locally with Docker, then reset and verify the backend:

```sh
supabase start
supabase db reset
node scripts/sync/verify-local.mjs
```

Apply the single baseline migration to a fresh Supabase database before distributing the first sync build. For that first ship, reset or wipe staging and any disposable environment. Do not carry an earlier prerelease schema forward.

Confirm the `purge-expired-cloud-workplaces` pg_cron job is active and `workplace_sync_hints` is in the Supabase Realtime publication.
