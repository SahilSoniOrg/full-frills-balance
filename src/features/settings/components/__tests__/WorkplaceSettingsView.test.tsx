import { Icon } from '@/src/components/core';
import { WorkplaceSettingsView } from '@/src/features/settings/components/WorkplaceSettingsView';
import type { WorkplaceSettingsViewModel } from '@/src/features/settings/hooks/useWorkplaceSettingsViewModel';
import { DEFAULT_COPY_TONE_ID, setActiveCopyTone } from '@/src/constants/copy/copyTone';
import { preferences } from '@/src/services/preferences';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import { Text } from 'react-native';

jest.mock('@/src/features/accounts', () => ({ CurrencySelector: () => null }));

const mockVm: WorkplaceSettingsViewModel = {
  activeWorkplace: {
    id: asWorkplaceId('home'),
    name: 'Personal',
    icon: Icon.Briefcase,
    defaultCurrencyCode: 'USD',
  },
  workplaceCurrency: 'USD',
  currencies: [],
  onUpdateCurrency: jest.fn(),
  safeToSpendDays: 30,
  setSafeToSpendDays: jest.fn(),
  autoSettlePeopleBalances: false,
  setAutoSettlePeopleBalances: jest.fn(),
  updateWorkplaceDetails: jest.fn(),
  deleteWorkplace: jest.fn(),
  deletingWorkplaceId: null,
};

describe('WorkplaceSettingsView', () => {
  beforeEach(() => {
    setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    preferences.update({ copyTone: DEFAULT_COPY_TONE_ID });
  });

  afterEach(() => {
    setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    preferences.update({ copyTone: DEFAULT_COPY_TONE_ID });
  });

  it('renders friendly copy without Classic jargon by default', () => {
    const view = render(<WorkplaceSettingsView vm={mockVm} />);

    expect(view.getByText('Space settings')).toBeTruthy();
    expect(
      view.getByText(
        'Switch or create spaces from the sidebar. These settings apply to the current space.',
      ),
    ).toBeTruthy();
    expect(view.getByText('Current space')).toBeTruthy();
    expect(view.getByText('Rename this space or change its icon')).toBeTruthy();
    expect(view.getByText('Delete space')).toBeTruthy();
    expect(view.getByText('Permanently delete this space and its records')).toBeTruthy();

    const visibleText = view
      .UNSAFE_getAllByType(Text)
      .map(node => node.children.filter(c => typeof c === 'string').join(''))
      .join('\n');
    expect(visibleText).not.toMatch(/\b(workplaces?|books|journals?|receivables?|payables?)\b/i);
  });

  it('switches copy when Classic wording is selected', () => {
    setActiveCopyTone('classic');
    preferences.update({ copyTone: 'classic' });
    const view = render(<WorkplaceSettingsView vm={mockVm} />);

    expect(view.getByText('Workplace settings')).toBeTruthy();
    expect(view.getByText('Current workplace')).toBeTruthy();
    expect(view.getByText('Delete workplace')).toBeTruthy();
    expect(view.getByText('Permanently delete this workplace and its books')).toBeTruthy();
  });
});
