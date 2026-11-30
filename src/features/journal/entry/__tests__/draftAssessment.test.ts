import { buildDraftAssessment, type BuildDraftAssessmentInput } from '../draftAssessment';
import { JournalStatus } from '@/src/types/enums';

const future = '2999-12-31';
const past = '2000-01-01';

function input(overrides: Partial<BuildDraftAssessmentInput> = {}): BuildDraftAssessmentInput {
  return {
    activeMode: 'basic',
    simpleType: 'expense',
    isEdit: false,
    isSubmitting: false,
    validationIssues: [],
    journalDate: past,
    plannedMode: 'post',
    allocation: {
      hasAmount: false,
      balanced: true,
      remaining: 0,
      formattedAmount: '',
      emptyLabel: null,
    },
    batch: {
      rowCount: 0,
      rowErrors: {},
      submitError: null,
      isSubmitting: false,
      isValid: true,
    },
    ...overrides,
  };
}

describe('buildDraftAssessment', () => {
  it('derives the submit label, disabled state, hint, and focus target together', () => {
    const assessment = buildDraftAssessment(
      input({
        validationIssues: [{ code: 'missing_amount', message: 'An amount is required' }],
      }),
    );

    expect(assessment.submit.label).toBe('Save expense');
    expect(assessment.submit.disabled).toBe(true);
    expect(assessment.submit.hint).toBeTruthy();
    expect(assessment.submit.focusTarget).toBe('amount');
    expect(assessment.submit.offersPlannedChoice).toBe(false);
  });

  it('uses the planned label only when the save bar offers the choice', () => {
    const futureInput = input({ journalDate: future, plannedMode: 'manual' });

    expect(buildDraftAssessment(futureInput).submit.effectiveLabel).toBe('Save as planned');
    expect(buildDraftAssessment({ ...futureInput, isEdit: true }).submit.effectiveLabel).toBe(
      'Save Changes',
    );
    expect(
      buildDraftAssessment({
        ...futureInput,
        isEdit: true,
        savedStatus: JournalStatus.POSTED,
      }).submit.effectiveLabel,
    ).toBe('Convert to planned');
    expect(buildDraftAssessment({ ...futureInput, isSubmitting: true }).submit.effectiveLabel).toBe(
      'Saving…',
    );
  });

  it('keeps split validation and allocation status in the same assessment', () => {
    const assessment = buildDraftAssessment(
      input({
        activeMode: 'allocation',
        splitValidation: { valid: false, error: 'sum_mismatch' },
        allocation: {
          hasAmount: true,
          balanced: false,
          remaining: -2.5,
          formattedAmount: '$2.50',
          emptyLabel: 'Enter a total',
        },
      }),
    );

    expect(assessment.submit.disabled).toBe(true);
    expect(assessment.submit.hint).toBeTruthy();
    expect(assessment.allocation).toEqual({ label: '$2.50 over allocated', tone: 'over' });
  });

  it('uses batch row validity for the footer and never shows a draft hint', () => {
    const assessment = buildDraftAssessment(
      input({
        activeMode: 'batch',
        journalDate: future,
        plannedMode: 'manual',
        batch: {
          rowCount: 3,
          rowErrors: { row1: 'Amount is required' },
          submitError: null,
          isSubmitting: false,
          isValid: false,
        },
      }),
    );

    expect(assessment.submit.label).toBe('Post 3 transactions');
    expect(assessment.submit.effectiveLabel).toBe('Post 3 transactions');
    expect(assessment.submit.offersPlannedChoice).toBe(false);
    expect(assessment.submit.hint).toBeNull();
    expect(assessment.batch.disabled).toBe(true);
    expect(assessment.batch.rowErrors).toEqual({ row1: 'Amount is required' });
    expect(assessment.batch.label).toBe('Post 3 transactions');
  });
});
