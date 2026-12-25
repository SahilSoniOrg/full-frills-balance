# Behavior and release verification

The release workflow runs on pull requests, nightly at 03:17 UTC, on version tags beginning with `v`, and on manual dispatch. Dispatch **Release verification** against the candidate commit before shipping. This workflow checks a candidate and does not publish it. Branch protection and deployment approval are separate repository settings.

## Choose a run

| Command | Scope |
| --- | --- |
| `bun run test:behavior:inventory` | Compare routes and core controls against registered criteria and the explicit backlog |
| `bun run behavior:interactions` | Compare JSX interaction sites against the reviewed source inventory |
| `bun run test:behavior` | Run all registered Jest suites and enforce evidence with the reporter |
| `bun run test:fuzz` | Run exploratory suites and the sync worker and FX backup tests that host additional fuzz cases |
| `bun run verify` | Run the interaction diff, architecture and policy checks, TypeScript, the full Jest suite with coverage, and lint |
| `bun run test:behavior:deep` | Repeat registered suites with 150 steps per trace, two pinned seeds and a rotating seed |
| `bun run verify:release` | Run local verification, typecheck E2E tests, replay deep seeds, build the web app and run Chromium tests |

Install the browser once with `bun run e2e:setup:web`. Local release verification does not provision devices or a Supabase stack. Cloud tests skip without the local Supabase test credentials. The CI sync job provisions an isolated stack and runs the protocol and two-context browser checks. On pull requests this job is path-filtered. The full release workflow runs it regardless of changed paths.

Pull requests run the launch and lifecycle smoke specs on Android and iOS, plus the web suite. Scheduled, manual and version-tag runs use the full native suites. The web exploration test uses reset, seeded browser contexts. Only local navigation rows and explicitly modeled actions are eligible. Never point these tests at a real user's data.

## Interpret the evidence

Read `coverage/behavior.md` for the summary and `coverage/behavior.json` for the exact suites, titles, routes and controls. A route association only identifies relevant assertions. Use `mounted`, `withoutMount` and `mountedControls` for actual Jest mount evidence. Check the separate browser and native jobs for navigation and platform behavior.

| Evidence | Meaning and limits |
| --- | --- |
| Logic | A helper, hook or service contract. Some collaborators may be mocked |
| Integration | Persistence or cooperating services with a test database. This can use mocked network responses |
| Component | A view or control. Named core controls must appear in the rendered tree of the matching passing test |
| Screen | The required screen must mount in that exact test. Child components, data and router calls may be mocked |
| End-to-end | Playwright or Detox assertions on the running app. Inspect the specific journey and platform |
| Adversarial and recovery | An additional dimension spanning the layers. Inspect completed traces, rejections, transitions and recovery outcomes |

The route entry suite in `src/testing/behavior/routes.test.tsx` imports the Expo route modules directly. It checks the first rendered frame or redirect with a test workplace, mocked navigation and native services, and missing IDs for detail screens. These checks catch wiring failures and unexpected initial states. Use separate interaction tests for data loading, edits and persistence. The evaluator requires the expected component to appear in the same passing test for each registered screen.

Every registered Jest title must occur once in its suite and pass. The reporter rejects duplicate registrations, missing required mounts, missing traces and runs below the release minimum of 32 steps. A test can prove a narrow outcome on a mounted screen while leaving others untested. Adding a route to a backlog acknowledges the gap. Backlog entries appear in the report and do not block the run.

The source inventory scans JSX in production TSX files under `app` and `src`. It records common interaction props, control tags, literal test IDs and direct handler references, including repeated sites. The generated `coverage/interactions.json` adds line numbers. Dynamic spreads, callback internals, runtime lists and gesture worklets need other checks. For intentional changes, inspect the source and relevant assertions, run `bun run behavior:interactions --update` and review the diff in `scripts/behavior/interactions.json`.

## Reproduce and investigate failures

```sh
FUZZ_SEED=89231 FUZZ_STEPS=150 bun run test:fuzz
FUZZ_SEED=20811 FUZZ_STEPS=150 bun run test:behavior
FUZZ_SEED=4729 bun run e2e:test:web explore.spec.ts
```

Local defaults are seed 4729 and 32 steps. Valid seeds range from 1 through 4294967295 and step counts from 1 through 1000. CI uses the workflow run number. Deep runs also include seeds 4729 and 89231. The default rotating local seed changes daily. The state machine attempts to shorten failures with prefix and deletion replay. Always check the original failure before turning a shortened trace into a regression case.

Each successful trace records its actual step count, action frequencies, consecutive action pairs and explicitly supplied boundary steps. Rejection counts identify steps named with a reject prefix. Invariant counts measure completed state-machine invariant callbacks. Generic UI steps can appear as `interaction`. Resource records show which guards ran. Timer checks are disabled in some database suites. Subscription tracking covers explicitly wrapped subscriptions and storage checks cover newly created keys. Neither is a global memory profiler.

The Chromium exploration attachment records the action sequence, discovered test IDs, browser exceptions and post-GC heap samples. Three traversal cycles check a 32 MiB growth budget. This is a coarse Chromium regression signal. Native memory and OS-specific termination during a database write require separate device evidence.

Each deep run writes per-seed reports and a summary under `coverage/behavior-history/`. CI archives them by run ID for 60 days. Compare the same seed, step count and revision when diagnosing a regression. Web reports, screenshots and retained failure traces are in the web job artifacts. Never infer a platform pass from an absent or skipped job.

## Extend verification

1. Add a behavior with an observable expected result, including its negative case or recovery when applicable.
2. Register the suite, exact leaf title, evidence class and relevant targets in `scripts/behavior/criteria.json`. Use separate records for tests covering different targets. Mark a fuzz test outside the fuzz directory with `fuzz: true`.
3. Use the shared test renderer or `renderWithEvidence` for required mounts. Add a screen's component name to `screenTargets` in the evaluator and remove obsolete backlog entries.
4. Use `explore` for generated interactions and `fuzzStateMachine` for stateful actions. Provide independent expectations, enforce action preconditions and reset fixtures for replay. Wrap resources in `withLeakGuard` and unmount in a finally block.
5. Run the inventory, behavior and deep checks. Add browser or native assertions for real navigation, persistence, gestures and OS behavior.
