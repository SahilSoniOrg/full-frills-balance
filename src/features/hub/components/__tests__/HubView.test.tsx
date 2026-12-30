import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { AppConfig } from '@/src/constants';
import { HubView } from '@/src/features/hub/components/HubView';
import type { HubViewModel } from '@/src/features/hub/hooks/useHubViewModel';
import { fireEvent, render, screen } from '@/src/testing/render';

jest.mock('../DeferredSetupSuggestions', () => ({
  DeferredSetupSuggestions: () => null,
}));

const chrome: ScreenNavChrome = {
  kind: 'nav',
  screenTitle: 'Review',
  onBack: jest.fn(),
};

function baseProps(
  overrides: Partial<HubViewModel> = {},
): HubViewModel & { chrome: ScreenNavChrome } {
  return {
    activeTab: 'active',
    setActiveTab: jest.fn(),
    tabOptions: [
      { id: 'active', label: 'Active', badge: 0 },
      { id: 'dismissed', label: 'Dismissed', badge: 0 },
    ],
    activeInsights: [],
    dismissedInsights: [],
    isInsightsLoading: false,
    unreadSmsCount: 0,
    currencyCode: 'USD',
    strings: AppConfig.strings.dashboard.hub,
    dismissInsight: jest.fn(),
    restoreInsight: jest.fn(),
    onOpenInbox: jest.fn(),
    onOpenInsight: jest.fn(),
    onCreateEmergencyAccount: jest.fn(),
    chrome,
    ...overrides,
  };
}

describe('HubView', () => {
  it('shows loading instead of empty while active insights have not emitted', () => {
    render(<HubView {...baseProps({ isInsightsLoading: true })} />);

    expect(screen.getByLabelText(AppConfig.strings.common.loading)).toBeTruthy();
    expect(screen.queryByText(AppConfig.strings.dashboard.hub.emptyState)).toBeNull();
  });

  it('shows empty only after active insights have emitted with zero items', () => {
    render(<HubView {...baseProps({ isInsightsLoading: false })} />);

    expect(screen.getByText(AppConfig.strings.dashboard.hub.emptyState)).toBeTruthy();
    expect(screen.queryByLabelText(AppConfig.strings.common.loading)).toBeNull();
  });

  it('shows loading instead of empty while dismissed insights have not emitted', () => {
    render(
      <HubView
        {...baseProps({
          activeTab: 'dismissed',
          isInsightsLoading: true,
        })}
      />,
    );

    expect(screen.getByLabelText(AppConfig.strings.common.loading)).toBeTruthy();
    expect(screen.queryByText(AppConfig.strings.dashboard.hub.noDismissed)).toBeNull();
  });

  it('shows ErrorStateView when insights loading errors with no cached items', () => {
    const retryInsights = jest.fn();
    render(
      <HubView
        {...baseProps({
          isInsightsLoading: false,
          insightsError: new Error('Unable to load'),
          retryInsights,
        })}
      />,
    );

    expect(screen.getByText('Unable to load')).toBeTruthy();
    fireEvent.press(screen.getByText('Try again'));
    expect(retryInsights).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'shows update actions without financial alert labels (ready=%s)',
    updateReady => {
      const insight = {
        id: 'app-update',
        type: 'app-update' as const,
        severity: 'low' as const,
        updateReady,
        message: updateReady ? 'Update downloaded' : 'App update available',
        description: updateReady ? 'Restart the app to finish installing.' : 'Build 216 → 219',
        suggestion: 'Redundant update suggestion',
        journalIds: [],
      };
      const props = baseProps({ activeInsights: [insight] });
      const view = render(<HubView {...props} />);
      expect(screen.queryByText(props.strings.emptyState)).toBeNull();

      expect(screen.getByText(insight.description)).toBeTruthy();
      expect(screen.queryByText(AppConfig.strings.alerts.info)).toBeNull();
      expect(screen.queryByText(/Redundant update suggestion/)).toBeNull();
      const action = updateReady
        ? AppConfig.strings.update.restart
        : AppConfig.strings.update.updateNow;
      fireEvent.press(screen.getByLabelText(action));
      expect(props.onOpenInsight).toHaveBeenCalledWith(insight);
      fireEvent.press(screen.getByLabelText('Dismiss update'));
      expect(props.dismissInsight).toHaveBeenCalledWith(insight.id);
      view.rerender(<HubView {...props} activeInsights={[]} />);
      expect(screen.queryByText(insight.message)).toBeNull();
    },
  );

  it('places the update once before the other insights even when it arrives last', () => {
    render(
      <HubView
        {...baseProps({
          activeInsights: [
            {
              id: 'no_emergency_fund',
              type: 'unbalanced-journals',
              message: 'No Rainy-Day Cushion Set Up',
              description: 'Set up an emergency fund account.',
              suggestion: 'Create an Emergency Fund account.',
              journalIds: [],
              severity: 'medium',
            },
            {
              id: 'app-update',
              type: 'app-update',
              message: 'App update available',
              description: 'Build 216 → 219',
              suggestion: 'Update the app.',
              journalIds: [],
              severity: 'low',
            },
          ],
        })}
      />,
    );

    const titles = screen.getAllByText(
      /^(App update available|Insights|No Rainy-Day Cushion Set Up)$/,
    );
    expect(titles.map(title => title.props.children)).toEqual([
      'App update available',
      'Insights',
      'No Rainy-Day Cushion Set Up',
    ]);
  });
});
