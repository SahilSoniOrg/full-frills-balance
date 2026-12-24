import CategorizationReviewScreen from '@/src/features/settings/screens/CategorizationReviewScreen';
import { transactionCaptureStrings as copy } from '@/src/constants/copy/domains/transactionCaptureStrings';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { fireEvent, render } from '@/src/testing/render';

const mockCapture = {
  workplaceId: 'wp-review',
  review: Array.from({ length: 21 }, (_, i) => ({
    journalId: 'j' + i,
    description: 'Coffee ' + i,
    journalDate: 1700000000000,
    totalAmount: 12,
    currencyCode: 'USD',
  })),
};
jest.mock('@/src/features/settings/hooks/useTransactionCaptureViewModel', () => ({
  useTransactionCaptureViewModel: () => mockCapture,
}));
jest.mock('@/src/features/settings/components/SettingsLayout', () => ({
  SettingsLayout: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toJournalEntry: jest.fn() },
}));

it('paginates review items and opens the selected journal in its own workplace', () => {
  const ui = render(<CategorizationReviewScreen />);
  expect(ui.queryByTestId('capture-review-j20')).toBeNull();
  fireEvent.press(ui.getByText(copy.showMore));
  fireEvent.press(ui.getByTestId('capture-review-j20'));
  expect(AppNavigation.toJournalEntry).toHaveBeenCalledWith({
    journalId: 'j20',
    workplaceId: 'wp-review',
  });
  expect(ui.queryByText(copy.showMore)).toBeNull();
});
