-------------------------- MODULE BalanceRebuild --------------------------
EXTENDS Naturals

CONSTANT MaxWrites, MaxClaims
VARIABLES revision, pending, publishedRevision, claimRevision, claimState,
          writes, claims, stalePublished
vars == <<revision, pending, publishedRevision, claimRevision, claimState,
          writes, claims, stalePublished>>

Init ==
  /\ revision = 0 /\ pending = FALSE /\ publishedRevision = 0
  /\ claimRevision = 0 /\ claimState = "idle"
  /\ writes = 0 /\ claims = 0 /\ stalePublished = FALSE

\* prepareUpserts and its enclosing database.write commit as one writer action.
AccountingWrite ==
  /\ writes < MaxWrites
  /\ revision' = revision + 1 /\ pending' = TRUE /\ writes' = writes + 1
  /\ UNCHANGED <<publishedRevision, claimRevision, claimState, claims, stalePublished>>

\* listPending snapshots the durable revision; calculation can then overlap writes.
ListPending ==
  /\ pending /\ claimState = "idle" /\ claims < MaxClaims
  /\ claimRevision' = revision /\ claimState' = "calculating" /\ claims' = claims + 1
  /\ UNCHANGED <<revision, pending, publishedRevision, writes, stalePublished>>

\* commitClaimWithProjection checks findCurrent and batches projection + destroy
\* while holding the same writer as AccountingWrite.
CommitClaim ==
  /\ claimState = "calculating"
  /\ IF pending /\ claimRevision = revision
        THEN /\ publishedRevision' = claimRevision /\ pending' = FALSE
             /\ stalePublished' = (stalePublished \/ (claimRevision # revision))
        ELSE /\ UNCHANGED <<publishedRevision, pending, stalePublished>>
  /\ claimState' = "idle"
  /\ UNCHANGED <<revision, claimRevision, writes, claims>>

\* Cancellation or failed preparation leaves the durable row and projection alone.
DeferClaim ==
  /\ claimState = "calculating" /\ claimState' = "idle"
  /\ UNCHANGED <<revision, pending, publishedRevision, claimRevision, writes, claims, stalePublished>>

Done ==
  /\ writes = MaxWrites /\ (claims = MaxClaims \/ ~pending) /\ claimState = "idle"
  /\ UNCHANGED vars

Next == AccountingWrite \/ ListPending \/ CommitClaim \/ DeferClaim \/ Done
Spec == Init /\ [][Next]_vars
NoStalePublish == ~stalePublished
PendingCoversUnpublishedWrites == publishedRevision = revision \/ pending
=============================================================================
