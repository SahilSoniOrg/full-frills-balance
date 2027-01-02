/* eslint-disable @typescript-eslint/no-require-imports -- Jest factories require isolated native stubs. */
import React, { useSyncExternalStore } from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import { AppConfig } from '@/src/constants/app-config';
import type { WorkplaceId } from '@/src/types/ids';
import { storage } from '@/src/data/storage/storage';
import type { AppUpdateSnapshot } from '@/src/services/update/appUpdateService';
import { updateInsightService } from '@/src/services/update/updateInsightService';
import { toast } from '@/src/services/feedback/alerts';
import { UpdateGate } from '../UpdateGate';

let mockSnapshot: AppUpdateSnapshot;
const mockListeners = new Set<() => void>();
const mockUpdate = jest.fn(async () => {});
const mockCheck = jest.fn(async () => {});
jest.mock('@/src/services/update/appUpdateService', () => ({
  appUpdateService: {
    getSnapshot: () => mockSnapshot,
    subscribe: (listener: () => void) => {
      mockListeners.add(listener);
      return () => mockListeners.delete(listener);
    },
    connect: () => () => {},
    check: () => mockCheck(),
    update: () => mockUpdate(),
  },
}));
jest.mock('@/src/services/update/versionPolicyService', () => ({ getCurrentBuild: () => 160 }));
jest.mock('@/src/services/update/updateInsightService', () => ({
  updateInsightService: (() => {
    const { updateInsightService: service } = jest.requireActual(
      '@/src/services/update/updateInsightService',
    );
    jest.spyOn(service, 'publishAvailableUpdate');
    jest.spyOn(service, 'dismissAvailableUpdate');
    jest.spyOn(service, 'clearAvailableUpdate');
    jest.spyOn(service, 'isNoticeDismissed');
    return service;
  })(),
}));
jest.mock('@/src/services/feedback/alerts', () => ({
  ...jest.requireActual('@/src/services/feedback/alerts'),
  toast: { info: jest.fn(), error: jest.fn() },
}));
jest.mock('@/src/data/storage/storage', () => {
  const values = new Map<string, string>();
  return {
    storage: {
      getString: (key: string) => values.get(key),
      set: (key: string, value: string) => values.set(key, value),
      remove: (key: string) => values.delete(key),
    },
  };
});
jest.mock('@/src/hooks/use-theme', () => ({ useTheme: () => ({ theme: {} }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
const mockObserveAllWorkplaces = jest.fn(() => {
  const { of } = jest.requireActual<typeof import('rxjs')>('rxjs');
  return of([]);
});
jest.mock('@/src/hooks/useObservable', () => ({
  useObservable: (factory: () => unknown) => {
    factory();
    return { data: [] };
  },
}));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { observeAllWorkplaces: () => mockObserveAllWorkplaces() },
}));
jest.mock('@/src/services/preferences', () => ({
  preferences: {
    device: {},
    insights: {
      dismissedPatternIds: () => [],
      dismissPattern: jest.fn(),
      undismissPattern: jest.fn(),
    },
  },
}));
jest.mock('@/src/services/export', () => ({ exportUpdateBackup: jest.fn() }));
jest.mock('@/src/components/overlays/BackupScopeSheet', () => ({ BackupScopeSheet: () => null }));
jest.mock('@/src/components/overlays/ModalSurface', () => ({ ModalSurface: () => null }));
jest.mock('@/src/design-system', () => {
  const { View } = require('react-native');
  return { Box: View, Stack: View };
});
jest.mock('@/src/components/core', () => {
  const { Text, View, Pressable } = require('react-native');
  return {
    Icon: {},
    AppText: Text,
    AppCard: View,
    AppIcon: () => null,
    IconTile: () => null,
    AppButton: ({
      children,
      onPress,
      testID,
      disabled,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      testID?: string;
      disabled?: boolean;
    }) => (
      <Pressable testID={testID} onPress={onPress} disabled={disabled}>
        <Text>{children}</Text>
      </Pressable>
    ),
  };
});

const notice = { minimumBuild: 159, latestBuild: 161, storeUrl: 'https://example.com/store' };
function publish(patch: Partial<AppUpdateSnapshot>) {
  act(() => {
    mockSnapshot = { ...mockSnapshot, ...patch };
    mockListeners.forEach(listener => listener());
  });
}

describe('UpdateGate presentation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    storage.remove('full_frills_balance_update_notice_dismissed_v1');
    storage.remove('full_frills_balance_update_notice_dismissed_v2');
    updateInsightService.clearAvailableUpdate();
    mockSnapshot = { access: 'allowed', phase: 'idle' };
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the update in Hub and saves dismissal only after cancellation', () => {
    const workplaceId = 'workplace-1' as WorkplaceId;
    const { result } = renderHook(() => ({
      insights: useSyncExternalStore(
        listener => updateInsightService.subscribe(listener),
        () => updateInsightService.observe(workplaceId, false),
      ),
    }));
    mockSnapshot.notice = notice;
    render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    act(() => jest.advanceTimersByTime(0));
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(updateInsightService.dismissAvailableUpdate).not.toHaveBeenCalled();
    publish({ phase: 'starting' });
    publish({ phase: 'idle', dismissedNotice: notice, interrupted: true });
    expect(updateInsightService.isNoticeDismissed(notice)).toBe(true);
    expect(result.current.insights).toEqual([
      expect.objectContaining({ type: 'app-update', updateReady: false }),
    ]);
    publish({ notice: { ...notice } });
    expect(result.current.insights).toHaveLength(1);
    publish({ notice: undefined });
    expect(result.current.insights).toHaveLength(0);
  });

  it('routes the optional prompt through the shared update action and does not repeat it on refresh', () => {
    mockSnapshot.notice = notice;
    const screen = render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(screen.getByText('Books')).toBeTruthy();
    expect(toast.info).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    publish({ notice: { ...notice } });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });

  it('honors persisted dismissal while leaving the update in Hub', () => {
    updateInsightService.dismissAvailableUpdate(notice);
    mockSnapshot.notice = notice;
    render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(toast.info).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(updateInsightService.publishAvailableUpdate).toHaveBeenCalledWith(notice, false);
  });

  it('only shows a toast when the download is ready and waits for explicit restart', () => {
    mockSnapshot.notice = notice;
    render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    act(() => {
      jest.runOnlyPendingTimers();
    });
    publish({ phase: 'downloaded' });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    const calls = jest.mocked(toast.info).mock.calls;
    expect(calls).toHaveLength(1);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(calls[0][1]?.key).toBe('app-update');
    expect(calls[0][1]?.action?.label).toBe('Restart to update');
  });

  it('shows progress without removing the books, then supports restart and Later', () => {
    const screen = render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    publish({ notice, phase: 'downloading', progress: 0.5 });
    expect(screen.getByText('Books')).toBeTruthy();
    expect(screen.getByText('Downloading update… 50%')).toBeTruthy();
    publish({ phase: 'downloaded', progress: 1 });
    fireEvent.press(screen.getByTestId('update-restart'));
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByText('Later'));
    expect(screen.queryByTestId('update-download-status')).toBeNull();
    expect(updateInsightService.dismissAvailableUpdate).toHaveBeenCalledWith(notice, true);
    publish({ notice: { ...notice } });
    expect(screen.queryByTestId('update-download-status')).toBeNull();
  });

  it('renders books immediately while update policy check is still pending', () => {
    mockSnapshot = { access: 'checking', phase: 'idle' };
    const screen = render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    expect(screen.getByText('Books')).toBeTruthy();
    expect(screen.queryByText(AppConfig.strings.update.checking)).toBeNull();
    publish({ access: 'allowed' });
    expect(screen.getByText('Books')).toBeTruthy();
  });

  it('opens a mandatory update once even after optional dismissal and allows manual retry', () => {
    updateInsightService.dismissAvailableUpdate(notice);
    mockSnapshot = { access: 'required', policy: notice, phase: 'idle' };
    const screen = render(<UpdateGate>Books</UpdateGate>);
    act(() => jest.runOnlyPendingTimers());
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    publish({ phase: 'starting' });
    publish({ phase: 'idle', policy: { ...notice } });
    act(() => jest.runOnlyPendingTimers());
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('update-export-backup')).toBeTruthy();
    fireEvent.press(screen.getByTestId('update-now'));
    expect(mockUpdate).toHaveBeenCalledTimes(2);
  });

  it('defers observing workplaces until the required update screen is active', () => {
    mockSnapshot = { access: 'checking', phase: 'idle' };
    render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    expect(mockObserveAllWorkplaces).not.toHaveBeenCalled();

    publish({ access: 'allowed' });
    expect(mockObserveAllWorkplaces).not.toHaveBeenCalled();

    publish({ access: 'required', policy: notice });
    expect(mockObserveAllWorkplaces).toHaveBeenCalledTimes(1);
  });

  it('retains required-update backup and retry actions while showing download status', () => {
    mockSnapshot = { access: 'required', policy: notice, phase: 'downloading', progress: 0.25 };
    const screen = render(
      <UpdateGate>
        <Text>Books</Text>
      </UpdateGate>,
    );
    expect(screen.queryByText('Books')).toBeNull();
    expect(screen.getByTestId('update-export-backup')).toBeTruthy();
    expect(screen.getByText('Downloading update… 25%')).toBeTruthy();
    publish({ phase: 'idle' });
    fireEvent.press(screen.getByTestId('update-now'));
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByText('Check again'));
    expect(mockCheck).toHaveBeenCalled();
  });
});
