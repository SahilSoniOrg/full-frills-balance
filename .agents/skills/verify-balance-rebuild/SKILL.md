---
name: verify-balance-rebuild
description: Use when changing balance rebuild intents, their revision checks, accounting writer serialization, or projection publication.
---

# Verify balance rebuild publication

A rebuild calculated from an old claim must not publish its projection or erase a newer rebuild request. Otherwise a later accounting change can disappear from the displayed balance without another rebuild being scheduled.

## Coverage

Last checked against source commit `fb390372ce87f477599a02aaab41dbfc16ce0743`.

- `src/data/repositories/BalanceRebuildIntentRepository.ts`: `prepareUpserts`, `listPending`, `findCurrent`, and `commitClaimWithProjection`.
- `src/data/repositories/AccountingWriteSession.ts`: `runAccountingWriteSession` and rebuild-intent staging and batching.
- `src/services/AccountingRebuildService.ts`: `rebuildIntent` and projection preparation.
- `src/services/RebuildQueueService.ts`: claim consumption and the treatment of superseded or deferred work.

On a covered change, compare these functions with `BalanceRebuild.tla` before running the check. The model treats each accounting write and each revision-check-plus-publication batch as one indivisible action under the same WatermelonDB writer. `ListPending` copies a revision before calculation. A rejected or cancelled claim leaves the row untouched. Confirm these assumptions in the code; the model is not extracted from TypeScript. Move the sync commit forward only after confirming that the model still describes the code at that commit. If uncommitted changes are present, also report them explicitly.

## Run

From the repository root:

```sh
sh .agents/skills/verify-balance-rebuild/check.sh
```

The script needs Java 11+, Bun, curl, and shasum. It downloads TLC 1.7.4 to the user cache on first use and checks its SHA-256. It checks the TLA+ model, then runs the focused real-code stale-claim regression against the repository's configured test database. For model results, use `/statechart` to read counterexamples or draw the passing statechart. A failed real-code check is a finding until its cause is understood; a passing model is not proof that the code implements the model.

TLC explores all model transitions for one account, at most three committed accounting writes and two claimed rebuilds. It checks that no stale claim publishes and that a revision newer than the published projection retains a pending intent. It assumes fresh unique revisions, atomic serialized writes and batches, and a projection based on the claimed revision. It does not verify WatermelonDB internals, revision collisions, balance arithmetic, multiple accounts or workers, process recovery, or liveness. The focused code check exercises one stale-claim sequence with a missing account and an empty projection; it does not exercise real balance updates or every runtime interleaving.

## Investigate failures

Translate each model counterexample to code actions, then replay it against the real implementation. Check the model's atomicity and assumptions before calling a violation a product bug. Do not weaken a property to make it pass. If behavior intentionally changes, update the model and its code-level regression together, then run this skill again. To verify the checker itself, temporarily remove the revision equality guard in `findCurrent` in a scratch copy, run the command expecting the real-code check to fail, and restore the source. A model-only mutation does not establish that the check detects a code regression.

For changes that were not rechecked, use `/maintain-formal-verification-skill` to reconcile this coverage record and model with the source.
