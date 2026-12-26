/**
 * Outstanding acceptance checks from docs/specs/evidence-driven-planned-payment-settlement/spec.md.
 * Each requirement appears once, including the former verification-plan checklist.
 * Executable coverage lives alongside the behavior it checks:
 * - sharedMovementMatcher (domain and loader): eligibility, ambiguity, windows, sources and references
 * - evidenceDrivenObservationSettlement: review gates, posting, minting and linking decisions
 * - plannedPaymentPlanAttach.integration: category upgrades, user edits, retirement and undo
 * - plannedOccurrenceSettlement.planWire: manual posting and capture candidates
 * - evidenceSettleE2eSeed.integration: SMS arrival through ledger and inbox
 */

describe('Evidence-driven Planned Payment settlement — Acceptance Scenarios (spec.md)', () => {
  describe('Scenario 1: Unique SMS, ACTIVE plan, auto-post off, PLANNED journal exists', () => {
    it.todo(
      'posts the existing PLANNED occurrence journal using the Planned Payment accounts/lines even when auto-post is disabled',
    );
    it.todo(
      'sets journal_date to the SMS observation date (actual money movement) and sets ORIGINAL_PLANNED_DATE to the occurrence day',
    );
    it.todo('links the SMS observation to the posted journal with evidence-driven audit source');
    it.todo(
      'does not advance the recurring schedule cursor because posting claims an existing occurrence',
    );
    it.todo('leaves exactly one claiming journal and no leftover PLANNED journal for that day');
  });

  describe('Scenario 2: Unique email, generation has not run for the date, capture on', () => {
    it.todo(
      'mints a new POSTED plan-linked journal from plan accounts with ORIGINAL_PLANNED_DATE set to occurrence day',
    );
    it.todo('links the email observation to the newly minted journal');
    it.todo('advances the Planned Payment nextOccurrence cursor past that occurrence');
  });

  describe('Scenario 3: Capture would review (not auto-post) the SMS', () => {
    it.todo(
      'surfaces the observation in inbox review and offers the eligible occurrence as a Merge into Journal target',
    );
    it.todo('leaves the PLANNED occurrence journal unchanged');
  });

  describe('Scenario 4: Capture Uncategorized posted first; unique due plan later', () => {
    it.todo('ensures no duplicate or second journal remains on the ledger');
  });

  describe('Scenario 5: Capture journal user-categorized; unique plan later', () => {
    it.todo(
      'leaves transaction lines, user-assigned categories, and description completely untouched',
    );
    it.todo('leaves exactly one claiming journal after retiring the PLANNED journal');
  });

  describe('Scenario 6: Plan counter-account is a liability; capture line is Uncategorized expense', () => {
    it.todo('refuses unattended plan attach and blocks capture auto-post');
    it.todo('sends the item to inbox review for explicit user confirmation before linking');
    it.todo('never automatically rewrites posting lines across differing account types');
  });

  describe('Scenario 7: Two ACTIVE plans, same amount/account/day', () => {
    it.todo(
      'routes observation to inbox review allowing the user to select which plan to Merge into Journal',
    );
  });

  describe('Scenario 8: Two pending same-amount SMS within window of one occurrence', () => {
    it.todo('leaves both SMS in inbox review and leaves the PLANNED journal untouched');
  });

  describe('Scenario 10: SMS two days late (weekend debit)', () => {
    it.todo('routes to inbox review with the occurrence offered as a Merge into Journal candidate');
  });

  describe('Scenario 11: Amount differs by fee', () => {
    it.todo('sends to inbox review with the occurrence presented as a Merge into Journal target');
  });

  describe('Scenario 12: SMS structure is transfer, plan is expense', () => {
    it.todo(
      'preserves the Planned Payment posting lines when user explicitly links via Merge into Journal',
    );
  });

  describe('Scenario 13: Email after SMS settled, amount/account/direction agree', () => {
    it.todo('adds email capture provenance without creating a second journal');
  });

  describe('Scenario 16: Second email disagrees on amount or account', () => {
    it.todo(
      'refuses silent attach when incoming observation disagrees on amount or financial account',
    );
    it.todo(
      'routes observation to inbox review while still permitting manual Merge into Journal by user',
    );
  });

  describe('Scenario 17: User taps Post on an occurrence with a matching capture journal', () => {
    it.todo(
      'prompts user with "This matches an existing transaction — link instead?" if strict or soft candidate exists',
    );
    it.todo(
      'allows user to choose between linking to the capture journal or posting a separate journal',
    );
  });

  describe('Scenario 18: FX plan (manual or automatic) + matching SMS', () => {
    it.todo('routes matching SMS to inbox review; manual post still requires FX review');
  });

  describe('Scenario 21: Future horizon occurrence', () => {
    it.todo(
      'excludes occurrences beyond today plus the strict window from being settlement candidates',
    );
    it.todo('never matches an observation against a future horizon occurrence');
  });

  describe('Scenario 22: Capture disabled', () => {
    it.todo('refuses unattended evidence-driven settlement when transaction capture is disabled');
    it.todo('leaves manual Planned Payment and inbox workflows unchanged');
  });

  describe('Scenario 23: Elsewhere-consumed SMS', () => {
    it.todo('refuses unattended settlement across Workplaces for elsewhere-consumed observations');
    it.todo('preserves explicit manual consume capability in the inbox');
  });

  describe('Scenario 24: Undo evidence-driven settle', () => {
    it.todo(
      'reverts the POSTED journal back to PLANNED status with original occurrence date and plan lines',
    );
    it.todo('unlinks the observation and restores it to pending inbox review');
    it.todo('audits undo event reversibly');
  });

  describe('Scenario 26: Dual POSTED via restore/import', () => {
    it.todo(
      'allows inbox Merge into Journal to resolve dual-POSTED duplicate journals arriving via restore or import',
    );
    it.todo(
      'prefers the sole plan-linked journal as the survivor when exactly one candidate has a Planned Payment link',
    );
  });
});
