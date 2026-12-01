# Personal Everyday Money Objects — Account Identity

> **For agentic workers:** REQUIRED SUB-SKILL: Use `subagent-driven-development` (recommended) or `executing-plans` to implement Phase 1 task-by-task. Later phases are separate follow-up plans after Phase 1 ships. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make accounts instantly recognizable from their chosen icon + color across list, picker, journal, dashboard, and people surfaces.

**Architecture:** Treat `AccountCard` as the gold-standard identity (custom surface + `IvyIcon`). Extract a shared `AccountAvatar` that always resolves icon via `getAccountIcon` and color via `resolveAccountAppearance`, then migrate inconsistent callers onto it. Keep account-type semantics as a secondary cue (section dots / optional type pill), never as a replacement for custom identity. Do not build a user theme editor.

**Tech Stack:** Expo / React Native, existing `IvyIcon`, `resolveAccountAppearance`, `getAccountIcon`, design-system tokens, Jest.

**Spec:** Conversation decision to pull Cash App–like personalization into the app, starting with account identity; stickers / celebrations / full theme editor parked.

## Global Constraints

- Financial meaning colors (income/expense/asset/etc.) stay intact for charts, type sections, and status; personal accent never overrides semantic series/status colors.
- Reuse `IvyIcon` (`src/components/core/IvyIcon.tsx`), `resolveAccountAppearance` (`src/design-system/accountPresentation.ts`), and `getAccountIcon` (`src/utils/accountIcon.ts`); do not invent a second icon/color system.
- Layout via `Stack` / `Inline` / `Box`; copy in `AppConfig.strings` / `src/constants/copy`.
- After extracting `AccountAvatar`, run `find-ui-clones` on it and fold any remaining structural clones into the same component.
- No theme editor, transaction stickers, or animated celebration overlays in this program.
- Work on branch `feat/account-identity`. Do not push unless the orchestrator asks.

## Review Focus

- Archived accounts still show identity but remain visually subdued (existing opacity / archived indicator).
- Invalid / empty custom hex falls back to type `categoryColor` without crashing contrast.
- Dense journal / picker rows keep ≥44pt targets and do not clip multi-currency captions.
- Privacy / loading money formatting stays on amounts; avatars never reveal masked balances.
- People linked-account chips keep role meaning as secondary text/badge while account identity becomes primary.

---

## Phase 1 — Account visual identity

### Task 1: Shared `AccountAvatar`

**Files:**
- Create: `src/components/accounts/AccountAvatar.tsx`
- Create: `src/components/accounts/__tests__/AccountAvatar.test.tsx`
- Export: importable as `@/src/components/accounts/AccountAvatar` (no barrel required unless one already exists)

**Interfaces:**
- Consumes: `resolveAccountAppearance`, `getAccountIcon`, `IvyIcon`
- Produces:

```ts
type AccountAvatarAccount = {
  name: string;
  accountType: string;
  color?: string | null;
  icon?: string | null;
};

type AccountAvatarProps = {
  account: AccountAvatarAccount;
  size?: number;
  shape?: 'circle' | 'square';
  testID?: string;
};
```

- [ ] **Step 1: Write the failing tests** in `src/components/accounts/__tests__/AccountAvatar.test.tsx`
  - custom hex + custom icon renders `IvyIcon` with that fill/icon
  - empty color falls back to type accent from `resolveAccountAppearance`
  - invalid icon falls back via `getAccountIcon`
  - glyph uses readable / contrast ink on accent fill
- [ ] **Step 2: Run tests — expect FAIL**
- [ ] **Step 3: Implement `AccountAvatar`** as a thin wrapper around `IvyIcon` (fill = accent, glyph contrast-aware)
- [ ] **Step 4: Run tests — expect PASS**
- [ ] **Step 5: Commit** `feat(accounts): add shared AccountAvatar`

### Task 2: Identity contract for inline labels

**Files:**
- Modify: `src/components/accounts/AccountInlineLabel.tsx`
- Modify/create tests under `src/components/accounts/__tests__/`

**Decision locked:** Inline account chrome defaults to **icon identity** (`AccountAvatar`). Type pill remains available via `marker="type"`.

**Interfaces:**
- Consumes: `AccountAvatar` from Task 1
- Produces: `marker?: 'icon' | 'type' | 'none'` (default `'icon'`). Map legacy `showIcon` if present: `showIcon === false` may still force type for one PR if needed, but default is icon.

- [ ] **Step 1: Write failing tests** — default renders avatar/icon; `marker="type"` still renders `AccountCategoryPill`
- [ ] **Step 2: Implement marker API + default icon**
- [ ] **Step 3: Run targeted tests — PASS**
- [ ] **Step 4: Commit** `refactor(accounts): default inline labels to account identity`

### Task 3: Migrate inconsistent surfaces onto `AccountAvatar` / icon-first labels

**Files (priority order):**
- `src/components/journal/JournalAccountFlow.tsx` — icon + name both use accent via avatar/label
- `src/features/accounts/components/hierarchy/HierarchyMoveModal.tsx` (+ bulk move sibling if present) — replace `textSecondary` icon tint with avatar accent
- `src/components/accounts/AccountListRow.tsx` — name uses accent; avatar uses accent
- `src/components/account-selection/AccountPickerPanel.parts.tsx` — icon via `AccountAvatar`; type pill only if still needed for scanning
- People `PersonLinkedAccountsSection` — primary `AccountAvatar` + name; role as secondary caption/badge
- Dashboard: `SafeToSpendLedger.tsx`, `DebtsStepBreakdown.tsx`, `CommittedStepBreakdown.tsx` — compact avatar beside account name
- Leave `AccountCard.tsx` / `AccountSummaryCard.tsx` intact unless a trivial avatar swap reduces duplication without visual change

- [ ] For each surface: failing test asserting accent/icon identity, then swap implementation
- [ ] Run find-ui-clones against `AccountAvatar` and fold remaining clones
- [ ] Targeted Jest for accounts, journal account flow, picker, people linked accounts, dashboard ledger
- [ ] Commit: `fix(accounts): show custom identity across pickers journal and dashboard`

### Task 4: Phase 1 verification gate

- [ ] `bun run typecheck`, `bun run lint`, targeted account/journal/dashboard/people tests
- [ ] Manual recognition note in report (two similarly named accounts distinguishable)
- [ ] No new theme/settings surfaces

## Explicitly parked

- User-created app themes / theme editor
- Stickers on transactions
- Animated save celebrations
- Phases 2–4 (Safe to Spend copy, save feedback, Workplace treatments) — separate follow-ups
