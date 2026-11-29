# Unified release coordinator design

## Intent

Make one explicit command coordinate releases for selected platforms, using the same checked app version and source checkout.

## Approaches

1. **Local coordinator, selected.** A package script accepts `--ios`, `--android`, and `--web`. It checks the shared version, prepares every selected target, then publishes only after all preparation succeeds. This fits the current package-script workflow and avoids adding CI infrastructure.
2. **Tag-driven CI.** A release tag starts builds, submissions, and web deployment from one commit. This improves repeatability and artifact traceability, but needs new CI configuration and credentials.

## Proposed command and flow

```sh
bun run release --ios --android --web
```

- Require one or more platform flags. No flags must fail with usage text and perform no action.
- Read the app version from `app-version.json` and run `version:check`. Do not change the version; the existing `version:set` command remains the version bump step.
- Require a clean, committed checkout so EAS and Vercel build the same source.
- Build selected mobile platforms with the EAS production profile and capture their finished build IDs. Build the web target in a temporary Git worktree pinned to the selected commit; retain it through deployment so concurrent release runs cannot replace its output.
- If any selected build fails, publish nothing.
- Print the version and exact mobile build IDs, then ask for confirmation before publishing.
- Submit mobile builds by captured ID with the production submit profile. Android continues to target the internal Play track. Deploy the prepared web build with Vercel's production CLI flow.
- Report each target's build and publish result. Return a failing exit code if any selected target fails.

Existing low-level build and submit commands remain available. The coordinator does not commit, push, or bump versions.

## Constraints and risks

- EAS credentials and cloud build capacity are required for mobile targets. Vercel CLI authentication and a linked project are required for web.
- Store submissions and Vercel deployment cannot be atomic. One publish can succeed while another fails; the command reports the partial result and does not claim rollback.
- Vercel already deploys `main` pushes automatically. A manual coordinator deployment for the same commit can create a duplicate production deployment.
- A successful upload does not mean Apple or Google has approved or publicly released the build.
