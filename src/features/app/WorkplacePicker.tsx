import { isReadyWorkplace } from '@/src/services/launch/isReadyWorkplace';
import {
  Icon,
  AppIcon,
  AppText,
  IconTile,
  ListGroup,
  ListRow,
  LoadingView,
  parseIconName,
  type IconName,
} from '@/src/components/core';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Spacing } from '@/src/constants/design-tokens';
import { isSupabaseConfigured } from '@/src/services/sync';
import { Page } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { PlainWorkplace } from '@/src/types/plainDtos';
import { WorkplaceId } from '@/src/types/ids';
import { exportUpdateBackup } from '@/src/services/export/currentWorkplaceBackupExporter';
import { ownerAccessCopy } from '@/src/constants/copy/domains/ownerAccessCopy';
import type { WorkplaceAccess } from './workplaceAccess';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

export function WorkplacePicker({
  workplaces,
  access,
  transitionError,
  onSelect,
  onCreate,
  onImport,
  onRetry,
  onReconcileOwners,
  isTransitioning,
}: {
  workplaces: PlainWorkplace[];
  access?: ReadonlyMap<WorkplaceId, WorkplaceAccess>;
  transitionError: string | null;
  onSelect: (id: WorkplaceId) => void;
  onCreate: () => void;
  onImport: () => void;
  onRetry?: () => void;
  onReconcileOwners?: () => Promise<number>;
  isTransitioning: boolean;
}) {
  const copy = AppConfig.strings.settings.workplacePicker;
  const ownerCopy = ownerAccessCopy();
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const blocked = workplaces.filter(workplace => {
    const value = access?.get(workplace.id) ?? 'allowed';
    return value !== 'allowed' && value !== 'checking';
  });
  const available = workplaces.filter(workplace => isReadyWorkplace(workplace, workplace.id));
  const unavailable = workplaces.filter(workplace => !isReadyWorkplace(workplace, workplace.id));
  const recovering = available.length === 0;
  const reason = (value: WorkplaceAccess | undefined) => {
    if (value === 'checking') return copy.localChecking;
    if (value === 'signed_out') return copy.localSignedOut;
    if (value === 'account_mismatch') return copy.localMismatch;
    if (value === 'owner_unknown') return copy.localUnknown;
    return value && value !== 'allowed' ? copy.localOnly : copy.openThis;
  };
  const exportBlocked = async () => {
    setExporting(true);
    setBackupMessage(null);
    try {
      const outcome = await exportUpdateBackup(
        'selected',
        blocked.map(workplace => workplace.id),
      );
      if (outcome.kind === 'failed') setBackupMessage(outcome.error.message);
      else if (outcome.kind === 'empty' || outcome.kind === 'busy')
        setBackupMessage(ownerCopy.exportRetry);
      else if (outcome.kind === 'saved' || outcome.kind === 'handed-off')
        setBackupMessage(ownerCopy.exportDone);
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : ownerCopy.exportError);
    } finally {
      setExporting(false);
    }
  };
  const reconcileOwners = async () => {
    if (!onReconcileOwners) return;
    setReconciling(true);
    setBackupMessage(null);
    try {
      const count = await onReconcileOwners();
      setBackupMessage(count > 0 ? ownerCopy.reconcileDone(count) : ownerCopy.reconcileNoMatch);
    } catch {
      setBackupMessage(ownerCopy.reconcileError);
    } finally {
      setReconciling(false);
    }
  };
  const { theme } = useTheme();
  const tile = (icon: IconName) => (
    <IconTile icon={icon} tint={isTransitioning ? 'textSecondary' : 'primary'} />
  );

  const actions = (
    <View style={styles.startAnother}>
      <ListGroup variant="plain" header={recovering ? undefined : copy.startAnother}>
        <ListRow
          leading={tile(Icon.Plus)}
          title={copy.create}
          subtitle={copy.createSubtitle}
          onPress={onCreate}
          disabled={isTransitioning}
          testID="workplace-picker-create"
        />
        <ListRow
          leading={tile(Icon.FolderOpen)}
          title={
            isSupabaseConfigured() ? CLOUD_ACCOUNT_STRINGS.setupAccountOrBackupTitle : copy.import
          }
          subtitle={copy.importSubtitle}
          onPress={onImport}
          disabled={isTransitioning}
          testID="workplace-picker-import"
        />
      </ListGroup>
    </View>
  );

  return (
    <Page
      background="background"
      scrollable
      edges={['top', 'bottom']}
      scrollViewProps={{
        contentContainerStyle: styles.content,
        testID: 'workplace-picker-screen',
      }}
    >
      <View style={styles.intro}>
        <View style={[styles.icon, { backgroundColor: theme.surfaceSecondary }]}>
          <AppIcon name={Icon.Briefcase} size={28} color={theme.primary} />
        </View>
        <View style={styles.introCopy}>
          <AppText variant="heading">{recovering ? copy.recoveryTitle : copy.title}</AppText>
          <AppText variant="body" color="secondary">
            {recovering ? copy.recoverySubtitle : copy.subtitle}
          </AppText>
        </View>
      </View>
      {transitionError && (
        <View style={[styles.error, { backgroundColor: theme.errorLight }]}>
          <AppIcon name={Icon.Alert} size={20} color={theme.error} />
          <AppText variant="caption" color="error" accessibilityRole="alert">
            {transitionError}
          </AppText>
        </View>
      )}
      {isTransitioning && <LoadingView loading text={copy.opening} size="small" />}
      {recovering && actions}
      {available.length > 0 && (
        <ListGroup
          variant="plain"
          header={copy.available}
          items={available}
          rowProps={{ subtitle: copy.openThis, disabled: isTransitioning }}
          toRow={workplace => ({
            id: workplace.id,
            leading: tile(parseIconName(workplace.icon, Icon.Briefcase)),
            title: workplace.name,
            subtitle: reason(access?.get(workplace.id)),
            disabled: isTransitioning,
            onPress: () => onSelect(workplace.id),
            testID: `workplace-picker-option-${workplace.id}`,
          })}
        />
      )}
      {unavailable.length > 0 && (
        <ListGroup
          variant="plain"
          header={copy.unavailable}
          items={unavailable}
          toRow={(workplace, index) => ({
            id: workplace.id?.trim() || `missing-id-${index}`,
            leading: tile(Icon.Alert),
            title: workplace.name,
            subtitle: workplace.id?.trim() ? copy.missingCurrency : copy.missingId,
            disabled: true,
            accessibilityState: { disabled: true },
            testID: `workplace-picker-option-${workplace.id}`,
          })}
        />
      )}
      {blocked.length > 0 && (
        <ListGroup variant="plain" header={ownerCopy.keepData}>
          {onReconcileOwners &&
            blocked.some(workplace => access?.get(workplace.id) === 'owner_unknown') && (
              <ListRow
                leading={tile(Icon.Briefcase)}
                title={ownerCopy.reconcileTitle}
                subtitle={ownerCopy.reconcileSubtitle}
                onPress={() => void reconcileOwners()}
                disabled={reconciling || exporting || isTransitioning}
                testID="workplace-picker-reconcile-owners"
              />
            )}
          <ListRow
            leading={tile(Icon.FolderOpen)}
            title={ownerCopy.exportTitle}
            subtitle={ownerCopy.exportSubtitle}
            onPress={() => void exportBlocked()}
            disabled={exporting || reconciling || isTransitioning}
            testID="workplace-picker-export-locked"
          />
        </ListGroup>
      )}
      {onRetry && blocked.some(workplace => access?.get(workplace.id) === 'account_error') && (
        <ListGroup variant="plain">
          <ListRow title={ownerCopy.retry} onPress={onRetry} />
        </ListGroup>
      )}
      {backupMessage && (
        <AppText variant="caption" accessibilityRole="alert">
          {backupMessage}
        </AppText>
      )}
      {!recovering && actions}
    </Page>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: Spacing.xl,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.xl,
    paddingBottom: Spacing.xxl,
  },
  intro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  introCopy: {
    flex: 1,
    gap: Spacing.xs,
  },
  startAnother: {
    marginTop: Spacing.sm,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: 12,
  },
});
