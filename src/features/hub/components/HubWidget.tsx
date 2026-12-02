import { MoneyText } from '@/src/components/shared/MoneyText';
import { Icon, AppCard, AppIcon, AppText, Badge, PressScaleTouchable } from '@/src/components/core';
import { ScreenSectionHeader } from '@/src/components/shared/ScreenSectionHeader';
import { AppConfig, Shape, Size, Spacing } from '@/src/constants';
import { Inline, Stack } from '@/src/design-system';
import { resolveInsightSeverityPresentation } from '@/src/features/hub/helpers/insightSeverityChrome';
import { insightTypePresentation } from '@/src/features/hub/helpers/insightTypePresentation';
import { useTheme } from '@/src/hooks/use-theme';
import type { Insight } from '@/src/services/insight/insightTypes';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { EmergencyFundPopupModal } from './EmergencyFundPopupModal';

interface HubWidgetProps {
  insights: Insight[];
  currencyCode: string;
  onDismiss: (id: string) => void;
  onOpenInsight: (insight: Insight) => void;
  onCreateEmergencyAccount: () => void;
  onManageDismissed?: () => void;
  hideManageDismissed?: boolean;
}

export const HubWidget = ({
  insights,
  currencyCode,
  onDismiss,
  onOpenInsight,
  onCreateEmergencyAccount,
  onManageDismissed,
  hideManageDismissed = false,
}: HubWidgetProps) => {
  const { theme } = useTheme();

  const [isEmergencyFundInfoVisible, setEmergencyFundInfoVisible] = React.useState(false);

  const isEmergencyFundInsight = (insight: Insight) => insight.id === 'no_emergency_fund';

  const handleOpenInsightDetails = (insight: Insight) => {
    onOpenInsight(insight);
  };

  const handleEmergencyFundPress = () => setEmergencyFundInfoVisible(true);

  const handlePress = (insight: Insight) => {
    if (isEmergencyFundInsight(insight)) {
      handleEmergencyFundPress();
      return;
    }
    handleOpenInsightDetails(insight);
  };

  if (insights.length === 0) return null;

  const handleManageDismissed = () => {
    onManageDismissed?.();
  };

  const hubSeverityLabels = {
    high: AppConfig.strings.alerts.validationError,
    medium: AppConfig.strings.alerts.warning,
    low: AppConfig.strings.alerts.info,
  };

  return (
    <>
      <Stack gap="md" style={styles.container}>
        <ScreenSectionHeader
          title={AppConfig.strings.dashboard.insightsTitle}
          action={
            <Inline gap="sm" align="center">
              <Badge variant="default" size="sm">
                {insights.length}
              </Badge>
              {!hideManageDismissed ? (
                <PressScaleTouchable
                  pressScale="subtle"
                  onPress={handleManageDismissed}
                  style={[styles.pillButton, { backgroundColor: theme.surfaceSecondary }]}
                  accessibilityRole="button"
                  accessibilityLabel="Manage dismissed notifications"
                >
                  <AppIcon name={Icon.History} size={Size.iconXs} color={theme.textSecondary} />
                  <AppText variant="caption" color="secondary">
                    {AppConfig.strings.dashboard.manageDismissed}
                  </AppText>
                </PressScaleTouchable>
              ) : null}
            </Inline>
          }
        />
        <Stack gap="sm">
          {insights.map(insight => {
            const presentation = insightTypePresentation(insight.type);
            if (insight.type === 'app-update' && insight.updateReady)
              presentation.actionLabel = AppConfig.strings.update.restart;
            const severity = resolveInsightSeverityPresentation(
              insight.severity,
              theme,
              hubSeverityLabels,
            );
            return (
              <AppCard
                key={insight.id}
                elevation="none"
                radius="lg"
                padding="none"
                background="surface"
                borderColor="borderSubtle"
              >
                <PressScaleTouchable
                  pressScale="subtle"
                  onPress={() => handlePress(insight)}
                  accessibilityRole="button"
                >
                  <Stack padding="md" gap="sm">
                    <Badge variant={severity.variant} size="sm" icon={Icon.Alert}>
                      {severity.label}
                    </Badge>

                    <Inline align="flex-start" gap="sm">
                      <View style={[styles.iconTile, { backgroundColor: theme.surfaceSecondary }]}>
                        <AppIcon name={presentation.icon} size={Size.xs} color={severity.color} />
                      </View>
                      <AppText
                        variant="body"
                        weight="semibold"
                        numberOfLines={2}
                        style={styles.headline}
                      >
                        {insight.message}
                      </AppText>
                    </Inline>

                    {typeof insight.amount === 'number' ? (
                      <View style={[styles.impactStrip, { backgroundColor: theme.surfaceMuted }]}>
                        <AppText variant="caption" color="secondary" weight="medium">
                          {AppConfig.strings.dashboard.notifications.impact}
                        </AppText>
                        <MoneyText
                          amount={insight.amount}
                          currencyCode={insight.currencyCode || currencyCode}
                          variant="subheading"
                          weight="bold"
                          style={{ color: severity.color }}
                        />
                      </View>
                    ) : null}

                    <Stack gap="xs">
                      <AppText variant="caption" color="secondary" numberOfLines={2}>
                        {AppConfig.strings.dashboard.notifications.whyThisAppeared}
                        {insight.description}
                      </AppText>

                      {insight.context ? (
                        <Inline align="center" gap="sm" flexWrap="wrap">
                          {insight.context.basis?.kind === 'lookback' ? (
                            <AppText variant="caption" color="secondary" numberOfLines={1}>
                              {AppConfig.strings.dashboard.notifications.basedOnLastDays(
                                insight.context.basis.days,
                              )}
                            </AppText>
                          ) : null}
                          {insight.context.triggersCount ? (
                            <AppText variant="caption" color="secondary">
                              {AppConfig.strings.dashboard.notifications.triggersCount(
                                insight.context.triggersCount,
                              )}
                            </AppText>
                          ) : null}
                        </Inline>
                      ) : null}

                      <AppText variant="caption" color="secondary" numberOfLines={2}>
                        {AppConfig.strings.dashboard.notifications.nextStep}
                        {insight.suggestion}
                      </AppText>
                    </Stack>
                  </Stack>
                </PressScaleTouchable>

                <View style={[styles.footer, { borderTopColor: theme.borderHairline }]}>
                  <PressScaleTouchable
                    pressScale="subtle"
                    onPress={() => handlePress(insight)}
                    style={[styles.primaryCta, { backgroundColor: severity.chipBg }]}
                    accessibilityRole="button"
                    accessibilityLabel={presentation.actionLabel}
                  >
                    <AppText
                      variant="caption"
                      weight="semibold"
                      style={{ color: severity.onChipBg }}
                    >
                      {presentation.actionLabel}
                    </AppText>
                    <AppIcon
                      name={Icon.ChevronRight}
                      size={Size.iconXs}
                      color={severity.onChipBg}
                    />
                  </PressScaleTouchable>

                  {presentation.dismissible ? (
                    <PressScaleTouchable
                      pressScale="subtle"
                      onPress={() => onDismiss(insight.id)}
                      style={[styles.pillButton, { backgroundColor: theme.surfaceSecondary }]}
                      accessibilityRole="button"
                      accessibilityLabel="Dismiss insight"
                    >
                      <AppIcon name={Icon.Close} size={Size.iconXs} color={theme.textSecondary} />
                      <AppText variant="caption" color="secondary">
                        {AppConfig.strings.dashboard.hub.dismiss}
                      </AppText>
                    </PressScaleTouchable>
                  ) : null}
                </View>
              </AppCard>
            );
          })}
        </Stack>
      </Stack>

      <EmergencyFundPopupModal
        visible={isEmergencyFundInfoVisible}
        onClose={() => setEmergencyFundInfoVisible(false)}
        onCreateAccount={() => {
          setEmergencyFundInfoVisible(false);
          onCreateEmergencyAccount();
        }}
      />
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: Spacing.xl,
  },
  iconTile: {
    width: Size.md,
    height: Size.md,
    borderRadius: Shape.radius.sm,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headline: {
    flex: 1,
    minWidth: 0,
  },
  impactStrip: {
    borderRadius: Shape.radius.md,
    borderCurve: 'continuous',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  primaryCta: {
    borderRadius: Shape.radius.full,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flexShrink: 1,
  },
  pillButton: {
    borderRadius: Shape.radius.full,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
