# Unified Release Coordinator Implementation Plan

**Goal:** Add one command that coordinates releases for explicitly selected iOS, Android, and web targets.

**Architecture:** Add a dependency-free Node CLI at `scripts/release.mjs`. It checks the canonical version and clean checkout, prepares selected targets before publishing, records EAS build IDs, asks once for confirmation, then submits those builds and deploys the prepared web output.

**Tech Stack:** Node.js built-ins, EAS CLI, Vercel CLI, Bun package scripts.

**Spec:** `docs/superpowers/specs/2026-11-29-unified-release-coordinator-design.md`

## Global Constraints

- Require one or more of `--ios`, `--android`, and `--web`; no target must fail without external commands.
- Read the version from `app-version.json` and run `version:check`; do not change the app version.
- Require a clean, committed checkout.
- Use the EAS `production` profile and capture build IDs for selected mobile targets.
- Accept mobile builds only when EAS reports `FINISHED`; reject repeated platform flags.
- Build web in a temporary Git worktree pinned to the checked commit and deploy from that workspace.
- Prepare every selected target before publishing any target.
- Ask for confirmation before publishing.
- Submit Android to the configured internal Play track and submit iOS by captured build ID.
- Deploy web with Vercel's production CLI flow.
- Do not commit, push, or publish during implementation.
- Do not add or run tests unless the user asks; verify only safe CLI paths.

## Review Focus

- No platform flag, an unknown flag, or duplicate flags must fail before calling EAS or Vercel. Verify with the no-target command and help output.
- A dirty checkout or version mirror drift must stop before any build command. Verify the preflight command order by inspection.
- An EAS build failure or invalid JSON must prevent every submit and web deployment. Verify the publish phase is unreachable on preparation failure.
- Declining the confirmation must prevent all submit and deploy commands. Verify the confirmation branch by inspection.
- A publish failure must be reported per target and return nonzero without claiming rollback. Verify the result aggregation by inspection.

---

### Task 1: Add CLI selection and preflight

**Files:**
- Create: `scripts/release.mjs`

**Interfaces:**
- Produces `parseSelection(argv)`, returning selected platform names or a usage error.
- Produces `runPreflight(platforms)`, which checks the app version, Git cleanliness, and required CLIs before any build.

- [x] Implement `--ios`, `--android`, `--web`, and `--help` parsing with Node's `parseArgs`.
- [x] Reject an empty selection and unrecognized options before invoking external commands.
- [x] Run `node scripts/app-version.mjs check` and reject a dirty checkout.
- [x] Print actionable failures and exit nonzero without printing secrets.

### Task 2: Prepare selected targets

**Files:**
- Modify: `scripts/release.mjs`

**Interfaces:**
- Produces `prepareWeb(gitHead)`, building in a temporary linked worktree and returning it for deployment.

- [x] Run EAS production builds for selected mobile platforms in parallel with `--json` and `--wait`.
- [x] Parse and validate the returned platform and build ID for each selected mobile target.
- [x] Require each EAS build to be `FINISHED` before it can be published.
- [x] For `--web`, run `vercel pull --yes --environment=production` and `vercel build --prod`.
- [x] Build and retain web output in a per-release temporary worktree through deployment.
- [x] Wait for all selected preparations. If any fail, skip the entire publish phase and report target failures.
- [x] Print successful build IDs as well as failed target details when preparation is incomplete.

### Task 3: Confirm and publish prepared targets

**Files:**
- Modify: `scripts/release.mjs`

**Interfaces:**
- Produces `confirmPublish(summary)`, returning whether the user approved.
- [x] Print the version, selected platforms, and exact EAS build IDs after all preparations succeed.
- [x] Ask for one interactive confirmation. A decline exits without submitting or deploying.
- [x] Reject duplicate platform flags before preflight.
- [x] Run EAS submissions by explicit build ID with the `production` submit profile. Run Vercel `deploy --prebuilt --prod` for web.
- [x] Collect every selected publish result, return nonzero if any failed, and state that completed publishes are not rolled back.

### Task 4: Wire and document the release command

**Files:**
- Modify: `package.json`
- Modify: `docs/operations/mobile-release.md`
- Modify: `docs/operations/vercel-web-deployment.md`

- [x] Add `bun run release --ios --android --web` through the `release` package script.
- [x] Document target flags, preflight requirements, confirmation, the Android internal track, and the remaining App Store review step.
- [x] Document that `--web` uses manual Vercel deployment and can duplicate a Git-triggered production deploy for the same commit.
- [x] Verify `bun run release --help` and confirm the no-target invocation fails before EAS or Vercel runs. Do not run builds, submissions, deploys, or test suites.
